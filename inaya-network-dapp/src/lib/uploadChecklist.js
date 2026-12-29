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
