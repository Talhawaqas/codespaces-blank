// src/lib/foundersJourney/redact.js -- advisory redaction for imported founder-history material.
//
// Automated detection is ADVICE ONLY (SOW §5): every source still needs the curator's review before it can be
// published. Findings never contain the matched text, only its kind and position, so nothing sensitive is logged or
// stored outside the redacted copy. Order matters: longer / more specific patterns run first.

const RULES = [
  ["private_key", /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g],
  ["jwt", /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g],
  ["api_key", /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}\b|\bsk-[A-Za-z0-9_-]{20,}\b|\bAIza[0-9A-Za-z_-]{30,}\b|\bgh[pousr]_[A-Za-z0-9]{30,}\b|\bxox[abpr]-[A-Za-z0-9-]{10,}\b|\bAKIA[0-9A-Z]{16}\b/g],
  ["secret_assignment", /\b([A-Z][A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSPHRASE|API_KEY|PRIVATE_KEY|ACCESS_KEY))\s*[:=]\s*["']?[^\s"']{6,}/g],
  ["connection_string", /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis):\/\/[^\s"'<>]+/g],
  ["seed_or_hex_key", /\b0x[a-fA-F0-9]{64}\b/g],
  ["email", /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g],
  ["card_or_iban", /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b|\b(?:\d[ -]?){13,19}\b/g],
  ["national_id", /\b\d{5}-\d{7}-\d\b/g], // Pakistan CNIC
  ["phone", /(?:\+|\b00)\d[\d\s().-]{7,16}\d\b|\b03\d{2}[\s-]?\d{7}\b/g],
];

/** Returns { text, findings: [{ kind, start, length }], count }. The text has each match replaced by [REDACTED:KIND]. */
export function redact(input, { keepEmails = [] } = {}) {
  let text = String(input ?? "");
  const findings = [];
  const keep = new Set(keepEmails.map((e) => e.toLowerCase()));
  for (const [kind, re] of RULES) {
    text = text.replace(re, (m, ...rest) => {
      if (kind === "email" && keep.has(m.toLowerCase())) return m;
      const offset = rest[rest.length - 2];
      findings.push({ kind, start: offset, length: m.length });
      if (kind === "secret_assignment") return `${rest[0]}=[REDACTED:SECRET]`;
      return `[REDACTED:${kind.toUpperCase()}]`;
    });
  }
  return { text, findings, count: findings.length };
}

/** Summary by kind, safe to show and store (no matched text). */
export function summarizeFindings(findings) {
  const out = {};
  for (const f of findings) out[f.kind] = (out[f.kind] || 0) + 1;
  return out;
}
