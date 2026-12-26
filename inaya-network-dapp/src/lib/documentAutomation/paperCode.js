// src/lib/documentAutomation/paperCode.js -- reads what is printed on our own papers: the QR code (the check address) or the
// document id typed from the footer. Returns the document id, or null when the code belongs to something else.
const ID = /^[a-f0-9]{24}$/i;
export function documentIdFrom(text) {
  const t = String(text ?? "").trim(); if (ID.test(t)) return t.toLowerCase(); if (t.length > 500) return null;
  try { const u = new URL(t); const id = u.searchParams.get("id") || ""; return /^https?:$/.test(u.protocol) && /\/verify-document\/?$/.test(u.pathname) && ID.test(id) ? id.toLowerCase() : null; } catch { return null; }
}
