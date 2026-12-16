const ghl = require("./ghl");
const { CUSTOM_FIELDS } = require("../field-map");
const { classifyLead, URGENCY_RANK } = require("./leadMotivation");

// CRM contact that receives the digest by SMS (the owner's own number).
const REPORT_RECIPIENT_CONTACT_ID = process.env.DAILY_REPORT_CONTACT_ID;
const REPORT_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_LEADS_SHOWN = 6;

function formatPhone(phone) {
  const digits = (phone || "").replace(/\D/g, "").replace(/^1/, "");
  if (digits.length !== 10) return phone || "";
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

function formatMoney(value) {
  const digits = (value || "").replace(/[^0-9]/g, "");
  if (!digits) return value || "";
  return "$" + Number(digits).toLocaleString();
}

// Qualifying answers (reason/price/timeline/condition) only ever land in a
// note body, never a reliable custom field ID across both the native GHL
// form workflow and Railway's own step2 route - so parse the note text
// instead of guessing field IDs.
function extractQualifyingInfo(notes) {
  const note = notes.find((n) => /Reason:/i.test(n.body || "") && /Price:/i.test(n.body || ""));
  if (!note) return null;
  const grab = (label) => {
    const m = note.body.match(new RegExp(`${label}:\\s*([^\\n]*)`, "i"));
    return m ? m[1].trim() : "";
  };
  return {
    reason: grab("Reason"),
    price: grab("Price"),
    timeline: grab("Timeline"),
    condition: grab("Condition"),
  };
}

// Call outcome/summary only exist in the "Bland Call Analysis" note body
// ("Summary - ... / Out Come - ..."), same reasoning as above.
function extractCallResult(notes) {
  const note = notes.find((n) => /Out Come -/i.test(n.body || "") && /Summary -/i.test(n.body || ""));
  if (!note) return null;
  const outcomeMatch = note.body.match(/Out Come - ([^\n]*)/i);
  const summaryMatch = note.body.match(/Summary - ([^\n]*)/i);
  return {
    outcome: outcomeMatch ? outcomeMatch[1].trim() : "",
    summary: summaryMatch ? summaryMatch[1].trim() : "",
  };
}

// The SMS bot's own summary notes ("Summary - ...", see lib/smsBot.js)
// never include "Out Come -", unlike the Bland call note above, so this
// stays distinct from extractCallResult. Takes the most recent one.
function extractSmsSummary(notes) {
  const matches = notes.filter((n) => /^Summary -/i.test((n.body || "").trim()) && !/Out Come -/i.test(n.body || ""));
  if (!matches.length) return null;
  const latest = matches.sort((a, b) => new Date(b.dateAdded) - new Date(a.dateAdded))[0];
  return latest.body.replace(/^Summary -\s*/i, "").trim();
}

async function getLeadsFromLastDay() {
  const data = await ghl.searchContactsPage({ pageLimit: 50 });
  const cutoff = Date.now() - REPORT_WINDOW_MS;
  return data.filter((c) => new Date(c.dateAdded).getTime() >= cutoff);
}

async function summarizeLead(contact, index) {
  const name = [contact.firstName, contact.lastName].filter(Boolean).join(" ") || "Unknown";
  const phone = formatPhone(contact.phone);
  const address = ghl.getCustomField(contact, CUSTOM_FIELDS.PROPERTY_ADDRESS);
  const shortAddress = address ? address.split(",").slice(0, 2).join(",") : "";

  let notes = [];
  try {
    notes = await ghl.listNotes(contact.id);
  } catch (err) {
    notes = [];
  }

  const qualifying = extractQualifyingInfo(notes);
  const callResult = extractCallResult(notes);
  const smsSummary = extractSmsSummary(notes);

  const lines = [];
  if (shortAddress) lines.push(shortAddress);

  if (qualifying && (qualifying.reason || qualifying.price || qualifying.timeline || qualifying.condition)) {
    const parts = [];
    if (qualifying.reason) parts.push(`Reason: ${qualifying.reason}`);
    if (qualifying.price) parts.push(`Price: ${formatMoney(qualifying.price)}`);
    if (qualifying.timeline) parts.push(`Timeline: ${qualifying.timeline}`);
    if (qualifying.condition) parts.push(`Condition: ${qualifying.condition}`);
    lines.push(parts.join(" | "));
  }

  if (callResult && callResult.outcome) {
    lines.push(`Call: ${callResult.outcome} - ${callResult.summary}`);
  } else {
    lines.push("Call: Not yet reached");
  }

  let urgency = "Warm";
  const hasSignal = qualifying?.reason || callResult?.summary || smsSummary;
  if (hasSignal) {
    try {
      const classification = await classifyLead({
        reason: qualifying?.reason,
        price: qualifying?.price,
        timeline: qualifying?.timeline,
        condition: qualifying?.condition,
        callSummary: callResult?.summary,
        smsSummary,
      });
      urgency = classification.urgency;
      lines.push(`${classification.urgency === "Hot" ? "🔥" : classification.urgency === "Cold" ? "❄️" : "🟡"} ${classification.urgency} - ${classification.category} - ${classification.keyAsk}`);
    } catch (err) {
      console.error(`Lead motivation classification failed for ${contact.id}:`, err.message);
    }
  }

  return { urgency, text: [`${index}. ${name} - ${phone}`, ...lines].join("\n") };
}

async function buildDailyReportMessage() {
  const leads = await getLeadsFromLastDay();
  if (leads.length === 0) {
    return "Daily Lead Report: No new leads in the last 24 hours.";
  }

  const shown = leads.slice(0, MAX_LEADS_SHOWN);
  const results = [];
  for (const lead of shown) {
    results.push(await summarizeLead(lead, 0)); // index renumbered below after sorting
  }
  // Hottest leads first, so whoever reads the digest knows who to call
  // first without having to read every entry.
  results.sort((a, b) => URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency]);
  const summaries = results.map((r, i) => r.text.replace(/^\d+\./, `${i + 1}.`));

  const header = `📋 Daily Lead Report - ${leads.length} new lead${leads.length === 1 ? "" : "s"} (last 24h)`;
  const overflow = leads.length > shown.length ? `\n\n+${leads.length - shown.length} more not shown` : "";
  return [header, "", summaries.join("\n\n")].join("\n") + overflow;
}

async function sendDailyLeadReport() {
  if (!REPORT_RECIPIENT_CONTACT_ID) throw new Error("DAILY_REPORT_CONTACT_ID is not set");
  const message = await buildDailyReportMessage();
  return ghl.sendSms(REPORT_RECIPIENT_CONTACT_ID, message);
}

module.exports = { sendDailyLeadReport, buildDailyReportMessage };
