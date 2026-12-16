const { google } = require("googleapis");

let gmailClient = null;

// Sends via the Gmail API over HTTPS instead of raw SMTP. Railway's network
// silently drops outbound SMTP (ports 465 and 587 both time out, even when
// connecting directly to Gmail's resolved IPv4 address), so SMTP-based
// sending (nodemailer, App Password) isn't viable there. The Gmail API
// still sends from the real Gmail account, just over HTTPS.
function getClient() {
  if (gmailClient) return gmailClient;
  const oAuth2Client = new google.auth.OAuth2(process.env.GMAIL_OAUTH_CLIENT_ID, process.env.GMAIL_OAUTH_CLIENT_SECRET);
  oAuth2Client.setCredentials({ refresh_token: process.env.GMAIL_OAUTH_REFRESH_TOKEN });
  gmailClient = google.gmail({ version: "v1", auth: oAuth2Client });
  return gmailClient;
}

// Visitor-typed text goes straight into the HTML body below, so escape it.
// Without this, a lead could put markup (fake links, images) in the address
// field and it would render inside the owner's inbox.
function esc(v) {
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Owner notification recipient. Falls back to the sending account.
const NOTIFY_TO = () => process.env.NOTIFY_EMAIL_TO || process.env.GMAIL_USER;

function buildRawMessage({ to, from, subject, html }) {
  const message = [`From: ${from}`, `To: ${to}`, `Subject: ${subject}`, "Content-Type: text/html; charset=utf-8", "", html].join("\r\n");
  return Buffer.from(message).toString("base64url");
}

// Rebuild of the Zapier "Email Notification New Lead" Zap's Step 6
// (Email by Zapier "Send Outbound Email") - same recipient, subject, and
// body layout.
async function sendNewLeadEmail({ full_name, phone, email, property_address, selling_reason, selling_reason_other, fair_price, property_condition, timeline, subject }) {
  const html = `NEW LEAD<br><br>Full Name: ${esc(full_name)}<br><br>Phone: ${esc(phone)}<br><br>Email: ${esc(email)}<br><br>Address: ${esc(property_address)}<br><br>Reason: ${esc(selling_reason)}${esc(selling_reason_other)}<br><br>Price: ${esc(fair_price)}<br><br>Condition: ${esc(property_condition)}<br><br>Timeline: ${esc(timeline)}`;

  const raw = buildRawMessage({
    to: NOTIFY_TO(),
    from: process.env.GMAIL_USER,
    subject: subject || "New Lead Facebook/Youtube",
    html,
  });

  return getClient().users.messages.send({ userId: "me", requestBody: { raw } });
}

async function sendCallOutcomeEmail({ contactName, phone, outcome, summary, recordingUrl, ghlContactUrl }) {
  const subjectPrefix = outcome === "MEETING BOOKED" ? "🎉 MEETING BOOKED" : outcome || "Call Completed";
  const html = `CALL OUTCOME: ${esc(outcome)}<br><br>Contact: ${esc(contactName)}<br><br>Phone: ${esc(phone)}<br><br>Summary: ${esc(summary)}<br><br>Recording: ${esc(recordingUrl)}<br><br>${ghlContactUrl ? `GHL Contact: ${esc(ghlContactUrl)}` : ""}`;

  const raw = buildRawMessage({
    to: NOTIFY_TO(),
    from: process.env.GMAIL_USER,
    subject: `${subjectPrefix} - ${contactName || phone || "Unknown"}`,
    html,
  });

  return getClient().users.messages.send({ userId: "me", requestBody: { raw } });
}

module.exports = { sendNewLeadEmail, sendCallOutcomeEmail };
