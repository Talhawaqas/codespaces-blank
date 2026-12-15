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

/**
 * Domestic (Pakistan) vs international vs unassigned, by currency and by package, and run rate (Geo SOW G2).
 * Only countries an admin SET count as domestic or international; guessed and unknown ones stay "unassigned".
 */
export function breakdowns(licenses, toUsd) {
  const paying = licenses.filter(isPaying);
  const usdOf = (lic) => { const v = toUsd(monthlyValue(lic), lic.currency); return v === null || !Number.isFinite(v) ? null : v; };
  const bucket = () => ({ companies: 0, mrrUsd: 0, missingRate: false });
  const add = (b, lic) => { const u = usdOf(lic); b.companies++; if (u === null) b.missingRate = true; else b.mrrUsd += u; };
  const split = { domestic: bucket(), international: bucket(), unassigned: bucket() };
  const byCurrency = {}, byPackage = {};
  for (const lic of paying) {
    add(split[!lic.billingCountry ? "unassigned" : lic.billingCountry === "PK" ? "domestic" : "international"], lic);
    const c = (byCurrency[lic.currency] ||= { ...bucket(), mrrLocal: 0 }); add(c, lic); c.mrrLocal += monthlyValue(lic);
    add((byPackage[lic.planSnapshot?.name || lic.planId || "Unknown"] ||= bucket()), lic);
  }
  const total = Object.values(split).reduce((s, b) => s + b.mrrUsd, 0);
  const fin = (b) => ({ ...b, mrrUsd: Math.round(b.mrrUsd * 100) / 100, share: total > 0 ? Math.round((b.mrrUsd / total) * 10000) / 10000 : null, ...(b.mrrLocal !== undefined ? { mrrLocal: Math.round(b.mrrLocal * 100) / 100 } : {}) });
  const map = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fin(v)]));
  return { split: map(split), byCurrency: map(byCurrency), byPackage: map(byPackage), runRateUsd: Math.round(total * 12 * 100) / 100 };
}

/**
 * Money actually confirmed in the window, next to MRR (collections are not MRR). Confirmed payments count on their
 * confirmation date (a later reversal does not erase that it was received); reversals subtract on their own date.
 */
export function collections(payments, toUsd, { from, to }) {
  const inWin = (d) => d && d >= from && d < to;
  let usd = 0, count = 0, reversals = 0, missingRate = false; const byCurrency = {};
  for (const p of payments) {
    const when = p.paymentStatus === "reversal" ? p.createdAt : ["confirmed", "reversed"].includes(p.paymentStatus) ? p.confirmedAt : null;
    if (!inWin(when)) continue;
    if (p.paymentStatus === "reversal") reversals++; else count++;
    byCurrency[p.currency] = Math.round(((byCurrency[p.currency] || 0) + p.amount) * 100) / 100;
    const u = toUsd(p.amount, p.currency); if (u === null || !Number.isFinite(u)) missingRate = true; else usd += u;
  }
  return { from, to, payments: count, reversals, byCurrency, usd: Math.round(usd * 100) / 100, missingRate };
}
