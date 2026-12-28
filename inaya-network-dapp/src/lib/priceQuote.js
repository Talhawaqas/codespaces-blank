// src/lib/priceQuote.js -- the one price calculation behind the pricing calculator, its payment handoff and the support
// assistant (Pricing calculator SOW, 28 Dec 2026). Server-side (orgPlans.js is server code): the calculator asks
// /api/billing/quote, which runs this, so the page, the payment step and Admin always see the same numbers.
//
// It only reads the existing price lists: orgPlans.js (USD packages), regionalPricing.js (EUR, GBP, Elite), pkPricing.js
// (PKR), addOns.js and commercePricing.js. A year is 10 months everywhere, as those lists say. Nothing is converted between
// currencies. An item without a price makes the quote "assisted"; it never counts as zero.
//
// Founder decisions (28 Dec 2026): Starter monthly is requested, not bought by card (card minimum 20); Starter 3 months by
// card costs 20 in USD / EUR / GBP with no setup fee, and can be bought again; Commerce is a priced line; no VAT is added
// (prices exclude VAT; EU / UK business customers account for it, reverse charge).

import { PACKAGES, PACKAGE_ORDER, maxExtraUsersIn, splitPackage } from "./orgPlans.js";
import { INTL_PRICES, ELITE, eliteSetupFee, USD_EXTRA_USER_MONTHLY } from "./regionalPricing.js";
import { PK_PACKAGES, PK_EXTRA_USER_MONTHLY } from "./pkPricing.js";
import { ADD_ONS, ADD_ON_KEYS, addOnForPlan, cleanAddOns } from "./addOns.js";
import { COMMERCE_PRICING } from "./commercePricing.js";

export const CURRENCIES = ["USD", "EUR", "GBP", "PKR"];
export const CARD_MINIMUM = 20;
/** Starter by card for 3 months (founder, 28 Dec 2026): everything included, no setup fee, can be bought again. */
export const STARTER_OFFER = { id: "starter_3m", months: 3, price: { USD: 20, EUR: 20, GBP: 20 } };
const PLAN_RANK = ["starter", "professional", "business", "enterprise"];
const r2 = (n) => Math.round(n * 100) / 100;
const lc = (c) => c.toLowerCase();

/** Price list for a package in a currency: { monthly, yearly, setup, extraUser } or null when not sold there. */
function listPrice(packageId, currency) {
  const pkg = PACKAGES[packageId]; if (!pkg) return null;
  if (currency === "USD") return { monthly: pkg.priceMonthly, yearly: pkg.priceYearly, setup: pkg.setupFeeUsd || 0, extraUser: USD_EXTRA_USER_MONTHLY };
  if (currency === "PKR") { const p = PK_PACKAGES[packageId]; return p ? { monthly: p.monthly, yearly: p.yearly, setup: p.setupFee, extraUser: PK_EXTRA_USER_MONTHLY } : null; }
  const t = INTL_PRICES[currency]; const p = t?.plans[packageId];
  return p ? { monthly: p.monthly, yearly: p.yearly, setup: p.setupFee, extraUser: t.extraUserMonthly } : null;
}

/** A short fingerprint of every price list, saved with each quote so a later price change is noticed. */
export const CATALOG_VERSION = (() => {
  const s = JSON.stringify([PACKAGE_ORDER.map((id) => CURRENCIES.map((c) => listPrice(id, c))), INTL_PRICES, ADD_ONS, COMMERCE_PRICING, ELITE, STARTER_OFFER]);
  let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
})();

const regionOf = (currency) => ({ PKR: "PK", EUR: "EU", GBP: "GB" })[currency] || "INTL";

/** Pure: a clean selection from untrusted input. */
export function cleanSelection(input = {}) {
  const s = input && typeof input === "object" ? input : {};
  const currency = CURRENCIES.includes(s.currency) ? s.currency : "USD";
  const packageId = PACKAGE_ORDER.includes(s.packageId) ? s.packageId : "professional";
  const interval = ["month", "year", STARTER_OFFER.id].includes(s.interval) ? s.interval : "month";
  const users = Math.max(1, Math.min(100000, Math.floor(Number(s.users) || PACKAGES[packageId].maxUsers)));
  const addOns = {};
  for (const k of ADD_ON_KEYS) {
    const v = s.addOns?.[k]; if (ADD_ONS[k].asPackage) continue;
    if (ADD_ONS[k].perUnit) { const n = Math.floor(Number(v) || 0); if (n > 0) addOns[k] = Math.min(n, 1000); } else if (v === true) addOns[k] = true;
  }
  const c = s.commerce && typeof s.commerce === "object" ? s.commerce : null;
  const int = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
  const commerce = c?.on ? { on: true, extraBranches: int(c.extraBranches, 50), extraTills: int(c.extraTills, 100), orderBlocks: int(c.orderBlocks, COMMERCE_PRICING.orderBlock.maxBlocks) } : null;
  return { currency, packageId, interval, users, addOns, commerce };
}

