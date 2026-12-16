const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { normalizeAddress, CALL_ANALYSIS_WEBHOOK } = require("./bland");

// Retell is a drop-in alternative to lib/bland.js. It mirrors placeCall()'s
// interface so lib/voice.js can choose between them, and it hands finished
// calls to the SAME Make.com "Bland Call Analysis" scenario (reshaped to look
// like a Bland webhook) so outcome notes, GHL updates and emails keep working
// no matter which provider placed the call.
const API = "https://api.retellai.com";

// Same Make.com calendar scenario Bland's CheckAvailability tool calls.
const CHECK_AVAILABILITY_WEBHOOK = process.env.CHECK_AVAILABILITY_WEBHOOK || "";

// Agent ids live in retell/agents.json (written by scripts/retell-setup.js);
// env vars override them.
let CONFIG = {};
try {
  CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, "../retell/agents.json"), "utf-8"));
} catch {
  CONFIG = {};
}

function agentIdFor(promptKey) {
  return process.env[`RETELL_AGENT_${promptKey}`] || CONFIG.agents?.[promptKey]?.agent_id;
}

function fromNumber() {
  return process.env.RETELL_FROM_NUMBER || CONFIG.from_number;
}

function toStringVars(vars) {
  const out = {};
  for (const [k, v] of Object.entries(vars || {})) {
    if (v === undefined || v === null || v === "") continue;
    out[k] = String(v);
  }
  return out;
}

async function placeCall({ promptKey, phoneNumber, variableValues, contactId }) {
  const agentId = agentIdFor(promptKey);
  const from = fromNumber();
  if (!process.env.RETELL_API_KEY || !agentId || !from) {
    return { ok: false, status: 0, data: { error: `Retell not configured for ${promptKey}` } };
  }

  const vars = toStringVars({
    ...variableValues,
    ...(variableValues?.address && { address: normalizeAddress(variableValues.address) }),
    current_time: new Date().toLocaleString("en-US", { timeZone: "America/Los_Angeles" }),
  });

  const res = await fetch(`${API}/v2/create-phone-call`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RETELL_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from_number: from,
      to_number: phoneNumber,
      override_agent_id: agentId,
      retell_llm_dynamic_variables: vars,
      metadata: { contactId: contactId || "" },
    }),
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok && !!data?.call_id, status: res.status, data };
}

// --- webhook + tool security ---------------------------------------------
// Retell calls us at /retell/...?token=<RETELL_WEBHOOK_TOKEN>. If the env var
// is unset every request is rejected, so the routes stay closed by default.
function tokenOk(req) {
  const expected = process.env.RETELL_WEBHOOK_TOKEN;
  const got = String(req.query?.token || "");
  if (!expected || !got) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// --- reshape a finished Retell call into what Make's scenario expects ------
function toBlandPayload(call) {
  const inbound = call.direction === "inbound";
  const started = call.start_timestamp || Date.now();
  const transcripts = (call.transcript_object || []).map((t, i) => ({
    id: i + 1,
    user: t.role === "agent" ? "assistant" : "user",
    text: t.content,
    created_at: new Date(started + Math.round((t.words?.[0]?.start || 0) * 1000)).toISOString(),
  }));
  const durationMs = call.duration_ms || 0;
  const leadPhone = inbound ? call.from_number : call.to_number;
  const answeredBy = call.disconnection_reason === "voicemail_reached" ? "voicemail" : "human";

  return {
    provider: "retell",
    call_id: call.call_id,
    c_id: call.call_id,
    to: call.to_number,
    from: call.from_number,
    inbound,
    status: "completed",
    completed: true,
    answered_by: answeredBy,
    summary: call.call_analysis?.call_summary || "",
    concatenated_transcript: transcripts.map((t) => `${t.user}: ${t.text}`).join("\n "),
    transcripts,
    recording_url: call.recording_url || "",
    call_length: durationMs / 60000,
    corrected_duration: String(Math.round(durationMs / 1000)),
    metadata: call.metadata || {},
    variables: {
      ...(call.retell_llm_dynamic_variables || {}),
      call_id: call.call_id,
      from: call.from_number,
      to: call.to_number,
      phone_number: call.retell_llm_dynamic_variables?.phone_number || leadPhone,
    },
    analysis: null,
    error_message: null,
  };
}

const seen = new Map(); // call_id -> timestamp, so a retried webhook doesn't double-post
function alreadyHandled(callId) {
  const now = Date.now();
  for (const [k, t] of seen) if (now - t > 60 * 60 * 1000) seen.delete(k);
  if (seen.has(callId)) return true;
  seen.set(callId, now);
  return false;
}

async function forwardCallAnalysis(call) {
  if (!CALL_ANALYSIS_WEBHOOK) return { action: "skipped", reason: "CALL_ANALYSIS_WEBHOOK not set" };
  if (alreadyHandled(call.call_id)) return { action: "skipped", reason: "already forwarded" };
  const payload = toBlandPayload(call);
  if (process.env.RETELL_FORWARD_DRY_RUN === "1") {
    console.log("retell forward (dry run):", JSON.stringify({ ...payload, transcripts: `${payload.transcripts.length} turns` }));
    return { action: "dry-run" };
  }
  const res = await fetch(CALL_ANALYSIS_WEBHOOK, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  console.log(`retell call ${call.call_id} forwarded to call-analysis scenario: HTTP ${res.status}`);
  return { action: "forwarded", status: res.status };
}

// Calendar lookup: Retell calls us, we call the same Make scenario Bland's
// CheckAvailability tool calls (wrapped in the toolCalls envelope it parses),
// and return its answer as plain text for the model to relay.
async function checkAvailability(body) {
  if (!CHECK_AVAILABILITY_WEBHOOK) return null;
  const args = body?.args || body || {};
  const res = await fetch(CHECK_AVAILABILITY_WEBHOOK, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        toolCalls: [
          {
            id: `retell-${body?.call?.call_id || ""}`,
            function: {
              arguments: {
                DateTime: args.DateTime,
                Getcity_state_for_time_zone: args.Getcity_state_for_time_zone,
              },
            },
          },
        ],
      },
    }),
    signal: AbortSignal.timeout(18000),
  });
  const data = await res.json().catch(() => null);
  const result = data?.results?.[0]?.result;
  return typeof result === "string" ? result : result != null ? JSON.stringify(result) : null;
}

module.exports = { placeCall, tokenOk, toBlandPayload, forwardCallAnalysis, checkAvailability };
