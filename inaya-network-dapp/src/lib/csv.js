// src/lib/csv.js -- one safe way to write a value into a CSV file (security test, 24 Dec 2026).
// Excel and Google Sheets run a cell that starts with = + - or @ as a formula. A stranger can type such a name on a public
// booking or enquiry form, so a customer list opened by the owner could have run it. A leading apostrophe makes it plain text;
// numbers and phone numbers (-5, +92 300 1234567) stay as they are.
export function csvSafe(v) {
  if (v === null || v === undefined) return ""; if (typeof v === "number" || typeof v === "boolean") return String(v);
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return /^[\s]*[=+\-@]|^[\t\r]/.test(s) && !/^[+-]?[\d\s.,()-]+%?$/.test(s) ? `'${s}` : s;
}
/** Safe and quoted when needed. */
export function csvCell(v) { const s = csvSafe(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }
