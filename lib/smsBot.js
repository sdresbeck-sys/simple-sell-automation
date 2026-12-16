const fs = require("fs");
const path = require("path");
const claude = require("./claude");
const ghl = require("./ghl");
const { GHL_NOTE_USER_ID } = require("../field-map");

const SYSTEM_PROMPT_TEMPLATE = fs.readFileSync(path.join(__dirname, "../prompts/sms-bot.txt"), "utf-8");

function fillTemplate(template, values) {
  return template.replace(/{{\s*(\w+)\s*}}/g, (_match, key) => values[key] ?? "");
}

// Splits Claude's reply from the internal CRM-notes summary it's instructed
// to append after a "---SUMMARY---" marker (see prompts/sms-bot.txt). Falls
// back to treating the whole response as the reply if the model ever
// forgets the marker, rather than failing the text out entirely.
function splitReplyAndSummary(raw) {
  const marker = "---SUMMARY---";
  const idx = raw.indexOf(marker);
  if (idx === -1) return { reply: raw.trim(), summary: null };
  return {
    reply: raw.slice(0, idx).trim(),
    summary: raw.slice(idx + marker.length).trim(),
  };
}

// Replaces the Zapier "AI Booking Bot Form" scenario end to end: generates
// the SMS reply with Claude (using real prior turns from GHL's conversation
// history instead of Zapier's hosted memory) and sends it directly via
// ghl.sendSms().
//
// Deliberately does NOT write the "GPT Form response" custom field anymore.
// GHL's own "AI Booking Bot - Form" workflow has a "Contact Changed" branch
// that watches that field and used to send the SMS itself - it does fire
// (confirmed live, ~minutes of delay), so for a while this wrote the field
// AND sent directly, causing every reply to go out twice. Removed the SMS
// action from that branch to fix the double-send, but the branch still
// exists (now just an idle counter + a 1-day wait) and GHL's workflow
// re-entry rule blocks a contact from re-entering via ANY trigger while
// enrolled via ANY branch - so writing that field still enrolled contacts
// into a 1-day wait that silently blocked their next reply from getting a
// response. Not writing the field avoids enrolling them into it at all.
async function handleInboundReply({ contactId, firstName, address, messageBody, priorSummary, dateSinceLastMessage }) {
  let history = await ghl.getSmsHistory(contactId);
  // The inbound message that triggered this call is already in GHL's
  // conversation thread by the time this webhook fires (and is passed
  // separately as userMessage below) - drop it from history or Claude sees
  // it twice as consecutive user turns.
  const lastTurn = history[history.length - 1];
  if (lastTurn?.role === "user" && lastTurn.content.endsWith(messageBody)) {
    history = history.slice(0, -1);
  }

  const system = fillTemplate(SYSTEM_PROMPT_TEMPLATE, {
    prospect_name: firstName || "there",
    address: address || "your property",
    summary: priorSummary || "No summary yet - this is an early exchange.",
    date_since_last_message: dateSinceLastMessage || "just now",
  });

  const raw = await claude.sendMessage({ system, history, userMessage: messageBody });
  const { reply, summary } = splitReplyAndSummary(raw);

  await ghl.sendSms(contactId, reply);

  if (summary) {
    await ghl.addNoteToContact(contactId, `Summary - ${summary}`, GHL_NOTE_USER_ID);
  }

  return { reply, summary };
}

module.exports = { handleInboundReply };
