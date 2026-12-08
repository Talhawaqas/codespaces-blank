// test/regional-pricing.test.mjs -- Europe (EUR) and UK (GBP) price lists (src/lib/regionalPricing.js), 7 Dec 2026:
// visitors in Europe / the UK see, request and are invoiced in their own currency, the same way Pakistan sees PKR.
import { test } from "node:test";
import assert from "node:assert/strict";
import { regionOfCountry, currencyOfRegion, toIntlPlan, formatMoney, priceIn, INTL_PRICES } from "../src/lib/regionalPricing.js";
import { pricingRegion } from "../src/lib/pkPricing.js";
import { PLANS, PLAN_ORDER } from "../src/lib/orgPlans.js";
import { ADD_ONS, addOnsPrice } from "../src/lib/addOns.js";
import { COMMERCE_PRICING as CP } from "../src/lib/commercePricing.js";
import { invoiceLines } from "../src/lib/invoicing.js";
import { recommendConfig, normaliseAnswers, formatMoney as wiMoney } from "../src/lib/whyInaya/savings.js";
import { pricingFacts } from "../src/lib/whyInaya/pricing.server.js";

test("visitors are placed in PK / EU / GB / INTL by country; a company's saved region wins", () => {
  for (const c of ["DE", "fr", "IE", "NL", "ES", "IT", "NO"]) assert.equal(pricingRegion({ country: c }), "EU", c);
  for (const c of ["GB", "UK", "JE", "IM"]) assert.equal(pricingRegion({ country: c }), "GB", c);
  assert.equal(pricingRegion({ country: "PK" }), "PK");
  for (const c of ["US", "AE", "CH", "", undefined]) assert.equal(pricingRegion({ country: c }), "INTL", String(c));
  assert.equal(pricingRegion({ country: "US", orgRegion: "GB" }), "GB");
  assert.equal(pricingRegion({ country: "DE", orgRegion: "INTL" }), "INTL");
  assert.equal(pricingRegion({ country: "DE", orgRegion: "junk" }), "EU");
  assert.equal(regionOfCountry("CH"), "INTL", "Switzerland uses francs, so it stays on USD");
  assert.deepEqual(["PK", "EU", "GB", "INTL", "x"].map(currencyOfRegion), ["PKR", "EUR", "GBP", "USD", "USD"]);
});

test("every plan has an EUR and a GBP package with the same limits, priced in that currency only", () => {
  for (const cur of ["EUR", "GBP"]) for (const id of PLAN_ORDER) {
    const p = toIntlPlan(PLANS[id], cur);
    assert.ok(p, `${cur} ${id}`);
    assert.equal(p.currency, cur); assert.equal(p.paymentMethod, "bank_transfer");
    assert.equal(p.maxUsers, PLANS[id].maxUsers); assert.equal(p.maxStorageGB, PLANS[id].maxStorageGB);
    assert.equal(p.priceMonthly, INTL_PRICES[cur].plans[id].monthly);
    assert.equal(p.priceYearly, INTL_PRICES[cur].plans[id].yearly);
    assert.equal(p.setupFeeUsd, undefined);
    assert.ok(p.priceYearly < p.priceMonthly * 12, "yearly is cheaper");
  }
  assert.equal(toIntlPlan({ id: "nope" }, "EUR"), null);
  assert.equal(toIntlPlan(PLANS.starter, "JPY"), null);
});

test("money is written with the right symbol", () => {
  assert.equal(formatMoney("EUR", 39), "€39");
  assert.equal(formatMoney("GBP", 6.99), "£6.99");
  assert.equal(formatMoney("USD", 1990), "$1,990");
  assert.equal(formatMoney("PKR", 20000), "PKR 20,000");
  assert.equal(wiMoney(169, "GBP"), "£169"); assert.equal(wiMoney(-7.5, "EUR"), "-€7.50");
});

test("add-ons and Commerce lines have EUR and GBP prices", () => {
  for (const [k, a] of Object.entries(ADD_ONS)) { assert.equal(typeof a.eur, "number", k); assert.equal(typeof a.gbp, "number", k); }
  for (const k of ["starter", "addon", "bundle", "extraBranch", "extraTill", "orderBlock"]) { assert.equal(typeof CP[k].eur, "number", k); assert.equal(typeof CP[k].gbp, "number", k); }
  assert.equal(CP.bundle.gbp, CP.bundle.business.gbp + CP.addon.gbp - 9, "bundle keeps its saving in GBP");
  assert.equal(CP.bundle.eur, CP.bundle.business.eur + CP.addon.eur - 9, "bundle keeps its saving in EUR");
  assert.equal(priceIn(ADD_ONS.connect, "GBP"), ADD_ONS.connect.gbp);
  assert.equal(priceIn({ usd: 5 }, "EUR"), 5, "falls back to USD when a line has no local price");
  assert.equal(addOnsPrice({ connect: true }, { currency: "GBP" }), ADD_ONS.connect.gbp);
  assert.equal(addOnsPrice({ connect: true }, { currency: "EUR" }), ADD_ONS.connect.eur);
});

