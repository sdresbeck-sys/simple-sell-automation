const claude = require("./claude");

// Starting category set, grounded in the actual "Reason for selling" answers
// already coming through real leads (death/probate, missed mortgage
// payments, divorce, relocation, downsizing, absentee/inherited land,
// people just browsing with no real timeline) rather than invented generic
// buckets.
const MOTIVATION_CATEGORIES = [
  "Death / Inheritance / Probate",
  "Financial Distress",
  "Divorce / Life Change",
  "Relocation",
  "Downsizing / Retirement",
  "Unwanted / Absentee Property",
  "Low Intent / Just Browsing",
  "Other / Unclear",
];

const SYSTEM_PROMPT = `You are a lead-qualification assistant for a wholesale real estate cash-offer business. Given everything known so far about a homeowner lead (their form answers, any call summary, any text conversation summary), classify them to help the sales rep prioritize who to call first.

Categorize the homeowner's MOTIVATION for selling into exactly one of:
${MOTIVATION_CATEGORIES.map((c) => `- ${c}`).join("\n")}

Also identify:
- Key Ask: the single most important thing this lead wants or is concerned about right now (e.g. "wants cash in under 2 weeks", "worried about lowball offer", "needs to coordinate with a sibling co-owner"). One short phrase, under 12 words. If nothing specific has come up yet beyond the basic form answers, say "Not yet clear".
- Urgency: Hot, Warm, or Cold. Hot = urgent life event or explicit ASAP timeline. Warm = has a real timeline but not desperate. Cold = just exploring, vague or no real timeline, low engagement.

Respond in exactly this format and nothing else:
CATEGORY: <one of the categories above, exact text>
KEY ASK: <short phrase>
URGENCY: <Hot|Warm|Cold>`;

function parseClassification(raw) {
  const category = raw.match(/CATEGORY:\s*(.+)/i)?.[1]?.trim();
  const keyAsk = raw.match(/KEY ASK:\s*(.+)/i)?.[1]?.trim() || "Not yet clear";
  const urgency = raw.match(/URGENCY:\s*(Hot|Warm|Cold)/i)?.[1];
  return {
    category: MOTIVATION_CATEGORIES.includes(category) ? category : "Other / Unclear",
    keyAsk,
    urgency: urgency ? urgency[0].toUpperCase() + urgency.slice(1).toLowerCase() : "Warm",
  };
}

async function classifyLead({ reason, price, timeline, condition, callSummary, smsSummary }) {
  const userMessage = `Reason for selling: ${reason || "not given"}
Timeline: ${timeline || "not given"}
Asking price: ${price || "not given"}
Property condition: ${condition || "not given"}
Call summary: ${callSummary || "no call yet"}
Text conversation summary: ${smsSummary || "no texts yet"}`;

  const raw = await claude.sendMessage({ system: SYSTEM_PROMPT, history: [], userMessage });
  return parseClassification(raw);
}

const URGENCY_RANK = { Hot: 0, Warm: 1, Cold: 2 };

module.exports = { classifyLead, MOTIVATION_CATEGORIES, URGENCY_RANK };
