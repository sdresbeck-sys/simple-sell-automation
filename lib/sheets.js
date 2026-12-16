const { google } = require("googleapis");

let sheetsClient = null;

async function getClient() {
  if (sheetsClient) return sheetsClient;
  // Railway has no persistent filesystem for secrets, so prefer the raw JSON
  // content via env var there; fall back to a local key file for local dev.
  const authOptions = { scopes: ["https://www.googleapis.com/auth/spreadsheets"] };
  if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    authOptions.credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  } else {
    authOptions.keyFile = process.env.GOOGLE_SERVICE_ACCOUNT_JSON_PATH;
  }
  const auth = new google.auth.GoogleAuth(authOptions);
  sheetsClient = google.sheets({ version: "v4", auth });
  return sheetsClient;
}

// values: array of 21 columns, matching the original scenario's layout
// (Call ID, GHL note link, Outcome, Summary, Recording, Contact Name,
// Customer Number, Cost, Twilio cost, Duration, Started At, End Reason,
// Assistant Name, STT cost, TTS cost, VAPI cost, LLM cost, Transcript,
// AI Detection, AI Improvement, Not-Picked-Up Count).
async function appendRow(values) {
  const sheets = await getClient();
  return sheets.spreadsheets.values.append({
    spreadsheetId: process.env.GOOGLE_SHEETS_SPREADSHEET_ID,
    range: `${process.env.GOOGLE_SHEETS_SHEET_NAME}!A:U`,
    valueInputOption: "USER_ENTERED",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [values] },
  });
}

// values: array of 16 columns, matching "Lead Tracking Sheet Youtube"'s real
// header row (Date, Scoring, Platform, Full Name, Email, Phone, Address,
// Price, Condition, Motivation, Timeline, CRM url, utm source, utm campaign,
// utm adset, utm ad). Separate spreadsheet from the call-log one above.
async function appendLeadRow(values) {
  const sheets = await getClient();
  return sheets.spreadsheets.values.append({
    spreadsheetId: process.env.GOOGLE_LEAD_SHEET_SPREADSHEET_ID,
    range: `${process.env.GOOGLE_LEAD_SHEET_NAME || "Sheet1"}!A:P`,
    valueInputOption: "USER_ENTERED",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [values] },
  });
}

module.exports = { appendRow, appendLeadRow };
