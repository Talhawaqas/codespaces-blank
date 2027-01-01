// src/lib/uploadChecklist.js
//
// What still stops an upload on the dApp's Sovereign Vault, all at once, for the list inside the upload box (founder
// approved, 29 Dec 2026). The pop-ups in handleUploadSequence stay: they name one problem at a time and are easy to miss.
// The wording is approved text: do not change it without the founder's yes.

export function missingForUpload({ connected, signedUp, trackingId, passkey, overSize, humanCheck }) {
  const out = [];
  if (!connected) out.push("Connect your wallet (top right).");
  if (!signedUp) out.push('Finish sign-up: press "Complete sign up (one free signature)" in the sidebar and sign the message.');
  if (!trackingId) out.push("Enter an Asset Tracking ID.");
  if (!passkey) out.push("Enter your Vault passkey in the sidebar.");
  if (overSize) out.push("Your files are over the size limit for your plan. Remove a file or choose a smaller one.");
  if (humanCheck) out.push("Pass the human check below. It lasts 24 hours.");
  return out;
}

/** One short line for a failed upload. Wallet libraries put whole transactions into `message`; shortMessage does not. */
export function uploadFailureReason(err) {
  const text = String(err?.reason || err?.shortMessage || err?.message || err || "Unknown error").replace(/\s+/g, " ").trim();
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

// A token amount (18 decimals, BigInt) as a short plain number: four significant digits, never "6e-9". `up` rounds up, so
// the amount asked for is always enough.
function plainAmount(wei, up) {
  let v = BigInt(wei);
  const digits = v.toString().length;
  if (digits > 4) {
    const unit = 10n ** BigInt(Math.min(digits - 4, 14)); // keeps at least four decimals on large amounts
    v = (up && v % unit ? v / unit + 1n : v / unit) * unit;
  }
  const [whole, part] = [v / 10n ** 18n, (v % 10n ** 18n).toString().padStart(18, "0").replace(/0+$/, "")];
  return part ? `${whole}.${part}` : String(whole);
}

/**
 * The storage fee is taken when the upload is registered. Without enough of the fee token the contract refuses it with an
 * error nobody can read, after the files were already sent. `tokens`: [{ label, needed, balance }] in wei, from live reads.
 * Returns the line to show, or "" when there is enough. Approved wording (founder, 1 Jan 2027).
 */
export function missingFeeToken(tokens) {
  const short = tokens.find((t) => t.needed > 0n && t.balance < t.needed);
  if (!short) return "";
  return `You need ${plainAmount(short.needed, true)} ${short.label} for this upload, but your wallet has ${plainAmount(short.balance, false)}. Get free test tokens from the Faucet, then try again.`;
}
