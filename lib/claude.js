const MODEL = "claude-sonnet-5";

// Replaces the Zapier "AI Booking Bot Form" scenario's Claude step. That
// scenario relied on Zapier's hosted conversation memory (keyed by Contact
// Id) to maintain context; here we pass real prior turns from GHL's own
// conversation history instead; see lib/ghl.js's getSmsHistory().
async function sendMessage({ system, history = [], userMessage }) {
  const messages = [...history, { role: "user", content: userMessage }];

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1024,
      system,
      messages,
    }),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(`Claude API failed: ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  const text = data?.content?.find((block) => block.type === "text")?.text || "";
  return text;
}

module.exports = { sendMessage };