test("EUR / GBP invoices bill the local amount and setup fee", () => {
  const e = invoiceLines({ planId: "professional", interval: "month", currency: "EUR", amount: 39, setupFee: 299 }, 2);
  assert.equal(e.currency, "EUR"); assert.equal(e.total, 39 * 2 + 299);
  const g = invoiceLines({ planId: "business", interval: "year", currency: "GBP", amount: 1690, setupFee: 0 }, 5);
  assert.equal(g.total, 1690); assert.equal(g.lines.length, 1);
});

test("the Why Inaya calculator quotes Europe in EUR and the UK in GBP", () => {
  const prices = pricingFacts();
  for (const [region, cur] of [["EU", "EUR"], ["GB", "GBP"]]) {
    const ans = normaliseAnswers({ region, staff: "3-5" });
    assert.equal(ans.region, region);
    const c = recommendConfig(ans, prices);
    assert.equal(c.currency, cur);
    assert.ok(c.lines.every((l) => Number.isFinite(l.amount)), JSON.stringify(c.lines));
  }
  assert.equal(prices.gbp.professional, INTL_PRICES.GBP.plans.professional.monthly);
  assert.equal(normaliseAnswers({ region: "XX" }).region, null);
});

test("Payoneer replaces the local bank on invoices and the billing page; only Payoneer links are accepted", async () => {
  const { payoneerAccount, cleanPayLink } = await import("../src/lib/invoicing.js");
  const po = { bankName: "Citibank", accountNumber: "1" };
  const ch = { bankUsd: po, bankEur: {}, bankGbp: {}, bank: { bankName: "Local", accountNumber: "9" } };
  for (const cur of ["USD", "EUR", "GBP", "PKR"]) assert.equal(payoneerAccount(ch, cur), po, cur);
  assert.equal(payoneerAccount({ bankUsd: {}, bankEur: {}, bankGbp: {} }, "EUR"), null);
  assert.equal(cleanPayLink(""), "");
  const { payLinkFor } = await import("../src/lib/invoicing.js");
  assert.equal(payLinkFor({ paymentLink: "x" }), "x"); assert.equal(payLinkFor({}), "");
  assert.match(cleanPayLink("https://link.payoneer.com/Token?t=ABC"), /^https:\/\/link\.payoneer\.com\//);
  assert.equal(cleanPayLink("https://evil.test/payoneer.com"), null);
  assert.equal(cleanPayLink("http://payoneer.com/x"), null);
});

test("quality add-on: on by default for paying companies only (owner decision 8 Dec 2026)", async () => {
  const { resolveFeature } = await import("../src/lib/featureFlags.js");
  const on = (plan, f = {}, extra = {}) => resolveFeature("FEATURE_QUALITY_ATP", f, {}, plan, { plan, features: f, ...extra });
  assert.equal(on("enterprise"), true);
  assert.equal(on("business", {}, { addOns: { qualityAtp: true } }), true);
  assert.equal(on("professional", {}, { addOns: { qualityAtp: true } }), true);
  assert.equal(on("business"), false, "Business without the add-on");
  assert.equal(on("professional"), false);
  assert.equal(on("starter", {}, { addOns: { qualityAtp: true } }), false, "not sold on Starter");
  assert.equal(on("enterprise", { FEATURE_QUALITY_ATP: false }), false, "switched off on purpose");
});

test("card minimum: small monthly packages are invoiced a few months at once to allow card payment", async () => {
  const { cardMinMonths } = await import("../src/lib/invoicing.js");
  assert.equal(cardMinMonths({ planId: "starter", interval: "month", currency: "USD", amount: 7.99 }), 3, "3 x 7.99 = 23.97");
  assert.equal(cardMinMonths({ planId: "starter", interval: "month", currency: "GBP", amount: 6.99 }), 3);
  assert.equal(cardMinMonths({ planId: "professional", interval: "month", currency: "USD", amount: 39 }), 1);
  assert.equal(cardMinMonths({ planId: "starter", interval: "month", currency: "PKR", amountPkr: 2000 }), null, "no card for PKR");
  assert.equal(cardMinMonths({ planId: "starter", interval: "month", currency: "USD", amount: 7.99, paymentMethod: "nayapay" }), null);
});
