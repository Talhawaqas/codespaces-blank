// src/lib/licensing/country.js -- billing country on a license (Geographic Revenue Diversification SOW, gap G1).
//
// A license may carry `billingCountry` (ISO 3166-1 alpha-2, e.g. "US", "GB", "PK", "AE"). It is optional: licenses
// without one are reported by a currency guess and labelled as a guess, never mixed with set values.
// "Paying" means a license that is active or in grace AND has had a confirmed payment (activatedAt). Pending,
// override-only, suspended, cancelled and expired licenses are never counted as revenue.

const NOT_COUNTRIES = new Set(["EU", "EZ", "UN", "QO", "AA", "ZZ"]); // groupings / reserved codes, not countries
const names = (() => { try { return new Intl.DisplayNames(["en"], { type: "region" }); } catch { return null; } })();

/** "us" / " US " -> "US"; "" / null -> null; anything that is not a real two-letter region -> throws a 400-style error. */
export function normalizeCountry(v) {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const c = String(v).trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) throw Object.assign(new Error("Billing country must be a two-letter country code, e.g. US, GB, PK, AE."), { status: 400, code: "BAD_COUNTRY" });
  const n = names?.of(c);
  if (NOT_COUNTRIES.has(c) || !n || n === c || /unknown/i.test(n)) throw Object.assign(new Error(`${c} is not a country code we recognise.`), { status: 400, code: "BAD_COUNTRY" });
  return c;
}

export const countryName = (c) => { try { return names?.of(c) || c; } catch { return c; } };

/** Currency guess for licenses with no billing country. EUR cannot name a country, USD cannot either. */
const CURRENCY_GUESS = { PKR: "PK", GBP: "GB", AED: "AE" };

export function countryOf(lic) {
  if (lic.billingCountry) return { key: lic.billingCountry, label: countryName(lic.billingCountry), source: "set" };
  const g = CURRENCY_GUESS[lic.currency];
  if (g) return { key: `~${g}`, label: `${countryName(g)} (guessed from ${lic.currency})`, source: "guessed" };
  return { key: `?${lic.currency}`, label: `Country not set (${lic.currency})`, source: "unknown" };
}

export const isPaying = (lic) => ["active", "grace_period"].includes(lic.effective?.state) && !!lic.activatedAt;

/** Monthly recurring value of one license in its own currency (yearly / 12). */
export const monthlyValue = (lic) => (lic.billingCycle === "yearly" ? Number(lic.amount || 0) / 12 : Number(lic.amount || 0));

/**
 * Pure aggregation. `toUsd(amount, currency)` -> number | null (null when no rate). Returns rows sorted by USD MRR,
 * with each country's share of the USD total and the largest-market share (concentration).
 */
export function aggregateByCountry(licenses, toUsd) {
  const m = new Map();
  let excluded = 0;
  for (const lic of licenses) {
    if (!isPaying(lic)) { excluded++; continue; }
    const c = countryOf(lic);
    const row = m.get(c.key) || { country: c.key.replace(/^[~?]/, ""), label: c.label, source: c.source, companies: 0, mrrByCurrency: {}, mrrUsd: 0, missingRate: false };
    const v = monthlyValue(lic);
    row.companies++;
    row.mrrByCurrency[lic.currency] = Math.round(((row.mrrByCurrency[lic.currency] || 0) + v) * 100) / 100;
    const usd = toUsd(v, lic.currency);
    if (usd === null || !Number.isFinite(usd)) row.missingRate = true; else row.mrrUsd += usd;
    m.set(c.key, row);
  }
  const rows = [...m.values()].map((r) => ({ ...r, mrrUsd: Math.round(r.mrrUsd * 100) / 100 }));
  const total = rows.reduce((s, r) => s + r.mrrUsd, 0);
  for (const r of rows) r.shareOfMrr = total > 0 ? Math.round((r.mrrUsd / total) * 10000) / 10000 : null;
  rows.sort((a, b) => b.mrrUsd - a.mrrUsd || a.label.localeCompare(b.label));
  return {
    rows, payingCompanies: rows.reduce((s, r) => s + r.companies, 0), notCounted: excluded,
    totalMrrUsd: Math.round(total * 100) / 100, largestShare: rows.length && total > 0 ? rows[0].shareOfMrr : null,
    countriesNotSet: rows.filter((r) => r.source !== "set").reduce((s, r) => s + r.companies, 0),
  };
}
