const ghl = require("./ghl");
const bland = require("./bland");
const { CUSTOM_FIELDS } = require("../field-map");

// VAPI's old end-of-call webhook incremented NOT_PICKED_UP_COUNT on every
// no-answer, which fed the native "Multi Step 4th AI Caller Reactivation
// Campaign" GHL workflow to place up to 7 follow-up calls. That workflow
// still exists but calls out through the "Caller Web Hook" custom value,
// which points at "Step 1 caller" (a Make scenario that calls VAPI
// directly) - dead now that VAPI has zero numbers. Rather than resurrect
// that chain, this replicates its actual cadence (confirmed via the GHL
// workflow's own step config: 1st Call, wait 3min, 2nd Call, wait 1 day,
// 3rd Call, wait 3min, 4th Call, wait 1 day, 5th Call, wait 3min, 6th
// Call, wait 1 day, 7th Call, stop) independently through Bland.
const NO_ANSWER_OUTCOMES = ["VOICEMAIL", "NOT PICKUP"];
// Only leads created after this cadence went live are eligible - existing
// leads that were already sitting in a no-answer state under the old
// (broken) system shouldn't suddenly get swept into a new call cadence
// they were never expecting.
const ELIGIBLE_SINCE = new Date("2026-09-07T02:19:08Z").getTime();
const MAX_ATTEMPTS = 7; // 1 initial call + up to 6 retries
// Wait (in hours) before each retry, indexed by how many retries have
// already happened (0 = wait before the 1st retry / 2nd overall call).
const WAIT_HOURS_BY_RETRY = [3 / 60, 24, 3 / 60, 24, 3 / 60, 24];
const BUSINESS_HOURS_START = 8; // 8am Pacific
const BUSINESS_HOURS_END = 20; // 8pm Pacific

function isWithinBusinessHours() {
  const hour = Number(
    new Date().toLocaleString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hour12: false })
  );
  return hour >= BUSINESS_HOURS_START && hour < BUSINESS_HOURS_END;
}

async function getLastCallTime(contactId) {
  const notes = await ghl.listNotes(contactId);
  const callNote = notes.find((n) => /Out Come -/i.test(n.body || ""));
  return callNote ? new Date(callNote.dateAdded).getTime() : null;
}

async function runRetrySweep() {
  if (!isWithinBusinessHours()) {
    return { checked: 0, retried: 0, reason: "outside business hours" };
  }

  const contacts = await ghl.searchContactsPage({ pageLimit: 100 });
  let checked = 0;
  let retried = 0;

  for (const contact of contacts) {
    if (new Date(contact.dateAdded).getTime() < ELIGIBLE_SINCE) continue;

    const outcome = ghl.getCustomField(contact, CUSTOM_FIELDS.FOLLOW_UP_FLAG);
    if (!NO_ANSWER_OUTCOMES.includes(outcome)) continue;
    checked++;

    const attempts = Number(ghl.getCustomField(contact, CUSTOM_FIELDS.NOT_PICKED_UP_COUNT) || 0);
    if (attempts >= MAX_ATTEMPTS - 1) continue;

    const lastCallTime = await getLastCallTime(contact.id);
    if (!lastCallTime) continue;

    const hoursSinceLastCall = (Date.now() - lastCallTime) / (1000 * 60 * 60);
    if (hoursSinceLastCall < WAIT_HOURS_BY_RETRY[attempts]) continue;

    const address = ghl.getCustomField(contact, CUSTOM_FIELDS.PROPERTY_ADDRESS);
    const result = await bland.placeCall({
      promptKey: "OUTBOUND_RESUBMIT",
      phoneNumber: contact.phone,
      contactId: contact.id,
      variableValues: { prospect_name: contact.firstName, address },
    });

    if (result.ok) {
      await ghl.updateContact(contact.id, {
        customField: { [CUSTOM_FIELDS.NOT_PICKED_UP_COUNT]: attempts + 1 },
      });
      retried++;
    }
  }

  return { checked, retried };
}

module.exports = { runRetrySweep };