/** Commerce for a package: { kind, monthly, label } or { included } or { unavailable }. */
function commerceFor(packageId, currency) {
  const c = lc(currency);
  if (packageId === "enterprise" || packageId === "elite") return { included: true };
  if (packageId === "professional") return { kind: "starter", monthly: COMMERCE_PRICING.starter[c], label: "Inaya Commerce Starter (1 branch, 1 till, web store, 1 connected store)" };
  if (packageId === "business") return { kind: "bundle", monthly: r2(COMMERCE_PRICING.bundle[c] - COMMERCE_PRICING.bundle.business[c]), label: "Inaya Commerce (Business + Commerce bundle price: 2 branches, 3 tills, web store, 2 connected stores)" };
  if (packageId === "business_erp") return { kind: "addon", monthly: COMMERCE_PRICING.addon[c], label: "Inaya Commerce add-on (2 branches, 3 tills, web store, 2 connected stores)" };
  return { unavailable: true };
}

/** Pure: what Inaya Commerce adds to a package, for the calculator and for package requests (founder, 28 Dec 2026:
 *  Commerce is a priced line). commerce = { on, extraBranches, extraTills, orderBlocks } (see cleanSelection).
 *  Returns { included } (Enterprise, Elite), { unavailable } (Starter) or { amount, lines, summary }. */
export function commerceCharge(packageId, currency, interval, commerce) {
  const c = cleanSelection({ commerce, currency }).commerce;
  if (!c) return { amount: 0, lines: [], summary: null };
  const base = commerceFor(packageId, currency);
  if (base.included || base.unavailable) return { ...base, amount: 0, lines: [], summary: null };
  const months = interval === "year" ? 10 : 1; const k = lc(currency); const C = COMMERCE_PRICING;
  const lines = [{ key: "commerce", label: base.label, qty: 1, unit: r2(base.monthly * months), amount: r2(base.monthly * months) }];
  const extra = (key, label, qty, monthly) => { if (qty) lines.push({ key, label, qty, unit: r2(monthly * months), amount: r2(qty * monthly * months) }); };
  extra("commerce:branches", "Extra branch", c.extraBranches, C.extraBranch[k]);
  extra("commerce:tills", "Extra till", c.extraTills, C.extraTill[k]);
  extra("commerce:orders", `Extra ${C.orderBlock.orders.toLocaleString("en-US")} online orders a month`, c.orderBlocks, C.orderBlock[k]);
  const amount = r2(lines.reduce((s, l) => s + l.amount, 0));
  const summary = lines.map((l) => (l.qty > 1 ? `${l.qty} x ${l.label}` : l.label)).join(", ");
  return { amount, lines, summary, selection: c };
}

/**
 * Pure: the priced quote for a selection. Never throws.
 * { selection, status: "priced" | "assisted" | "invalid", reason, route: "buy" | "request" | "assisted", packageName,
 *   users: { total, included, extra, max }, lines: [{ key, label, qty, unit, amount }], setup, firstPeriod, dueToday,
 *   recurring: { amount, per }, per, nowIncluded: [names], unavailable: [names], notes: [text], catalogVersion }
 * Amounts are in selection.currency, rounded to cents (PKR to rupees).
 */
