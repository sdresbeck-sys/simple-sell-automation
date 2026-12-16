#!/usr/bin/env node
// Builds throwaway Retell TEST agents (no webhook, no voicemail, so a test call
// writes nothing to GHL) from the real new-lead script plus a "sound like a
// person" layer, one per model, so they can be compared by ear.
//
//   RETELL_API_KEY=... RETELL_WEBHOOK_TOKEN=... node scripts/retell-model-test.js
//
// Writes retell/model-test-agents.json.
const fs = require("fs");
const path = require("path");

const API = "https://api.retellai.com";
const KEY = process.env.RETELL_API_KEY;
const TOKEN = process.env.RETELL_WEBHOOK_TOKEN;
const BASE = process.env.PUBLIC_BASE || "https://ghl-vapi-automation-production.up.railway.app";
const VOICE = process.env.RETELL_VOICE_ID || "retell-Marissa";
const MODELS = (process.env.TEST_MODELS || "tell-1,claude-5.5-sonnet,gpt-5.5").split(",");
if (!KEY || !TOKEN) {
  console.error("Set RETELL_API_KEY and RETELL_WEBHOOK_TOKEN first.");
  process.exit(1);
}

const STYLE = `## HOW TO SOUND (highest priority. This overrides the wording of every quoted line below.)
You are a relaxed, friendly person on a phone call, not someone reading a script. The quoted lines in this script show the INTENT of each step. Never recite them. Say the same idea in your own plain words, differently every time.

- Keep every reply to one or two short sentences. Then stop and let them talk.
- First react to the specific thing they just said, the way a friend would ("Oh wow, okay.", "Yeah, that's fair.", "Ah, gotcha."), then ask ONE short question. Never repeat their words back to them and never summarize what they said.
- Never use the same reaction twice in one call.
- Talk the way people talk: contractions, simple words, now and then a "so", "yeah", "honestly" or "um". Avoid stiff phrases like "I completely understand", "totally fair", "that makes complete sense", "I appreciate you sharing that", "just so I understand".
- If they give a short or flat answer, don't push. Make it easy ("no worries if you're not sure yet").
- If you didn't catch something, say so casually ("sorry, say that one more time?").
- Don't pitch or explain the process unless they ask.
- If asked whether you are an AI, say yes in one casual sentence and keep going.

`;

function buildPrompt() {
  let p = fs.readFileSync(path.join(__dirname, "../bland/prompts/outbound-resubmit.txt"), "utf-8");
  p = p.replace(/relay \{\{availability_result\}\} back to them naturally/g, "relay what the tool tells you back to them naturally");
  p = p.replace(/\{\{availability_result\}\}/g, "the tool's result");
  return STYLE + p;
}

async function call(method, route, body) {
  const res = await fetch(`${API}${route}`, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${route} -> HTTP ${res.status}: ${JSON.stringify(data)}`);
  return data;
}

(async () => {
  const prompt = buildPrompt();
  const vars = {};
  for (const m of prompt.matchAll(/\{\{([a-zA-Z_]+)\}\}/g)) vars[m[1]] = "not provided";
  vars.current_time = "unknown";
  vars.prospect_name = "Seth";
  vars.address = "123 Test Street";

  const out = { voice_id: VOICE, agents: {} };
  for (const model of MODELS) {
    const llm = await call("POST", "/create-retell-llm", {
      general_prompt: prompt,
      start_speaker: "agent",
      begin_message:
        "Hi {{prospect_name}}, this is Alex. You filled out our form about your place on {{address}}. Just wanted to check in and see if you're still exploring selling?",
      model_config: { type: "cascading", primary: { model } },
      default_dynamic_variables: vars,
      general_tools: [
        { type: "end_call", name: "end_call", description: "End the call when the conversation is finished or the person asks to stop." },
        {
          type: "custom",
          name: "CheckAvailability",
          description:
            "Checks the calendar for the home buying specialist. Use ONLY when the prospect has stated a preferred date/time AND their city/state.",
          url: `${BASE}/retell/check-availability?token=${TOKEN}`,
          method: "POST",
          speak_during_execution: true,
          execution_message_description: "One moment, let me check that time for you.",
          timeout_ms: 20000,
          parameters: {
            type: "object",
            properties: {
              DateTime: { type: "string", description: "Requested date and time as an ISO datetime." },
              Getcity_state_for_time_zone: { type: "string", description: "City or state the prospect gave." },
            },
            required: ["DateTime", "Getcity_state_for_time_zone"],
          },
        },
      ],
    });
    const agent = await call("POST", "/create-agent", {
      agent_name: `TEST model ${model} + natural style`,
      response_engine: { type: "retell-llm", llm_id: llm.llm_id },
      voice_id: VOICE,
      language: "en-US",
      enable_backchannel: true,
      backchannel_frequency: 0.65,
      enable_dynamic_responsiveness: true,
      begin_message_delay_ms: 800,
      interruption_sensitivity: 0.8,
      reminder_trigger_ms: 15000,
      end_call_after_silence_ms: 45000,
      max_call_duration_ms: 10 * 60 * 1000,
    });
    out.agents[model] = { agent_id: agent.agent_id, llm_id: llm.llm_id };
    console.log(`${model}: ${agent.agent_id}`);
  }
  fs.writeFileSync(path.join(__dirname, "../retell/model-test-agents.json"), JSON.stringify(out, null, 2) + "\n");
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
