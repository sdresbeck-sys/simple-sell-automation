const BASE_URL = "https://services.leadconnectorhq.com";
const API_VERSION = "2021-07-28";

function headers() {
  return {
    Authorization: `Bearer ${process.env.GHL_API_KEY}`,
    Version: API_VERSION,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

async function request(path, options = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: { ...headers(), ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(`GHL API ${options.method || "GET"} ${path} failed: ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function searchContactByPhone(phone) {
  const data = await request("/contacts/search", {
    method: "POST",
    body: JSON.stringify({
      locationId: process.env.GHL_LOCATION_ID,
      page: 1,
      pageLimit: 1,
      filters: [{ field: "phone", operator: "eq", value: phone }],
    }),
  });
  return data?.contacts?.[0] || null;
}

async function searchContactsPage({ pageLimit = 50 } = {}) {
  const data = await request("/contacts/search", {
    method: "POST",
    body: JSON.stringify({
      locationId: process.env.GHL_LOCATION_ID,
      pageLimit,
      sort: [{ field: "dateAdded", direction: "desc" }],
    }),
  });
  return data?.contacts || [];
}

async function getContact(contactId) {
  const data = await request(`/contacts/${contactId}`, { method: "GET" });
  return data?.contact || null;
}

// GHL's write API expects customFields as an array of {id, value} objects,
// not the flat {fieldId: value} map this codebase was built with. Convert
// transparently here so call sites can keep using the flat map shape.
function normalizeFields(fields) {
  if (!fields.customField) return fields;
  const { customField, ...rest } = fields;
  return {
    ...rest,
    customFields: Object.entries(customField).map(([id, value]) => ({ id, value })),
  };
}

async function createContact(fields) {
  try {
    const data = await request("/contacts/", {
      method: "POST",
      body: JSON.stringify({ locationId: process.env.GHL_LOCATION_ID, ...normalizeFields(fields) }),
    });
    return data?.contact || null;
  } catch (err) {
    // GHL rejects creation with a 400 when the phone/email already matches
    // an existing contact, but hands back that contact's id in meta - fall
    // back to an update instead of failing the whole request. Guards
    // against search-then-create races/flakiness rather than relying on
    // searchContactByPhone always finding an existing match first.
    const existingId = err.status === 400 && err.data?.meta?.contactId;
    if (existingId) {
      return updateContact(existingId, fields);
    }
    throw err;
  }
}

async function updateContact(contactId, fields) {
  try {
    const data = await request(`/contacts/${contactId}`, {
      method: "PUT",
      body: JSON.stringify(normalizeFields(fields)),
    });
    return data?.contact || null;
  } catch (err) {
    // Same duplicate-contact rejection as createContact, but triggered when
    // an updated field (e.g. email) collides with a DIFFERENT existing
    // contact. meta.matchingField names which top-level field conflicted -
    // drop just that field and retry once so the rest of the update (name,
    // address, custom fields) still lands instead of failing entirely.
    const conflictField = err.status === 400 && err.data?.meta?.matchingField;
    if (conflictField && conflictField in fields) {
      const { [conflictField]: _dropped, ...rest } = fields;
      return updateContact(contactId, rest);
    }
    throw err;
  }
}

// Read counterpart to normalizeFields: GHL returns customFields as an
// array of {id, value}, not a flat map, so contact.customField?.[fieldId]
// was always undefined. Use this instead: getCustomField(contact, fieldId).
function getCustomField(contact, fieldId) {
  return contact?.customFields?.find((f) => f.id === fieldId)?.value;
}

async function addNoteToContact(contactId, body, userId) {
  return request(`/contacts/${contactId}/notes`, {
    method: "POST",
    body: JSON.stringify({ body, userId }),
  });
}

async function listNotes(contactId) {
  const data = await request(`/contacts/${contactId}/notes`, { method: "GET" });
  return data?.notes || [];
}

async function sendSms(contactId, message) {
  return request("/conversations/messages", {
    method: "POST",
    body: JSON.stringify({ type: "SMS", contactId, message }),
  });
}

// Replaces Zapier's hosted Claude "memory" (keyed by Contact Id) for the SMS
// bot with real prior turns pulled from GHL's own conversation thread. The
// same contact-level conversation also carries the daily lead report pushes
// and "aiCallererroMessage" emails (shared inbox per contact, not per
// channel), so filter to actual SMS turns and drop the report boilerplate
// rather than trusting message "type" alone.
async function getSmsHistory(contactId, { limit = 20 } = {}) {
  const convos = await request(`/conversations/search?locationId=${process.env.GHL_LOCATION_ID}&contactId=${contactId}`, {
    method: "GET",
  });
  const conversationId = convos?.conversations?.[0]?.id;
  if (!conversationId) return [];

  const data = await request(`/conversations/${conversationId}/messages?limit=100`, { method: "GET" });
  const messages = data?.messages?.messages || [];

  const turns = messages
    .filter((m) => m.messageType === "TYPE_SMS" || m.messageType === "TYPE_CUSTOM_SMS")
    .filter((m) => m.body && !m.body.startsWith("Daily Lead Report") && !m.body.startsWith("📋 Daily Lead Report"))
    .reverse() // API returns newest first
    .slice(-limit)
    .map((m) => ({ role: m.direction === "inbound" ? "user" : "assistant", content: m.body }));

  // Claude's Messages API requires strict user/assistant alternation
  // starting with "user" - real threads often break both rules (several
  // outbound re-engagement texts in a row with no reply, or the bot's own
  // opener as the very first message). Merge consecutive same-role turns
  // and drop a leading assistant turn rather than let the API 400.
  const merged = [];
  for (const turn of turns) {
    const last = merged[merged.length - 1];
    if (last && last.role === turn.role) {
      last.content += `\n${turn.content}`;
    } else {
      merged.push({ ...turn });
    }
  }
  if (merged[0]?.role === "assistant") merged.shift();
  return merged;
}

module.exports = {
  searchContactByPhone,
  searchContactsPage,
  getContact,
  createContact,
  updateContact,
  addNoteToContact,
  listNotes,
  sendSms,
  getSmsHistory,
  getCustomField,
};
