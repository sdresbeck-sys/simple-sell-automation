const fs = require("fs");
const path = require("path");

// Not wired into any live route yet — this is a parallel module for testing
// Bland as a possible VAPI replacement, built to mirror lib/vapi.js's
// placeCall() interface so swapping providers later is a small diff.
const PROMPTS = {
  FORM_SUBMITTED: fs.readFileSync(path.join(__dirname, "../bland/prompts/form-submitted.txt"), "utf-8"),
  INBOUND: fs.readFileSync(path.join(__dirname, "../bland/prompts/inbound.txt"), "utf-8"),
  OUTBOUND_RESUBMIT: fs.readFileSync(path.join(__dirname, "../bland/prompts/outbound-resubmit.txt"), "utf-8"),
};

// "Karen" - Bland Curated voice, id looked up via GET /v1/voices.
const KAREN_VOICE_ID = "29158307-9893-4149-8a75-bc9ce313d64e";

// CheckAvailability - mirrors VAPI's CheckAvailabilityForBooking tool, hits
// the same Make.com "calendar" scenario webhook, wrapped in VAPI's
// message.toolCalls envelope shape since that scenario parses fields via
// {{1.message.toolCalls[].function.arguments.X}} and isn't provider-specific
// otherwise.
// Set BLAND_CHECK_AVAILABILITY_TOOL_ID to the id of the Bland tool that checks
// calendar slots. When unset, calls are placed without the booking tool.
const CHECK_AVAILABILITY_TOOL_ID = process.env.BLAND_CHECK_AVAILABILITY_TOOL_ID || "";

// End-of-call analysis parity with VAPI's analysisPlan.structuredDataPlan.
// VAPI runs its outcome/aiDetection/aiImprovement classification internally
// and includes the result in its own end-of-call webhook; Bland has no
// equivalent, so this fires the same GPT classification (same schema, same
// model) via a dedicated Make.com scenario ("Bland Call Analysis") reusing
// the account's existing OpenAI connection.
// Set CALL_ANALYSIS_WEBHOOK to the call-analysis scenario URL. Treat it like a
// password: anyone holding it can post fake call results.
const CALL_ANALYSIS_WEBHOOK = process.env.CALL_ANALYSIS_WEBHOOK || "";

// BYOT - real Twilio numbers imported into Bland, keyed by which prompt
// uses them, matching the real number each source workflow calls from
// today (Resubmit Caller uses +15034834090, Youtube/Facebook form intake
// uses +15034448706). Without this, calls place fine but from one of
// Bland's own pool numbers instead - functional, but a caller-ID mismatch
// leads may not recognize.
const BYOT_ENCRYPTED_KEY = process.env.BLAND_BYOT_ENCRYPTED_KEY || "";
const FROM_NUMBER_BY_PROMPT = {
  OUTBOUND_RESUBMIT: "+15034834090",
  FORM_SUBMITTED: "+15034448706",
};

// Voicemail handling parity with VAPI's voicemailDetection config. VAPI's
// message is generated live by the LLM once it detects a machine picked up;
// Bland's `voicemail` param takes a fixed string instead, so these are
// hand-written per outbound prompt to match each script's framing. Only
// applies to prompts that place outbound calls - INBOUND never hits
// voicemail since it's the callee, not the caller.
const VOICEMAIL_MESSAGES = {
  FORM_SUBMITTED:
    "Hey, this is Alex with Simple Sell Home Offers. I saw you filled out our form about selling your property, just wanted to follow up. Give me a call back whenever works. Thanks!",
  OUTBOUND_RESUBMIT:
    "Hey, this is Alex. Just following up about your cash offer, give me a callback when you get a chance. Thanks!",
};

