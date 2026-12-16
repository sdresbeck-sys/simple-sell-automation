// Real GHL custom field IDs and other constants, pulled directly from the
// live Make.com scenarios ("Form Caller", "Integration Webhooks,
// GoHighLevel" / Youtube Ads, "Step 2 transcript") so this rebuild targets
// the exact same fields as production.

module.exports = {
  CUSTOM_FIELDS: {
    // Form Caller
    CALLED_STATUS: "g7txrebLVkhy2iUyeXwu", // set to "called" on successful dispatch
    ERROR_STATUS: "gd2EuRZOyDoeV6BhBksk", // set to "error" on failed dispatch
    ERROR_DETAIL: "qY2QX8AcCPq1CRp6Xj1E",

    // Youtube Ads -> GHL
    PROPERTY_ADDRESS: "PMJPyJBX77qwtwopD82p",
    LEAD_ID: "hqrO7lBUQNkIse1aJ16a",

    // VAPI end-of-call -> GHL
    CALL_SUMMARY: "TJMrEXPpFE583mwq94QI",
    CALL_TYPE: "qdWlbGhhq0521z0oDzTA", // "outboundPhoneCall" | "inboundPhoneCall"
    NOT_PICKED_UP_COUNT: "1krfjhPK5gt7Gktxadtq", // incremented each no-answer
    FOLLOW_UP_FLAG: "O8A8kJgFvE7IWQ7EZKU7", // "AI_FOLLOW_UP"
    SUMMARY_ALT: "pwxYvVpc3zvgoiXkByVO",
    SUMMARY_ALT2: "yNzxPQ58HltgeDUtcHp2",

    // Form-fill fields read back out when handing off to another assistant
    OCCUPANCY: "CtLpnywIJvHWbX9PwXGh",
    TIMELINE: "Dm6X9b6B6p77kDPyZdj5",
    LISTED: "OqjELpOnZwUY759T3sz9",
    TYPE: "atx3Z1vo5GaiIVFaIKYM",
    REASON: "gAkRtK1SiiyUzcp36gNY",
    ASKING: "gb2pB2Zxr6n6b7Gqpc7L",
    INFO: "7vntbCLmoqOlfTKBMB7I",

    // AI Booking Bot (SMS) - pulled from a live contact's customFields,
    // matching the Zapier "AI Booking Bot Form" scenario's write targets.
    // GPT_FORM_RESPONSE is what GHL's own "AI Booking Bot - Form" workflow
    // (Contact Changed trigger) watches to actually send the SMS - this repo
    // only ever needs to write it, never send SMS directly.
    GPT_FORM_RESPONSE: "YZfb5rFLFPxuzYlqLqZn",
    MESSAGES_SENT_BY_BOT: "wjEsJENCQA7i0qNbYi86",
  },

  // Assistant IDs referenced by the handoff logic in the original scenario.
  // FORM_SUBMITTED corrected 2026-08-19: was pointing at "Form Submitted
  // Assistant" (5th_assistant_id) but the real new-lead workflow dispatches
  // via 6th_assistant_id, "Simple Sell Form Assistant Main" — confirmed
  // directly against GHL's Custom Values table.
  ASSISTANT_IDS: {
    FORM_SUBMITTED: "e469e69e-623f-4e04-8db2-47c0e6be236f",
    INBOUND: "f78180bd-61ea-4092-970d-01491dfb9555",
  },

  GHL_NOTE_USER_ID: "JJ8zSGuvYUut1nn9kL4u",
};
