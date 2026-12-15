// src/lib/csvParse.js -- browser-safe CSV parser (used by the import screen and src/lib/businessImport.js).

/** CSV text -> array of rows (array of strings). Handles quotes, escaped quotes, CRLF and a UTF-8 BOM. */
export function parseCsv(text) {
  const s = String(text || "").replace(/^﻿/, ""); const rows = []; let row = []; let cell = ""; let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true; else if (ch === ",") { row.push(cell); cell = ""; } else if (ch === "\n" || ch === "\r") { if (ch === "\r" && s[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ""));
}
