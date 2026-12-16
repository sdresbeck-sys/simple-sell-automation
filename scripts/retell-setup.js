#!/usr/bin/env node
// Creates (or updates) the Retell agents that mirror the Bland scripts, and
// writes their ids to retell/agents.json. Safe to re-run: existing agents are
// updated in place instead of duplicated.
//
//   RETELL_API_KEY=... RETELL_WEBHOOK_TOKEN=... node scripts/retell-setup.js [--dry-run]
//
// Optional env: PUBLIC_BASE (where Retell reaches this server), RETELL_VOICE_ID,
// RETELL_MODEL (default tell-1), RETELL_BACKUP_MODEL (default gpt-5.5),
// RETELL_FROM_NUMBER.
const fs = require("fs");
const path = require("path");
const { VOICEMAIL_MESSAGES } = require("../lib/bland");

const API = "https://api.retellai.com";
const KEY = process.env.RETELL_API_KEY;
const TOKEN = process.env.RETELL_WEBHOOK_TOKEN;
const BASE = process.env.PUBLIC_BASE || "https://ghl-vapi-automation-production.up.railway.app";
const VOICE = process.env.RETELL_VOICE_ID || "retell-Marissa";
const MODEL = process.env.RETELL_MODEL || "tell-1";
const BACKUP_MODEL = process.env.RETELL_BACKUP_MODEL || "gpt-5.5";
const DRY = process.argv.includes("--dry-run");
const CONFIG_PATH = path.join(__dirname, "../retell/agents.json");

if (!KEY || !TOKEN) {
  console.error("Set RETELL_API_KEY and RETELL_WEBHOOK_TOKEN first.");
  process.exit(1);
}

// promptKey -> prompt file, agent name, opening line (spoken as-is by the agent).
const AGENTS = {
  OUTBOUND_RESUBMIT: {
    file: "outbound-resubmit.txt",
    name: "Simple Sell - Outbound new lead (Alex)",
    begin:
      "Hi {{prospect_name}}, this is Alex. You filled out our form about your place on {{address}}. Just wanted to check in and see if you're still exploring selling?",
    voicemail: true,
  },
  FORM_SUBMITTED: {
    file: "form-submitted.txt",
    name: "Simple Sell - Form follow-up / reactivation (Alex)",
    begin:
      "Hi {{prospect_name}}, this is Alex. I'm giving you a quick call because I saw you filled out our form about selling your place on {{address}}. Just wanted to follow up and learn a little more about what's going on!",
    voicemail: true,
  },
  INBOUND: {
    file: "inbound.txt",
    name: "Simple Sell - Inbound (Alex) - NOT attached to a number",
    begin: null, // let the model open per the prompt; review before attaching a number
    voicemail: false,
  },
};

function buildPrompt(file) {
  let p = fs.readFileSync(path.join(__dirname, "../bland/prompts", file), "utf-8");
  // Bland injected the calendar answer as {{availability_result}}; Retell hands
  // the tool's answer straight back to the model instead.
  p = p.replace(/relay \{\{availability_result\}\} back to them naturally/g, "relay what the tool tells you back to them naturally");
  p = p.replace(/\{\{availability_result\}\}/g, "the tool's result");
  return p;
}

function defaultVars(prompt) {
  const vars = {};
  for (const m of prompt.matchAll(/\{\{([a-zA-Z_]+)\}\}/g)) vars[m[1]] = "not provided";
  vars.current_time = "unknown";
  return vars;
}

const checkAvailabilityTool = {
  type: "custom",
  name: "CheckAvailability",
  description:
    "Checks the calendar for the home buying specialist. Use ONLY when the prospect has clearly stated a preferred meeting date/time AND given their city/state. Do not use if only one of those is known. If the time is open, confirm it with the prospect; if not, offer the closest available time that suits their timezone.",
  url: `${BASE}/retell/check-availability?token=${TOKEN}`,
  method: "POST",
  speak_during_execution: true,
  execution_message_description: "One moment, let me check that time for you.",
  timeout_ms: 20000,
  parameters: {
    type: "object",
    properties: {
      DateTime: { type: "string", description: "The date and time the prospect asked for, as an ISO datetime like 2026-07-20T14:30:00." },
      Getcity_state_for_time_zone: { type: "string", description: "The city or state the prospect gave, used to work out their timezone." },
    },
    required: ["DateTime", "Getcity_state_for_time_zone"],
  },
};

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

async function main() {
  const config = fs.existsSync(CONFIG_PATH) ? JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8")) : { agents: {} };
  config.agents = config.agents || {};
  config.voice_id = VOICE;
  config.model = MODEL;

  if (!config.from_number) {
    config.from_number = process.env.RETELL_FROM_NUMBER;
    if (!config.from_number) {
      const nums = await call("POST", "/v2/list-phone-numbers", {});
      if (nums.items?.length === 1) config.from_number = nums.items[0].phone_number;
    }
  }

  for (const [promptKey, def] of Object.entries(AGENTS)) {
    const prompt = buildPrompt(def.file);
    const llmBody = {
      general_prompt: prompt,
      start_speaker: "agent",
      ...(def.begin && { begin_message: def.begin }),
      model_config: { type: "cascading", primary: { model: MODEL }, backup: { model: BACKUP_MODEL } },
      default_dynamic_variables: defaultVars(prompt),
      general_tools: [
        { type: "end_call", name: "end_call", description: "End the call when the conversation is finished, the person asks to stop, or they say they are not interested." },
        checkAvailabilityTool,
      ],
    };
    const agentBody = (llmId) => ({
      agent_name: def.name,
      response_engine: { type: "retell-llm", llm_id: llmId },
      voice_id: VOICE,
      language: "en-US",
      webhook_url: `${BASE}/retell/webhook?token=${TOKEN}`,
      webhook_events: ["call_analyzed"],
      // Naturalness: short acknowledgments while the caller talks, replies that
      // adapt to the caller's pace, and a beat of silence before the opener so
      // the agent doesn't talk over a "Hello?".
      enable_backchannel: true,
      backchannel_frequency: 0.65,
      backchannel_words: ["yeah", "uh-huh", "mm-hmm", "I see", "got it", "right", "okay"],
      enable_dynamic_responsiveness: true,
      enable_dynamic_voice_speed: true,
      enable_expressive_mode: false, // tried on 2026-11-21: slower voice, sounded less natural
      voice_temperature: 1,
      begin_message_delay_ms: def.begin ? 800 : 0,
      interruption_sensitivity: 0.9,
      end_call_after_silence_ms: 45000,
      max_call_duration_ms: 20 * 60 * 1000,
      data_storage_setting: "everything",
      post_call_analysis_data: [{ type: "system-presets", name: "call_summary", description: "A short summary of the call." }],
      voicemail_option: def.voicemail ? { action: { type: "static_text", text: VOICEMAIL_MESSAGES[promptKey] } } : null,
    });

    if (DRY) {
      console.log(`[dry run] ${promptKey}: prompt ${prompt.length} chars, vars ${Object.keys(llmBody.default_dynamic_variables).length}`);
      continue;
    }

    const existing = config.agents[promptKey];
    let llmId = existing?.llm_id;
    let agentId = existing?.agent_id;
    if (llmId) {
      await call("PATCH", `/update-retell-llm/${llmId}`, llmBody);
    } else {
      llmId = (await call("POST", "/create-retell-llm", llmBody)).llm_id;
    }
    if (agentId) {
      await call("PATCH", `/update-agent/${agentId}`, agentBody(llmId));
    } else {
      agentId = (await call("POST", "/create-agent", agentBody(llmId))).agent_id;
    }
    config.agents[promptKey] = { agent_id: agentId, llm_id: llmId, name: def.name };
    console.log(`${promptKey}: ${existing ? "updated" : "created"} (${agentId})`);
  }

  if (!DRY) {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + "\n");
    console.log(`wrote ${path.relative(process.cwd(), CONFIG_PATH)} (from number: ${config.from_number || "NONE"})`);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
