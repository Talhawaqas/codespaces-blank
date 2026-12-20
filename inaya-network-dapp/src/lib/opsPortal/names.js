// src/lib/opsPortal/names.js -- keeps vendor and category names consistent in /ops (client and server).
// "amazon web services ", "Amazon  Web Services" and "AMAZON WEB SERVICES" are one vendor: a new entry takes the spelling already on file.
export const tidy = (s) => String(s || "").replace(/\s+/g, " ").trim();
export const key = (s) => tidy(s).toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, "");

// Distinct names, first spelling wins, sorted.
export function uniqueNames(list) {
  const m = new Map(); for (const n of list || []) { const t = tidy(n); const k = key(t); if (k && !m.has(k)) m.set(k, t); }
  return [...m.values()].sort((a, b) => a.localeCompare(b));
}

// The spelling on file for this name, ignoring case, spaces and punctuation; otherwise the tidied name.
export function canonical(name, known) {
  const k = key(name); if (!k) return tidy(name);
  for (const n of known || []) if (key(n) === k) return tidy(n);
  return tidy(name);
}

function dist(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 9;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { const cur = [i]; for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[b.length];
}

// A name on file that looks like a misspelling of this one (null when it is an exact match or nothing is close).
export function lookalike(name, known) {
  const k = key(name); if (k.length < 3) return null;
  let best = null, bd = 9;
  for (const n of known || []) {
    const nk = key(n); if (!nk) continue; if (nk === k) return null;
    const d = dist(k, nk); const limit = Math.min(k.length, nk.length) <= 5 ? 1 : 2;
    const prefix = (nk.startsWith(k) || k.startsWith(nk)) && Math.min(k.length, nk.length) >= 4;
    if ((d <= limit || prefix) && d < bd) { best = tidy(n); bd = d; }
  }
  return best;
}