export function quote(input) {
  const sel = cleanSelection(input);
  const { currency, packageId, interval, users } = sel;
  const pkg = PACKAGES[packageId]; const price = listPrice(packageId, currency);
  const out = { selection: sel, packageName: pkg.name, lines: [], nowIncluded: [], unavailable: [], notes: [], catalogVersion: CATALOG_VERSION, status: "priced", reason: null };
  const per = interval === "year" ? "year" : interval === "month" ? "month" : "3 months"; out.per = per;
  const done = (status, reason) => ({ ...out, status, reason, route: status === "priced" ? out.route : "assisted", setup: out.setup ?? 0, firstPeriod: out.firstPeriod ?? null, dueToday: out.dueToday ?? null, recurring: out.recurring ?? null });
  if (!price) return done("assisted", packageId === "elite" && currency === "PKR" ? "Elite is not offered in PKR. Write to us and we will quote your company." : "This package has no price in this currency.");

  // Users
  const included = pkg.maxUsers; const cap = maxExtraUsersIn(regionOf(currency), pkg);
  const extra = Math.max(0, users - included); out.users = { total: Math.max(users, included), included, extra, max: included + cap };
  if (extra > cap) {
    if (packageId === "elite" || (currency === "PKR" && packageId === "enterprise")) return done("assisted", `Above ${included + cap} users we test the system at your size first, so this size is agreed with us. Send it to us and we will reply with a price.`);
    const next = PACKAGE_ORDER.slice(PACKAGE_ORDER.indexOf(packageId) + 1).find((id) => listPrice(id, currency) && PACKAGES[id].maxUsers + maxExtraUsersIn(regionOf(currency), PACKAGES[id]) >= users);
    return done("invalid", `${pkg.name} takes up to ${included + cap} users. ${next ? `For ${users} users choose ${PACKAGES[next].name}.` : "Write to us for a larger size."}`);
  }

  // Starter 3 months by card
  if (interval === STARTER_OFFER.id) {
    if (packageId !== "starter") return done("invalid", "The 3-month card offer is for Starter only.");
    const p = STARTER_OFFER.price[currency]; if (!p) return done("invalid", "The 3-month card offer is paid by card in USD, EUR or GBP.");
    if (extra || Object.keys(sel.addOns).length || sel.commerce) return done("invalid", `The 3-month offer is Starter as it is: up to ${included} users, no extras. For more, choose monthly or yearly.`);
    out.lines.push({ key: "package", label: "Starter, 3 months (card offer, setup included)", qty: 1, unit: p, amount: p });
    Object.assign(out, { setup: 0, firstPeriod: p, dueToday: p, recurring: { amount: p, per: "3 months", note: "Buy another 3 months for the same price when these end." }, route: "buy" });
    return out;
  }

  const months = interval === "year" ? 10 : 1; // a year costs 10 months
  out.lines.push({ key: "package", label: `${pkg.name} (${included} users included)`, qty: 1, unit: interval === "year" ? price.yearly : price.monthly, amount: interval === "year" ? price.yearly : price.monthly });
  if (extra) out.lines.push({ key: "extraUsers", label: "Extra users", qty: extra, unit: r2(price.extraUser * months), amount: r2(extra * price.extraUser * months) });

  // Add-ons: keep what this package sells, report what it now includes or cannot have.
  const { planId: basePlan } = splitPackage(packageId, {});
  const kept = {};
  for (const [k, v] of Object.entries(sel.addOns)) {
    if (!ADD_ONS[k].forSale) { out.unavailable.push(ADD_ONS[k].name); continue; }
    if (ADD_ONS[k].only && ADD_ONS[k].only !== packageId) { out.unavailable.push(ADD_ONS[k].name); continue; }
    if (addOnForPlan(k, basePlan)) { kept[k] = v; continue; }
    const top = ADD_ONS[k].plans[ADD_ONS[k].plans.length - 1];
    // A per-unit extra (more storage, more developers) is never "included": it is just not sold on this package.
    (!ADD_ONS[k].perUnit && PLAN_RANK.indexOf(basePlan) > PLAN_RANK.indexOf(top) ? out.nowIncluded : out.unavailable).push(ADD_ONS[k].name);
  }
  const checked = cleanAddOns(splitPackage(packageId, kept).addOns, basePlan);
  if (checked.error) return done("invalid", checked.error);
  for (const [k, v] of Object.entries(kept)) {
    const unit = ADD_ONS[k][lc(currency)];
    if (unit == null) return done("assisted", `${ADD_ONS[k].name} has no ${currency} price yet. Send your selection and we will quote it.`);
    const qty = ADD_ONS[k].perUnit ? v : 1;
    out.lines.push({ key: `addOn:${k}`, label: ADD_ONS[k].perUnit ? `${ADD_ONS[k].name}` : ADD_ONS[k].name, qty, unit: r2(unit * months), amount: r2(qty * unit * months) });
  }

  // Commerce
  if (sel.commerce) {
    const cm = commerceCharge(packageId, currency, interval, sel.commerce);
    if (cm.included) out.nowIncluded.push("Inaya Commerce");
    else if (cm.unavailable) out.unavailable.push("Inaya Commerce (from Professional)");
    else out.lines.push(...cm.lines);
  }

  // Setup: once, with a company's first package. Elite's depends on the number of users.
  const setup = packageId === "elite" ? eliteSetupFee(currency, out.users.total, price.setup) : price.setup;
  const firstPeriod = r2(out.lines.reduce((s, l) => s + l.amount, 0));
  const fix = (n) => (currency === "PKR" ? Math.round(n) : r2(n));
  Object.assign(out, { setup: fix(setup), firstPeriod: fix(firstPeriod), dueToday: fix(firstPeriod + setup), recurring: { amount: fix(firstPeriod), per } });
  out.notes.push("One-time setup is charged with a company's first package only. A setup price agreed with you in writing is applied when we activate.");
  if (currency === "EUR" || currency === "GBP") out.notes.push("Prices exclude VAT. Business customers in the EU and the UK account for VAT themselves (reverse charge).");
  if (Object.keys(kept).some((k) => /^code/.test(k))) out.notes.push("Inaya Code add-ons must cover everyone who has access; we check the number when we activate.");
  // Route: PKR and Starter monthly are requested (NayaPay / bank, or card minimum); the rest can be bought by card or bank through Payoneer.
  out.route = currency === "PKR" || (packageId === "starter" && interval === "month") ? "request" : "buy";
  if (out.route === "request" && currency !== "PKR") out.notes.push(`Starter monthly is requested and invoiced: card payments start at ${CARD_MINIMUM}.`);
  return out;
}
