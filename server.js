require("dotenv").config();
// Railway's network has no outbound IPv6 route, but Node's default DNS
// ordering tries IPv6 addresses first (e.g. smtp.gmail.com), causing
// ENETUNREACH hangs before falling back to IPv4. Force IPv4-first globally.
require("dns").setDefaultResultOrder("ipv4first");
const express = require("express");
const cron = require("node-cron");
const ghl = require("./lib/ghl");
const sheets = require("./lib/sheets");
const emailer = require("./lib/email");
const bland = require("./lib/bland");
const voice = require("./lib/voice");
const retell = require("./lib/retell");
const dailyReport = require("./lib/dailyReport");
const retryCalls = require("./lib/retryCalls");
const smsBot = require("./lib/smsBot");
const { CUSTOM_FIELDS, ASSISTANT_IDS, GHL_NOTE_USER_ID } = require("./field-map");

const app = express();
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.json());
// Landing pages: fill {{SITE_URL}} (share image, canonical link) from the
// request host, and inject ad tracking from environment variables. Nothing
// is injected (and no third-party script loads) until an ID is set:
//   GA4_MEASUREMENT_ID   e.g. G-ABC123XYZ
//   GOOGLE_ADS_ID        e.g. AW-123456789
//   GOOGLE_ADS_LEAD_LABEL  conversion label for the form-submit conversion
//   META_PIXEL_ID        e.g. 1234567890123456
const fs = require("fs");
// "max" metadata checks real area codes and exchanges, not just digit count.
const { isValidPhoneNumber } = require("libphonenumber-js/max");
const path = require("path");
function trackingSnippet() {
  const ga4 = /^G-[A-Z0-9]+$/.test(process.env.GA4_MEASUREMENT_ID || "") ? process.env.GA4_MEASUREMENT_ID : "";
  const ads = /^AW-\d+$/.test(process.env.GOOGLE_ADS_ID || "") ? process.env.GOOGLE_ADS_ID : "";
  const label = /^[\w-]+$/.test(process.env.GOOGLE_ADS_LEAD_LABEL || "") ? process.env.GOOGLE_ADS_LEAD_LABEL : "";
  const pixel = /^\d+$/.test(process.env.META_PIXEL_ID || "") ? process.env.META_PIXEL_ID : "";
  let out = "";
  const gtagId = ga4 || ads;
  if (gtagId) {
    out += `<script async src="https://www.googletagmanager.com/gtag/js?id=${gtagId}"></script>\n`;
    out += `<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());`;
    if (ga4) out += `gtag('config','${ga4}');`;
    if (ads) out += `gtag('config','${ads}');`;
    out += `</script>\n`;
  }
  const cfg = { adsLead: ads && label ? `${ads}/${label}` : "" };
  out += `<script>window.SSHO_TRACK=${JSON.stringify(cfg)};</script>\n`;
  // Address suggestions. This key is public by design: restrict it in Google
  // Cloud to this site's referrer and to Places API (New) only.
  const places = /^[\w-]+$/.test(process.env.GOOGLE_MAPS_API_KEY || "") ? process.env.GOOGLE_MAPS_API_KEY : "";
  if (places) out += `<script>window.SSHO_PLACES_KEY=${JSON.stringify(places)};</script>\n`;
  if (pixel) {
    out += `<script>!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${pixel}');fbq('track','PageView');</script>\n`;
  }
  return out;
}
function servePage(file) {
  return (req, res, next) => {
    fs.readFile(path.join(__dirname, "public", file), "utf8", (err, html) => {
      if (err) return next();
      const proto = String(req.get("x-forwarded-proto") || req.protocol).split(",")[0];
      const base = `${proto}://${req.get("host")}`;
      res.set("Cache-Control", "no-cache");
      res.type("html").send(html.replace(/\{\{SITE_URL\}\}/g, base).replace("<!--TRACKING-->", trackingSnippet()));
    });
  };
}
app.get(["/", "/index.html"], servePage("index.html"));
app.get("/quiz.html", servePage("quiz.html"));
app.get("/thanks.html", servePage("thanks.html"));
app.use(express.static("public"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// GHL stores/searches phone numbers in E.164. Form inputs (e.g. Base44) arrive
// as whatever the user typed ("971-337-8423"), which fails an exact-match
// phone search and gets rejected by VAPI, which requires E.164.
function toE164(raw) {
  if (!raw) return raw;
  const s = String(raw).trim();
  // Aidan's form sends numbers like "+1 971 337 8423" - already has a
  // leading "+" but with spaces still in it, which fails GHL's exact-match
  // phone search. Strip everything but digits first, then re-add "+".
  const digits = s.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  return `+${digits}`;
}

// ---------------------------------------------------------------------
// 2. Youtube Ads -> GHL — rebuild of "Integration Webhooks, GoHighLevel".
// Fixes the original bug where addNoteToContact used a hardcoded
// contactId instead of the contact just created.
// ---------------------------------------------------------------------
app.post("/webhook/youtube-ads", async (req, res) => {
  const { phone, property_address, lead_id } = req.body;

  const contact = await ghl.createContact({
    dnd: false,
    tags: ["youtube"],
    phone,
    address: { address1: property_address },
    customField: {
      [CUSTOM_FIELDS.PROPERTY_ADDRESS]: property_address,
      [CUSTOM_FIELDS.LEAD_ID]: lead_id,
    },
  });

  await ghl.addNoteToContact(contact.id, `Lead ID:${lead_id}`, GHL_NOTE_USER_ID);

  res.sendStatus(200);
});

// ---------------------------------------------------------------------
// 3. VAPI end-of-call -> GHL + Sheets — rebuild of "Step 2 transcript".
// Point a VAPI assistant's server.url (end-of-call-report message) here.
// ---------------------------------------------------------------------
app.post("/webhook/vapi-end-of-call", async (req, res) => {
  const message = req.body.message || {};
  const structuredData = message.analysis?.structuredData || {};

  const call = {
    customerNumber: message.customer?.number,
    callRecording: message.artifact?.stereoRecordingUrl,
    summary: message.summary,
    durationMinutes: message.durationMinutes,
    cost: message.cost,
    endedReason: message.endedReason,
    assistantName: message.assistant?.name,
    stt: message.costBreakdown?.stt,
    llm: message.costBreakdown?.llm,
    tts: message.costBreakdown?.tts,
    vapiCost: message.costBreakdown?.vapi,
    twilioCost: 0.000233 * (message.durationSeconds || 0),
    callId: message.call?.id,
    outcome: structuredData.outcome,
    transcript: message.transcript,
    aiDetection: structuredData.aiDetection,
    aiImprovement: structuredData.aiImprovement,
    callBackTime: structuredData.callBacktime,
    callType: message.call?.type,
  };

  await sleep(1000);

  let contact = await ghl.searchContactByPhone(call.customerNumber);
  let isNewContact = false;

  if (!contact) {
    contact = await ghl.createContact({ phone: call.customerNumber });
    isNewContact = true;
  }

  const noteLink = `https://app.gohighlevel.com/v2/location/${contact.locationId}/contacts/detail/${contact.id}?view=note`;
  const noteBody = `Summary - ${call.summary}\n\nOut Come - ${call.outcome}\n\nCall Recording - ${call.callRecording}\n\nTranscript - ${call.transcript}`;

  const sheetRow = [
    call.callId,
    noteLink,
    call.outcome,
    call.summary,
    call.callRecording,
    contact.contactName,
    call.customerNumber,
    call.cost,
    call.twilioCost,
    call.durationMinutes,
    message.startedAt,
    call.endedReason,
    call.assistantName,
    call.stt,
    call.tts,
    call.vapiCost,
    call.llm,
    call.transcript,
    call.aiDetection,
    call.aiImprovement,
    ghl.getCustomField(contact, CUSTOM_FIELDS.NOT_PICKED_UP_COUNT),
  ];

  if (isNewContact) {
    // Mirrors (and fixes) the original scenario's "contact not found"
    // branch, which incorrectly referenced the search result's id
    // instead of the newly created contact's id.
    await ghl.updateContact(contact.id, {
      customField: {
        [CUSTOM_FIELDS.SUMMARY_ALT]: call.summary,
        [CUSTOM_FIELDS.SUMMARY_ALT2]: call.summary,
      },
    });
  } else {
    await ghl.updateContact(contact.id, {
      customField: { [CUSTOM_FIELDS.CALL_SUMMARY]: call.summary },
    });

    const NOT_PICKED_UP_OUTCOMES = ["VOICEMAIL", "NOT PICKUP"];
    const NOT_PICKED_UP_ENDED_REASONS = ["customer-did-not-answer", "customer-busy"];

    if (
      NOT_PICKED_UP_OUTCOMES.includes(call.outcome) ||
      NOT_PICKED_UP_ENDED_REASONS.includes(call.endedReason)
    ) {
      const currentCount = Number(ghl.getCustomField(contact, CUSTOM_FIELDS.NOT_PICKED_UP_COUNT) || 0);
      await ghl.updateContact(contact.id, {
        customField: {
          [CUSTOM_FIELDS.NOT_PICKED_UP_COUNT]: currentCount + 1,
          [CUSTOM_FIELDS.FOLLOW_UP_FLAG]: "AI_FOLLOW_UP",
        },
      });
      sheetRow[2] = "NOT PICKUP";
    } else if (call.outcome) {
      // MEETING BOOKED / WARM NOT INTERESTED / NOT INTERESTED / INTERESTED / CALLBACK
      await ghl.updateContact(contact.id, {
        customField: { [CUSTOM_FIELDS.CALL_TYPE]: call.callType },
      });
    } else {
      await ghl.updateContact(contact.id, {
        customField: {
          [CUSTOM_FIELDS.FOLLOW_UP_FLAG]: "AI_FOLLOW_UP",
          [CUSTOM_FIELDS.SUMMARY_ALT]: call.summary,
        },
      });
    }

    await ghl.addNoteToContact(contact.id, noteBody, GHL_NOTE_USER_ID);
  }

  try {
    await sheets.appendRow(sheetRow);
  } catch (err) {
    console.error("Failed to log to Google Sheets:", err.message);
  }

  // Handoff response: VAPI reads this body to decide whether to place a
  // follow-up call with a different assistant, matching which assistant
  // just finished (mirrors the original scenario's webhook-respond logic).
  const isFormSubmittedAssistant = message.assistant?.id === ASSISTANT_IDS.FORM_SUBMITTED;
  const handoffAssistantId = isFormSubmittedAssistant
    ? ASSISTANT_IDS.FORM_SUBMITTED
    : ASSISTANT_IDS.INBOUND;

  res.status(200).json({
    assistantId: handoffAssistantId,
    assistantOverrides: {
      variableValues: {
        prospect_name: contact.firstName,
        current: new Date().toISOString(),
        phone_number: contact.phone,
        summary: call.summary,
        occupancy: ghl.getCustomField(contact, CUSTOM_FIELDS.OCCUPANCY),
        timeline: ghl.getCustomField(contact, CUSTOM_FIELDS.TIMELINE),
        listed: ghl.getCustomField(contact, CUSTOM_FIELDS.LISTED),
        type: ghl.getCustomField(contact, CUSTOM_FIELDS.TYPE),
        reason: ghl.getCustomField(contact, CUSTOM_FIELDS.REASON),
        asking: ghl.getCustomField(contact, CUSTOM_FIELDS.ASKING),
        info: ghl.getCustomField(contact, CUSTOM_FIELDS.INFO),
        address: contact.address1,
      },
    },
  });
});

// ---------------------------------------------------------------------
// 4. Lead Intake — rebuild of the Zapier "Email Notification New Lead
// (Step 1 Only)" Zap's core logic: upsert the GHL contact, log the note,
// then dispatch the outbound call directly (no Make hop). Handles both
// brand-new leads and resubmissions from returning contacts.
//
// Two hardening pieces ported from today's live debugging of the Zapier
// version, since this endpoint can't control how many times the
// front-end's form actually calls it:
//   - dedup note marker (skip if one was written in the last 60s)
//   - wrapped in try/catch so a transient failure never leaves the
//     caller hanging or silently drops the lead
// ---------------------------------------------------------------------
const DEDUP_MARKER = "AUTO_LEAD_INTAKE_CALL_TRIGGERED";

app.post("/webhook/lead-intake", async (req, res) => {
  try {
    const {
      lead_id,
      phone: rawPhone,
      email,
      full_name,
      property_address,
      city,
      state,
      selling_reason,
      selling_reason_other,
      fair_price,
      property_condition,
      timeline,
      utm_source,
      utm_campaign,
      utm_adset,
      utm_ad,
    } = req.body;
    const phone = toE164(rawPhone);

    const notesBody = `Reason: ${selling_reason || ""}${selling_reason_other || ""}\nPrice: ${fair_price || ""}\nTimeline: ${timeline || ""}\nCondition: ${property_condition || ""}\n`;

    let contact = await ghl.searchContactByPhone(phone);
    const isNewContact = !contact;

    if (isNewContact) {
      contact = await ghl.createContact({
        firstName: full_name,
        phone,
        email,
        address1: property_address,
        city,
        state,
        tags: ["youtube"],
        customField: { [CUSTOM_FIELDS.PROPERTY_ADDRESS]: property_address, [CUSTOM_FIELDS.LEAD_ID]: lead_id },
      });
    } else {
      contact = await ghl.updateContact(contact.id, {
        firstName: full_name,
        email,
        address1: property_address,
        city,
        state,
        customField: { [CUSTOM_FIELDS.PROPERTY_ADDRESS]: property_address, [CUSTOM_FIELDS.LEAD_ID]: lead_id },
      });
    }

    await ghl.addNoteToContact(contact.id, notesBody, GHL_NOTE_USER_ID);

    // Logged unconditionally, same as the original Zap's Step 10 — runs
    // regardless of whether a call ends up being skipped below.
    try {
      await sheets.appendLeadRow([
        new Date().toLocaleDateString("en-US"),
        "",
        "Youtube",
        full_name || "",
        email || "",
        phone || "",
        property_address || "",
        fair_price || "",
        property_condition || "",
        selling_reason || "",
        timeline || "",
        `https://app.gohighlevel.com/v2/location/${process.env.GHL_LOCATION_ID}/contacts/detail/${contact.id}?view=activity`,
        utm_source || "",
        utm_campaign || "",
        utm_adset || "",
        utm_ad || "",
      ]);
    } catch (err) {
      console.error("Failed to log lead to Google Sheets:", err.message);
    }

    // Also unconditional, matching the original Zap's Step 6 (fires before
    // the DND/dedup gates below).
    try {
      await emailer.sendNewLeadEmail({
        full_name,
        phone,
        email,
        property_address,
        selling_reason,
        selling_reason_other,
        fair_price,
        property_condition,
        timeline,
      });
    } catch (err) {
      console.error("Failed to send new lead email:", err.message);
    }

    if (contact.dnd) {
      return res.status(200).json({ action: "skipped", reason: "DND flag set" });
    }

    // Dedup check: was a call already triggered for this contact in the last 60s?
    const notesList = await (async () => {
      const r = await fetch(`https://services.leadconnectorhq.com/contacts/${contact.id}/notes`, {
        headers: { Authorization: `Bearer ${process.env.GHL_API_KEY}`, Version: "2021-07-28" },
      });
      const d = await r.json().catch(() => null);
      return d?.notes || [];
    })();
    const recentDuplicate = notesList.some(
      (n) => n.body?.includes(DEDUP_MARKER) && Date.now() - new Date(n.dateAdded).getTime() < 60 * 1000
    );
    if (recentDuplicate) {
      return res.status(200).json({ action: "skipped", reason: "duplicate submission within 60s" });
    }

    await ghl.addNoteToContact(contact.id, DEDUP_MARKER, GHL_NOTE_USER_ID);

    const result = await voice.placeCall({
      promptKey: "OUTBOUND_RESUBMIT",
      phoneNumber: phone,
      contactId: contact.id,
      variableValues: {
        prospect_name: contact.firstName,
        phone_number: phone,
        email,
        address: property_address,
      },
    });

    await ghl.updateContact(contact.id, {
      customField: result.ok
        ? { [CUSTOM_FIELDS.CALLED_STATUS]: "called" }
        : {
            [CUSTOM_FIELDS.ERROR_STATUS]: "error",
            [CUSTOM_FIELDS.ERROR_DETAIL]: `Error: ${JSON.stringify(result.data)}\n\nPhone: ${phone}\n\nName: ${full_name}`,
          },
    });

    return res.status(result.ok ? 200 : 502).json({ action: "triggered", isNewContact, callResult: result.data });
  } catch (err) {
    console.error("lead-intake failed:", err);
    return res.status(500).json({ action: "error", message: err.message });
  }
});

// ---------------------------------------------------------------------
// 5. Lead Intake, two-step form — matches Aidan's actual landing page,
// which submits phone/address and the qualifying questions as two separate
// webhook calls (mirroring the two live Zaps: "Email Notification New Lead
// (Step 1 Only)" and "(Step 2 only)").
//
// Step 1 fires immediately (contact upsert, note, sheet log, email — all
// using only the data available at this point, same as the Zap), then
// waits CALL_DELAY_MS before running the guarded call trigger, giving
// step 2's qualifying data time to land first. Ported directly from the
// Run Javascript code in the live Zap's Step 9, including the guards that
// were missing from the single-shot /webhook/lead-intake above:
//   - skip if the contact was created in the last 10 min (the native GHL
//     contact-created/tag trigger already places that first call)
//   - skip if a reactivation cascade is already in progress
// Step 2 only updates the contact + note, matching the live Zap's current
// (post-cleanup) state — no email, no sheet log, no call trigger, so a
// resubmission never double-calls.
//
// Known limitation vs. Zapier: the delay is an in-process setTimeout, so a
// Railway restart during the 3-minute window drops the pending call
// silently. Zapier's Delay step persists across restarts; this doesn't.
// ---------------------------------------------------------------------
const CALL_DELAY_MS = Number(process.env.LEAD_CALL_DELAY_MS) || 3 * 60 * 1000;

async function triggerResubmitCall(contactId, { full_name, phone, email, property_address }) {
  const contact = await ghl.getContact(contactId);
  if (!contact) return { action: "skipped", reason: "contact lookup failed" };

  // Previously skipped brand-new contacts on the assumption that a native
  // GHL workflow already places their first call. Confirmed that workflow
  // only sends a text (which can get blocked by carrier content filters,
  // e.g. TextGrid) - it never actually calls. So this pipeline now places
  // the call for every lead itself instead of relying on that.
  if (contact.dnd) {
    return { action: "skipped", reason: "DND flag set" };
  }

  const notPickedUp = Number(ghl.getCustomField(contact, CUSTOM_FIELDS.NOT_PICKED_UP_COUNT) || 0);
  if (notPickedUp > 0) {
    return { action: "skipped", reason: "already mid-retry cascade" };
  }

  const notesList = await ghl.listNotes(contactId);
  const recentDuplicate = notesList.some(
    (n) => n.body?.includes(DEDUP_MARKER) && Date.now() - new Date(n.dateAdded).getTime() < 60 * 1000
  );
  if (recentDuplicate) {
    return { action: "skipped", reason: "duplicate submission within 60s" };
  }

  await ghl.addNoteToContact(contactId, DEDUP_MARKER, GHL_NOTE_USER_ID);

  const result = await voice.placeCall({
    promptKey: "OUTBOUND_RESUBMIT",
    phoneNumber: phone,
    contactId,
    variableValues: {
      prospect_name: contact.firstName,
      phone_number: phone,
      email,
      address: property_address,
    },
  });

  await ghl.updateContact(contactId, {
    customField: result.ok
      ? { [CUSTOM_FIELDS.CALLED_STATUS]: "called" }
      : {
          [CUSTOM_FIELDS.ERROR_STATUS]: "error",
          [CUSTOM_FIELDS.ERROR_DETAIL]: `Error: ${JSON.stringify(result.data)}\n\nPhone: ${phone}\n\nName: ${full_name}`,
        },
  });

  return { action: "triggered", callResult: result.data };
}

app.post("/webhook/lead-intake/step1", async (req, res) => {
  console.log("lead-intake/step1 raw body:", JSON.stringify(req.body));
  // Bot trap: the landing page has a hidden "website" field humans never fill.
  if (req.body && req.body.website) return res.status(200).json({ action: "ignored" });
  // Reject numbers that cannot be dialed before they trigger a paid call.
  if (!isValidPhoneNumber(String((req.body && req.body.phone) || ""), "US")) {
    return res.status(400).json({ action: "error", message: "invalid phone" });
  }
  try {
    const {
      lead_id,
      phone: rawPhone,
      email,
      full_name,
      property_address,
      city,
      state,
      selling_reason,
      selling_reason_other,
      fair_price,
      property_condition,
      timeline,
      utm_source,
      utm_campaign,
      utm_adset,
      utm_ad,
    } = req.body;
    const phone = toE164(rawPhone);

    const notesBody = `Reason: ${selling_reason || ""}${selling_reason_other || ""}\nPrice: ${fair_price || ""}\nTimeline: ${timeline || ""}\nCondition: ${property_condition || ""}\n`;

    let contact = await ghl.searchContactByPhone(phone);
    const isNewContact = !contact;

    if (isNewContact) {
      contact = await ghl.createContact({
        firstName: full_name,
        phone,
        email,
        address1: property_address,
        city,
        state,
        tags: ["youtube"],
        customField: { [CUSTOM_FIELDS.PROPERTY_ADDRESS]: property_address, [CUSTOM_FIELDS.LEAD_ID]: lead_id },
      });
    } else {
      contact = await ghl.updateContact(contact.id, {
        firstName: full_name,
        email,
        address1: property_address,
        city,
        state,
        customField: { [CUSTOM_FIELDS.PROPERTY_ADDRESS]: property_address, [CUSTOM_FIELDS.LEAD_ID]: lead_id },
      });
    }

    await ghl.addNoteToContact(contact.id, notesBody, GHL_NOTE_USER_ID);

    try {
      await sheets.appendLeadRow([
        new Date().toLocaleDateString("en-US"),
        "",
        "Youtube",
        full_name || "",
        email || "",
        phone || "",
        property_address || "",
        fair_price || "",
        property_condition || "",
        selling_reason || "",
        timeline || "",
        `https://app.gohighlevel.com/v2/location/${process.env.GHL_LOCATION_ID}/contacts/detail/${contact.id}?view=activity`,
        utm_source || "",
        utm_campaign || "",
        utm_adset || "",
        utm_ad || "",
      ]);
    } catch (err) {
      console.error("Failed to log lead to Google Sheets:", err.message);
    }

    try {
      await emailer.sendNewLeadEmail({
        full_name,
        phone,
        email,
        property_address,
        selling_reason,
        selling_reason_other,
        fair_price,
        property_condition,
        timeline,
      });
    } catch (err) {
      console.error("Failed to send new lead email:", err.message);
    }

    res.status(200).json({ action: "accepted", contactId: contact.id, isNewContact });

    setTimeout(() => {
      triggerResubmitCall(contact.id, { full_name, phone, email, property_address }).catch((err) =>
        console.error("Delayed call trigger failed:", err.message)
      );
    }, CALL_DELAY_MS);
  } catch (err) {
    console.error("lead-intake/step1 failed:", err);
    if (!res.headersSent) res.status(500).json({ action: "error", message: err.message });
  }
});

app.post("/webhook/lead-intake/step2", async (req, res) => {
  console.log("lead-intake/step2 raw body:", JSON.stringify(req.body));
  if (req.body && req.body.website) return res.status(200).json({ action: "ignored" });
  try {
    const {
      lead_id,
      phone: rawPhone,
      email,
      first_name,
      last_name,
      property_address,
      city,
      state,
      selling_reason,
      selling_reason_other,
      fair_price,
      property_worth,
      is_your_property_already_listed,
    } = req.body;
    // Aidan's form sends these under different keys/casing than the rest
    // of the payload - map them explicitly rather than relying on exact
    // name matches.
    const property_condition = req.body.Property_condition || req.body.property_condition;
    const timeline = req.body.sellingtimeline || req.body.timeline;
    const full_name = [first_name, last_name].filter(Boolean).join(" ") || undefined;
    const phone = toE164(rawPhone);

    const contact = await ghl.searchContactByPhone(phone);
    if (!contact) {
      return res.status(200).json({ action: "skipped", reason: "contact not found" });
    }

    const updated = await ghl.updateContact(contact.id, {
      firstName: full_name,
      email,
      address1: property_address,
      city,
      state,
      customField: { [CUSTOM_FIELDS.PROPERTY_ADDRESS]: property_address, [CUSTOM_FIELDS.LEAD_ID]: lead_id },
    });

    const notesBody = `Reason: ${selling_reason || ""}${selling_reason_other || ""}\nPrice: ${fair_price || ""}\nTimeline: ${timeline || ""}\nCondition: ${property_condition || ""}\nProperty Worth: ${property_worth || ""}\nListed: ${is_your_property_already_listed || ""}\n`;
    await ghl.addNoteToContact(updated.id, notesBody, GHL_NOTE_USER_ID);

    try {
      await emailer.sendNewLeadEmail({
        full_name,
        phone,
        email,
        property_address,
        selling_reason,
        selling_reason_other,
        fair_price,
        property_condition,
        timeline,
        subject: "New Lead Facebook/Youtube (Updated)",
      });
    } catch (err) {
      console.error("Failed to send step2 lead email:", err.message);
    }

    return res.status(200).json({ action: "updated", contactId: updated.id });
  } catch (err) {
    console.error("lead-intake/step2 failed:", err);
    return res.status(500).json({ action: "error", message: err.message });
  }
});

// ---------------------------------------------------------------------
// 6. Reactivation Cascade Dispatch (Bland) — not wired into any live GHL
// trigger yet. This exists so GHL's native "Multi Step Nth AI Caller
// Reactivation Campaign" workflows have a Bland-backed target to call
// instead of VAPI directly, once/if that number gets fully cut over.
//
// Maps the same VAPI assistant IDs already stored in GHL's "Nth Assistant
// ID" custom values to the equivalent ported Bland prompt, so the existing
// custom-value wiring doesn't need to change - only the webhook target the
// workflow calls does. Only 2 of the cascade's 4 distinct assistants are
// ported to Bland so far (steps 1/3/4 and 6); steps 5 and 8 use scripts
// ("Form Submitted Assistant", "SMMA Ad Caller") that haven't been pulled
// over, so those return "unsupported" for now rather than silently using
// the wrong script.
// ---------------------------------------------------------------------
const REACTIVATION_ASSISTANT_MAP = {
  "422cd3b7-0920-4f71-9ce4-17d6dc8b5c57": "OUTBOUND_RESUBMIT", // 1st/3rd/4th Assistant ID - "Outbound Assistant Cash Offer"
  "e469e69e-623f-4e04-8db2-47c0e6be236f": "FORM_SUBMITTED", // 6th Assistant ID - "Simple Sell Form Assistant Main"
};

app.post("/webhook/reactivation-call", async (req, res) => {
  try {
    const { phone: rawPhone, contactId, assistantId, prospect_name, address } = req.body;
    const phone = toE164(rawPhone);
    const promptKey = REACTIVATION_ASSISTANT_MAP[assistantId];

    if (!promptKey) {
      return res.status(400).json({ action: "unsupported", reason: `assistantId ${assistantId} not yet ported to Bland` });
    }

    const result = await voice.placeCall({
      promptKey,
      phoneNumber: phone,
      contactId,
      variableValues: { prospect_name, address },
    });

    return res.status(result.ok ? 200 : 502).json(result);
  } catch (err) {
    console.error("reactivation-call dispatch failed:", err);
    return res.status(500).json({ action: "error", message: err.message });
  }
});

// ---------------------------------------------------------------------
// 7. Call outcome notification — Bland calls have no equivalent of a
// native GHL "meeting booked" alert, since the CheckAvailability tool only
// checks open slots and never actually creates a calendar appointment.
// The "Bland Call Analysis" Make scenario calls this after writing the
// outcome note, so a real person finds out immediately instead of only
// via the GHL note.
// ---------------------------------------------------------------------
app.post("/webhook/call-outcome-notify", async (req, res) => {
  try {
    const { contactName, phone, outcome, summary, recordingUrl, contactId } = req.body;
    await emailer.sendCallOutcomeEmail({
      contactName,
      phone,
      outcome,
      summary,
      recordingUrl,
      ghlContactUrl: contactId
        ? `https://app.gohighlevel.com/v2/location/${process.env.GHL_LOCATION_ID}/contacts/detail/${contactId}`
        : undefined,
    });
    return res.sendStatus(200);
  } catch (err) {
    console.error("call-outcome-notify failed:", err.message);
    return res.status(500).json({ action: "error", message: err.message });
  }
});

// ---------------------------------------------------------------------
// 7b. Unknown inbound caller fallback — "Bland Call Analysis" searches
// GHL by phone before writing the outcome note; if a call comes from a
// number with no existing contact (someone calling in cold, never
// filled out a form), that search returns nothing and the note/field
// update would otherwise fail outright with GHL's "locationId is
// required" error, silently dropping the call with zero record. VAPI's
// old end-of-call webhook had this exact fallback (createContact when
// search finds nothing); this restores it for Bland's inbound path.
// ---------------------------------------------------------------------
app.post("/webhook/inbound-unknown-caller", async (req, res) => {
  try {
    const { phone, name, summary, outcome, recordingUrl, transcript } = req.body;
    const contact = await ghl.createContact({
      phone,
      firstName: name && name !== "Not Provided" ? name : undefined,
      tags: ["youtube"],
    });

    const noteBody = `Summary - ${summary || ""}\n\nOut Come - ${outcome || ""}\n\nCall Recording - ${recordingUrl || ""}\n\nTranscript - ${transcript || ""}`;
    await ghl.addNoteToContact(contact.id, noteBody, GHL_NOTE_USER_ID);

    await emailer.sendCallOutcomeEmail({
      contactName: name,
      phone,
      outcome,
      summary,
      recordingUrl,
      ghlContactUrl: `https://app.gohighlevel.com/v2/location/${process.env.GHL_LOCATION_ID}/contacts/detail/${contact.id}`,
    });

    return res.status(200).json({ action: "created", contactId: contact.id });
  } catch (err) {
    console.error("inbound-unknown-caller failed:", err.message);
    return res.status(500).json({ action: "error", message: err.message });
  }
});


// ---------------------------------------------------------------------
// 9. Retell hooks. Only used when Retell places or takes calls (see
// lib/voice.js). Both routes need ?token=<RETELL_WEBHOOK_TOKEN>.
//   /retell/webhook            - Retell posts a finished, analyzed call here;
//                                we reshape it and hand it to the same Make
//                                "Bland Call Analysis" scenario Bland uses.
//   /retell/check-availability - Retell's CheckAvailability tool; forwards to
//                                the same Make calendar scenario Bland uses.
// ---------------------------------------------------------------------
app.post("/retell/webhook", (req, res) => {
  if (!retell.tokenOk(req)) return res.sendStatus(401);
  res.sendStatus(204);
  const { event, call } = req.body || {};
  if (event !== "call_analyzed" || !call?.call_id) return;
  retell.forwardCallAnalysis(call).catch((err) => console.error("retell webhook forward failed:", err.message));
});

app.post("/retell/check-availability", async (req, res) => {
  if (!retell.tokenOk(req)) return res.sendStatus(401);
  try {
    const result = await retell.checkAvailability(req.body);
    return res.status(200).type("text/plain").send(result || "I could not check the calendar right now.");
  } catch (err) {
    console.error("retell check-availability failed:", err.message);
    return res.status(200).type("text/plain").send("I'm having trouble checking the calendar right now.");
  }
});

// ---------------------------------------------------------------------
// 8. Daily Lead Report — texts a summary of the last 24h of new leads to
// Seth's phone every morning. Manual trigger route exists for testing
// on demand instead of waiting for the scheduled time.
// ---------------------------------------------------------------------
app.post("/webhook/daily-lead-report/run", async (_req, res) => {
  try {
    const result = await dailyReport.sendDailyLeadReport();
    return res.status(200).json({ action: "sent", result });
  } catch (err) {
    console.error("daily-lead-report failed:", err.message);
    return res.status(500).json({ action: "error", message: err.message });
  }
});

cron.schedule(
  "0 8 * * *",
  () => {
    dailyReport.sendDailyLeadReport().catch((err) => console.error("Scheduled daily lead report failed:", err.message));
  },
  { timezone: "America/Los_Angeles" }
);

// ---------------------------------------------------------------------
// 9. No-answer retry cadence — rebuild of the retry cascade VAPI's
// end-of-call webhook used to drive. Checks every 30 min for leads whose
// last call outcome was VOICEMAIL/NOT PICKUP and re-calls them after a
// delay, up to a capped number of attempts.
// ---------------------------------------------------------------------
app.post("/webhook/retry-calls/run", async (_req, res) => {
  try {
    const result = await retryCalls.runRetrySweep();
    return res.status(200).json({ action: "swept", result });
  } catch (err) {
    console.error("retry-calls sweep failed:", err.message);
    return res.status(500).json({ action: "error", message: err.message });
  }
});

cron.schedule("*/30 * * * *", () => {
  retryCalls.runRetrySweep().catch((err) => console.error("Scheduled retry sweep failed:", err.message));
});

// ---------------------------------------------------------------------
// 10. AI Booking Bot (SMS) - replaces the Zapier "AI Booking Bot Form"
// scenario's Claude+2xOpenAI chain. GHL's own "AI Booking Bot - Form"
// workflow still owns both triggers and the actual SMS send (watches the
// "GPT Form response" field via its "Contact Changed" branch) - this only
// needs to replace the "Customer Replied" branch's webhook target and
// write that same field. Payload shape confirmed via a real inbound
// message against the webhook (see field-map.js for the field names).
// ---------------------------------------------------------------------
app.post("/webhook/sms-bot", (req, res) => {
  const {
    contact_id: contactId,
    first_name: firstName,
    address1: address,
    message,
    summary,
    "Date since last message recieved": dateSinceLastMessage,
  } = req.body;
  const messageBody = message?.body;

  if (!contactId || !messageBody) {
    return res.status(400).json({ action: "skipped", reason: "missing contactId or message body" });
  }

  // Ack GHL's webhook immediately - the Claude call plus several GHL API
  // writes (field update, SMS send, note) take long enough that GHL's
  // webhook action was timing out and retrying ~5 minutes later, so real
  // leads were seeing a 5-minute reply delay instead of a near-instant one.
  res.status(200).json({ action: "accepted" });

  smsBot
    .handleInboundReply({ contactId, firstName, address, messageBody, priorSummary: summary, dateSinceLastMessage })
    .catch((err) => console.error("sms-bot dispatch failed:", err.message));
});

app.get("/health", (_req, res) => res.send("ok"));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`GHL/VAPI automation server listening on port ${PORT}`);
});
