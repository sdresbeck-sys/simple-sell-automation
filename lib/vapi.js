// Mirrors the exact request body the "Form Caller" Make scenario sent to
// api.vapi.ai/call/phone, including voicemail detection and the
// analysisPlan (structuredDataPlan is what produces message.analysis
// .structuredData.outcome that the end-of-call webhook branches on).
async function placeCall({ assistantId, phoneNumberId, customerName, phoneNumber, variableValues, contactId }) {
  const res = await fetch("https://api.vapi.ai/call/phone", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.VAPI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      assistantId,
      phoneNumberId,
      customer: { name: customerName, number: phoneNumber },
      assistantOverrides: {
        variableValues,
        metadata: { contactId: contactId || "" },
        voicemailDetection: {
          provider: "twilio",
          voicemailDetectionTypes: ["machine_end_beep"],
          enabled: true,
          machineDetectionTimeout: 30,
          machineDetectionSpeechThreshold: 2400,
          machineDetectionSpeechEndThreshold: 1800,
          machineDetectionSilenceTimeout: 5000,
        },
        analysisPlan: {
          structuredDataPlan: { enabled: true },
          summaryPlan: { enabled: true },
          successEvaluationPlan: { enabled: true },
        },
      },
    }),
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

module.exports = { placeCall };