// Telling the model "pronounce Dr as Drive" in the prompt doesn't reliably
// work - it just repeats the literal abbreviation from the address string,
// and the TTS engine defaults to its own reading of "Dr"/"Ave" (Doctor,
// rhymes-with-pave) regardless of prompt instructions. Expanding the
// abbreviation in the actual text before it reaches the model removes the
// ambiguity entirely instead of relying on the LLM to reinterpret it.
const STREET_ABBREVIATIONS = [
  [/\bSt\b\.?/gi, "Street"],
  [/\bDr\b\.?/gi, "Drive"],
  [/\bAve\b\.?/gi, "Avenue"],
  [/\bLn\b\.?/gi, "Lane"],
  [/\bRd\b\.?/gi, "Road"],
  [/\bBlvd\b\.?/gi, "Boulevard"],
  [/\bCt\b\.?/gi, "Court"],
  [/\bPl\b\.?/gi, "Place"],
  [/\bCir\b\.?/gi, "Circle"],
  [/\bTer\b\.?/gi, "Terrace"],
  [/\bPkwy\b\.?/gi, "Parkway"],
];

function normalizeAddress(address) {
  if (!address) return address;
  return STREET_ABBREVIATIONS.reduce((acc, [pattern, full]) => acc.replace(pattern, full), address);
}

// Conversation-feel settings (Bland defaults: interruptibility 2, temperature 0.7,
// wait_for_greeting off). Applied to the new-lead script only; override any of them
// with BLAND_WAIT_FOR_GREETING / BLAND_INTERRUPTIBILITY / BLAND_TEMPERATURE.
const NATURAL_SETTINGS = {
  OUTBOUND_RESUBMIT: { wait_for_greeting: true, interruptibility: 3, temperature: 0.85 },
  FORM_SUBMITTED: { wait_for_greeting: true, interruptibility: 3, temperature: 0.85 },
};

function naturalSettings(promptKey) {
  const base = NATURAL_SETTINGS[promptKey];
  if (!base) return {};
  const out = { ...base };
  if (process.env.BLAND_WAIT_FOR_GREETING) out.wait_for_greeting = process.env.BLAND_WAIT_FOR_GREETING === "1";
  if (process.env.BLAND_INTERRUPTIBILITY) out.interruptibility = Number(process.env.BLAND_INTERRUPTIBILITY);
  if (process.env.BLAND_TEMPERATURE) out.temperature = Number(process.env.BLAND_TEMPERATURE);
  return out;
}

async function placeCall({ promptKey, phoneNumber, variableValues, contactId, firstSentence }) {
  const task = PROMPTS[promptKey];
  if (!task) throw new Error(`Unknown Bland prompt key: ${promptKey}`);

  if (variableValues?.address) {
    variableValues = { ...variableValues, address: normalizeAddress(variableValues.address) };
  }

  const voicemailMessage = VOICEMAIL_MESSAGES[promptKey];
  const fromNumber = FROM_NUMBER_BY_PROMPT[promptKey];

  const res = await fetch("https://api.bland.ai/v1/calls", {
    method: "POST",
    headers: {
      authorization: process.env.BLAND_API_KEY,
      "Content-Type": "application/json",
      ...(fromNumber && BYOT_ENCRYPTED_KEY && { encrypted_key: BYOT_ENCRYPTED_KEY }),
    },
    body: JSON.stringify({
      phone_number: phoneNumber,
      ...(fromNumber && { from: fromNumber }),
      task,
      voice: process.env.BLAND_VOICE_ID || KAREN_VOICE_ID,
      first_sentence: firstSentence,
      ...(CHECK_AVAILABILITY_TOOL_ID && { tools: [CHECK_AVAILABILITY_TOOL_ID] }),
      ...(CALL_ANALYSIS_WEBHOOK && { webhook: CALL_ANALYSIS_WEBHOOK }),
      record: true,
      ...naturalSettings(promptKey),
      ...(voicemailMessage && {
        voicemail: { message: voicemailMessage, action: "leave_message", sensitive: true },
      }),
      request_data: {
        ...variableValues,
        current_time: new Date().toLocaleString("en-US", { timeZone: "America/Los_Angeles" }),
      },
      metadata: { contactId: contactId || "" },
    }),
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok && data?.status === "success", status: res.status, data };
}

module.exports = { placeCall, PROMPTS, normalizeAddress, CALL_ANALYSIS_WEBHOOK, VOICEMAIL_MESSAGES };
