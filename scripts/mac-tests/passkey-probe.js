// Shared passkey probe: asks the live server for real sign-in options, then asks the browser for a passkey.
// "still waiting" after 15 s means the system passkey prompt opened (normal when no passkey is saved on this Mac).
window.__passkeyProbe = async function () {
  const out = { origin: location.origin, PublicKeyCredential: typeof PublicKeyCredential };
  try { out.platformAuthenticator = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch (e) { out.platformAuthenticator = "error " + e.name; }
  try { out.autofill = await PublicKeyCredential.isConditionalMediationAvailable?.(); } catch (e) { out.autofill = "error " + e.name; }
  const r = await fetch("/api/orgs/login/passkey", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step: "start" }) });
  const j = await r.json(); out.serverStart = r.status;
  if (!j.options) { out.get = "no options: " + JSON.stringify(j); return out; }
  const b = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
  const o = j.options; out.rpId = o.rpId;
  const pk = { ...o, challenge: b(o.challenge), allowCredentials: (o.allowCredentials || []).map((c) => ({ ...c, id: b(c.id) })) };
  const t0 = Date.now();
  out.get = await Promise.race([
    navigator.credentials.get({ publicKey: pk }).then(() => "resolved", (e) => "error " + e.name + ": " + e.message),
    new Promise((res) => setTimeout(() => res("still waiting (system passkey prompt is open)"), 15000)),
  ]);
  out.ms = Date.now() - t0; return out;
};
