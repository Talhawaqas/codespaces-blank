// Pricing calculator SOW (28 Dec 2026): the shared quote engine against the SOW's acceptance numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
const { quote, STARTER_OFFER } = await import("../src/lib/priceQuote.js");

const usd = (o) => quote({ currency: "USD", ...o });

test("Elite USD monthly: the SOW examples (50, 100, 250 users)", () => {
  for (const [users, sub, setup, due] of [[50, 1299, 2999, 4298], [100, 1749, 2999, 4748], [250, 3099, 4999, 8098]]) {
    const q = usd({ packageId: "elite", users, interval: "month" });
    assert.equal(q.status, "priced"); assert.equal(q.firstPeriod, sub); assert.equal(q.setup, setup); assert.equal(q.dueToday, due); assert.equal(q.recurring.amount, sub);
  }
});

test("Elite boundaries: 99 and 101 follow the published rules, 251 is assisted", () => {
  assert.deepEqual([usd({ packageId: "elite", users: 99 }).firstPeriod, usd({ packageId: "elite", users: 99 }).setup], [1740, 2999]);
  assert.deepEqual([usd({ packageId: "elite", users: 101 }).firstPeriod, usd({ packageId: "elite", users: 101 }).setup], [1758, 4999]);
  const big = usd({ packageId: "elite", users: 251 }); assert.equal(big.status, "assisted"); assert.equal(big.route, "assisted"); assert.equal(big.dueToday, null);
});

test("Elite 50 users annual: 15,989 today, 12,990 next year", () => {
  const q = usd({ packageId: "elite", users: 50, interval: "year" });
  assert.equal(q.dueToday, 15989); assert.equal(q.recurring.amount, 12990); assert.equal(q.recurring.per, "year");
});

test("Starter: monthly is requested, yearly and the 3-month offer are bought by card", () => {
  assert.equal(usd({ packageId: "starter", interval: "month" }).route, "request");
  const y = { USD: 178, EUR: 178, GBP: 158 };
  for (const c of ["USD", "EUR", "GBP"]) {
    const q = quote({ currency: c, packageId: "starter", interval: "year" }); assert.equal(q.dueToday, y[c]); assert.equal(q.route, "buy");
    const o = quote({ currency: c, packageId: "starter", interval: STARTER_OFFER.id }); assert.equal(o.dueToday, 20); assert.equal(o.setup, 0); assert.equal(o.recurring.amount, 20); assert.equal(o.route, "buy");
  }
  assert.equal(quote({ currency: "PKR", packageId: "starter", interval: STARTER_OFFER.id }).status, "invalid");
  assert.equal(usd({ packageId: "starter", interval: STARTER_OFFER.id, users: 4 }).status, "invalid");
});

test("A paid add-on becomes Included on a larger package, and is never charged twice", () => {
  const pro = usd({ packageId: "professional", addOns: { payroll: true } });
  assert.ok(pro.lines.some((l) => l.key === "addOn:payroll"));
  const biz = usd({ packageId: "business", addOns: { payroll: true } });
  assert.ok(!biz.lines.some((l) => l.key === "addOn:payroll")); assert.ok(biz.nowIncluded.some((n) => /Payroll/.test(n)));
  assert.equal(biz.firstPeriod, 199);
  const back = usd({ packageId: "professional", addOns: { payroll: true } }); assert.equal(back.firstPeriod, 39 + 35);
  assert.ok(usd({ packageId: "professional", addOns: { powerBi: true } }).unavailable.some((n) => /Power BI/.test(n)));
  const ent = usd({ packageId: "enterprise", addOns: { powerBi: true, storageTB: 2 } });
  assert.ok(ent.nowIncluded.some((n) => /Power BI/.test(n))); assert.ok(!ent.nowIncluded.some((n) => /storage/i.test(n))); assert.ok(ent.unavailable.some((n) => /storage/i.test(n)));
});

test("Commerce is a priced line; Enterprise includes it", () => {
  assert.equal(usd({ packageId: "professional", commerce: { on: true } }).lines.find((l) => l.key === "commerce").amount, 49);
  assert.equal(usd({ packageId: "business", commerce: { on: true } }).firstPeriod, 269); // the bundle price
  assert.equal(usd({ packageId: "business_erp", commerce: { on: true } }).firstPeriod, 299 + 79);
  assert.equal(usd({ packageId: "business", commerce: { on: true }, interval: "year" }).firstPeriod, 2690);
  const ent = usd({ packageId: "enterprise", commerce: { on: true } }); assert.ok(ent.nowIncluded.includes("Inaya Commerce")); assert.equal(ent.firstPeriod, 799);
});

test("Currencies use their own lists; PKR is requested; no VAT is added", () => {
  assert.equal(quote({ currency: "GBP", packageId: "business" }).dueToday, 169 + 519);
  const pk = quote({ currency: "PKR", packageId: "business", users: 12 }); assert.equal(pk.route, "request"); assert.equal(pk.firstPeriod, 30000 + 2 * 2500);
  assert.equal(quote({ currency: "PKR", packageId: "elite" }).status, "assisted");
  const eur = quote({ currency: "EUR", packageId: "professional" }); assert.equal(eur.dueToday, 39 + 299); assert.ok(eur.notes.some((n) => /reverse charge/.test(n)));
});

test("Too many users for a package names a package that fits", () => {
  const q = usd({ packageId: "professional", users: 40 }); assert.equal(q.status, "invalid"); assert.match(q.reason, /Enterprise/);
});
