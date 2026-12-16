const bland = require("./bland");
const retell = require("./retell");

// One place that decides which phone-AI provider places a call.
//
//   VOICE_PROVIDER=bland   (default)  - everything goes through Bland, as before
//   VOICE_PROVIDER=retell             - everything goes through Retell
//   VOICE_PROVIDER=split              - RETELL_SHARE_PERCENT (default 50) of calls go to Retell
//
// A single script can be switched on its own with VOICE_PROVIDER_<PROMPT_KEY>,
// e.g. VOICE_PROVIDER_OUTBOUND_RESUBMIT=retell (it wins over VOICE_PROVIDER).
//
// If Retell definitively refuses a call (not configured, or an HTTP error), the
// lead is called through Bland instead so no lead is dropped. Set
// VOICE_FALLBACK_TO_BLAND=0 to turn that off.
function pickProvider(promptKey) {
  const setting = String(process.env[`VOICE_PROVIDER_${promptKey}`] || process.env.VOICE_PROVIDER || "bland").toLowerCase();
  if (setting === "split") {
    const share = Number(process.env.RETELL_SHARE_PERCENT ?? 50);
    return Math.random() * 100 < share ? "retell" : "bland";
  }
  return setting === "retell" ? "retell" : "bland";
}

async function placeCall(args) {
  const provider = pickProvider(args.promptKey);

  if (provider === "retell") {
    const result = await retell.placeCall(args);
    if (result.ok || process.env.VOICE_FALLBACK_TO_BLAND === "0") {
      console.log(`voice: ${args.promptKey} placed via retell (ok=${result.ok})`);
      return { ...result, provider: "retell" };
    }
    console.error(`voice: retell refused ${args.promptKey} (HTTP ${result.status}), falling back to bland:`, JSON.stringify(result.data));
    const fallback = await bland.placeCall(args);
    return { ...fallback, provider: "bland", fellBackFrom: "retell" };
  }

  const result = await bland.placeCall(args);
  console.log(`voice: ${args.promptKey} placed via bland (ok=${result.ok})`);
  return { ...result, provider: "bland" };
}

module.exports = { placeCall, pickProvider };
