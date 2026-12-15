// test/license-billing-country.test.mjs -- Geographic Revenue Diversification SOW (gap G1): optional billing country on a
// license and the read-only revenue-by-country view. Synthetic companies only; nothing is e-mailed.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

delete process.env.RESEND_API_KEY;
process.env.INTEGRATION_ENCRYPTION_KEY ||= randomBytes(32).toString("base64");

const { getOrgCollections } = await import("../src/lib/orgs.js");
const L = await import("../src/lib/licensing/service.js");
const { revenueByCountry, listLicenses } = await import("../src/lib/licensing/admin.js");
const C = await import("../src/lib/licensing/country.js");
const clientPromise = (await import("../src/lib/mongodb.js")).default;

const RUN = randomBytes(3).toString("hex");
const made = [];
async function company(name) {
  const c = await getOrgCollections();
  const id = (await c.orgs.insertOne({ name: `${name} ${RUN}`, createdAt: new Date().toISOString() })).insertedId;
  made.push(id); return String(id);
}
after(async () => {
  const c = await getOrgCollections();
  for (const oid of made) {
    await c.orgs.deleteMany({ _id: oid }); await c.db.collection("org_subscriptions").deleteMany({ orgId: oid });
    await c.db.collection("billing_requests").deleteMany({ orgId: oid }); await c.db.collection("notifications").deleteMany({ orgId: oid }).catch(() => {});
  }
  await (await clientPromise).close().catch(() => {});
});

test("country codes: normalised, and groupings or unknown codes refused", () => {
  assert.equal(C.normalizeCountry(" us "), "US");
  assert.equal(C.normalizeCountry(""), null);
  assert.equal(C.normalizeCountry(null), null);
  for (const bad of ["EU", "ZZ", "XX", "USA", "1A", "U"]) assert.throws(() => C.normalizeCountry(bad), /country/i, bad);
});

test("aggregation counts paying licenses only, keeps guesses apart from set countries, and returns N/A with nothing to divide", () => {
  const eff = (state) => ({ state });
  const lics = [
    { billingCountry: "US", currency: "USD", billingCycle: "monthly", amount: 199, activatedAt: "x", effective: eff("active") },
    { billingCountry: "US", currency: "USD", billingCycle: "yearly", amount: 1990, activatedAt: "x", effective: eff("grace_period") },
    { currency: "PKR", billingCycle: "monthly", amount: 28000, activatedAt: "x", effective: eff("active") },          // guessed PK
    { currency: "EUR", billingCycle: "monthly", amount: 199, activatedAt: "x", effective: eff("active") },           // not set
    { billingCountry: "GB", currency: "GBP", billingCycle: "monthly", amount: 169, activatedAt: null, effective: eff("active") },   // never paid
    { billingCountry: "AE", currency: "USD", billingCycle: "monthly", amount: 199, activatedAt: "x", effective: eff("pending_activation") },
    { billingCountry: "AE", currency: "USD", billingCycle: "monthly", amount: 199, activatedAt: "x", effective: eff("admin_override") },
    { billingCountry: "AE", currency: "USD", billingCycle: "monthly", amount: 199, activatedAt: "x", effective: eff("suspended") },
  ];
  const rate = { USD: 1, PKR: 1 / 280, EUR: 1.1 };
  const out = C.aggregateByCountry(lics, (a, c) => (rate[c] ? a * rate[c] : null));
  assert.equal(out.payingCompanies, 4); assert.equal(out.notCounted, 4);
  const us = out.rows.find((r) => r.country === "US");
  assert.equal(us.companies, 2); assert.equal(us.source, "set"); assert.equal(us.mrrUsd, Math.round((199 + 1990 / 12) * 100) / 100);
  const pk = out.rows.find((r) => r.country === "PK");
  assert.equal(pk.source, "guessed"); assert.match(pk.label, /guessed from PKR/); assert.equal(pk.mrrUsd, 100);
  const eur = out.rows.find((r) => r.source === "unknown"); assert.match(eur.label, /Country not set \(EUR\)/);
  assert.equal(out.countriesNotSet, 2);
  assert.equal(out.rows[0].country, "US", "sorted by USD value");
  assert.ok(Math.abs(out.rows.reduce((s, r) => s + r.shareOfMrr, 0) - 1) < 0.001);
  assert.equal(out.largestShare, out.rows[0].shareOfMrr);
  const none = C.aggregateByCountry([], () => 1);
  assert.equal(none.largestShare, null); assert.equal(none.totalMrrUsd, 0);
  const noRate = C.aggregateByCountry([lics[3]], () => null);
  assert.equal(noRate.rows[0].missingRate, true); assert.equal(noRate.rows[0].shareOfMrr, null, "no USD total -> N/A, not 0%");
});

test("assign with a country, change it, clear it; every change is in the history; nothing else on the license moves", async () => {
  const id = await company("Geo US");
  await assert.rejects(L.assignLicense({ orgId: id, planId: "business", billingCycle: "monthly", currency: "USD", amount: 199, startDate: "2027-01-01", firstPayment: { status: "awaiting" }, billingCountry: "EU" }), /not a country/);
  await L.assignLicense({ orgId: id, planId: "business", billingCycle: "monthly", currency: "USD", amount: 199, startDate: "2027-01-01", billingCountry: "us", firstPayment: { status: "confirmed", method: "bank_transfer", reference: `BT-${RUN}-1` } });
  let lic = await L.getLicense(id);
  assert.equal(lic.billingCountry, "US");
  const before = { amount: lic.amount, planId: lic.planId, status: lic.licenseStatus, paid: lic.paidThroughDate, v: lic.licenseVersion };
  assert.deepEqual(await L.setBillingCountry({ orgId: id, country: "US" }), { billingCountry: "US", unchanged: true });
  await L.setBillingCountry({ orgId: id, country: "ae", reason: "invoice address is Dubai" });
  lic = await L.getLicense(id);
  assert.equal(lic.billingCountry, "AE");
  assert.deepEqual({ amount: lic.amount, planId: lic.planId, status: lic.licenseStatus, paid: lic.paidThroughDate, v: lic.licenseVersion }, before, "reporting field only");
  await assert.rejects(L.setBillingCountry({ orgId: id, country: "XX" }), /not a country/);
  await L.setBillingCountry({ orgId: id, country: null });
  lic = await L.getLicense(id);
  assert.equal(lic.billingCountry, undefined);
  const { ledger } = await L.licenseCollections();
  const ev = await ledger.find({ kind: "license_event", orgId: lic.orgId, eventType: "billing_country_set" }).sort({ _id: 1 }).toArray();
  assert.deepEqual(ev.map((e) => [e.previousValues?.billingCountry, e.newValues?.billingCountry]), [["US", "AE"], ["AE", null]]);
  await assert.rejects(L.setBillingCountry({ orgId: await company("Geo none"), country: "US" }), /no license/);
});

test("revenue view: a paying company is counted under its country; an unpaid one is not", async () => {
  const base = await revenueByCountry();
  const paid = await company("Geo GB");
  await L.assignLicense({ orgId: paid, planId: "business", billingCycle: "yearly", currency: "GBP", amount: 1690, startDate: "2027-01-01", billingCountry: "GB", firstPayment: { status: "confirmed", method: "bank_transfer", reference: `BT-${RUN}-2` } });
  const unpaid = await company("Geo GB unpaid");
  await L.assignLicense({ orgId: unpaid, planId: "business", billingCycle: "monthly", currency: "GBP", amount: 169, startDate: "2027-01-01", billingCountry: "GB", firstPayment: { status: "awaiting" } });
  const now = await revenueByCountry();
  const gb = (o) => o.rows.find((r) => r.country === "GB" && r.source === "set") || { companies: 0, mrrByCurrency: {} };
  assert.equal(gb(now).companies - gb(base).companies, 1);
  assert.ok(Math.abs((gb(now).mrrByCurrency.GBP || 0) - (gb(base).mrrByCurrency.GBP || 0) - 1690 / 12) < 0.02);
  assert.ok(now.ratesAsOf && now.rateSource);
  const row = (await listLicenses({ q: RUN })).rows.find((r) => r.orgId === paid);
  assert.equal(row.billingCountry, "GB");
});

test("split, breakdowns and run rate: only set countries are domestic/international; unpaid licenses never count", () => {
  const eff = { state: "active" };
  const lic = (o) => ({ activatedAt: "x", effective: eff, billingCycle: "monthly", planId: "business", planSnapshot: { name: "Business" }, ...o });
  const rows = [
    lic({ billingCountry: "PK", currency: "PKR", amount: 28000 }),
    lic({ billingCountry: "US", currency: "USD", amount: 199 }),
    lic({ billingCountry: "GB", currency: "GBP", amount: 1690, billingCycle: "yearly", planSnapshot: { name: "Enterprise" } }),
    lic({ currency: "PKR", amount: 28000 }),                                     // guessed PK -> unassigned, not domestic
    lic({ billingCountry: "US", currency: "USD", amount: 799, activatedAt: null }), // never paid
  ];
  const rate = { USD: 1, PKR: 1 / 280, GBP: 1.25 };
  const b = C.breakdowns(rows, (a, c) => a * rate[c]);
  assert.equal(b.split.domestic.companies, 1); assert.equal(b.split.domestic.mrrUsd, 100);
  assert.equal(b.split.international.companies, 2); assert.equal(b.split.international.mrrUsd, Math.round((199 + 1690 / 12 * 1.25) * 100) / 100);
  assert.equal(b.split.unassigned.companies, 1);
  const total = 100 + 199 + (1690 / 12) * 1.25 + 100;
  assert.equal(b.runRateUsd, Math.round(total * 12 * 100) / 100);
  assert.equal(b.byCurrency.PKR.companies, 2); assert.equal(b.byCurrency.PKR.mrrLocal, 56000);
  assert.equal(b.byPackage.Enterprise.companies, 1); assert.equal(b.byPackage.Business.companies, 3);
  assert.ok(Math.abs(Object.values(b.split).reduce((s, x) => s + x.share, 0) - 1) < 0.001);
  const none = C.breakdowns([], () => 1);
  assert.equal(none.split.domestic.share, null); assert.equal(none.runRateUsd, 0);
});

test("collections: confirmed payments in the window, reversals subtract on their own date, pending never counts", () => {
  const w = { from: "2026-12-01T00:00:00.000Z", to: "2026-12-31T00:00:00.000Z" };
  const pays = [
    { amount: 199, currency: "USD", paymentStatus: "confirmed", confirmedAt: "2026-12-05T00:00:00.000Z" },
    { amount: 199, currency: "USD", paymentStatus: "reversed", confirmedAt: "2026-12-06T00:00:00.000Z" },
    { amount: -199, currency: "USD", paymentStatus: "reversal", createdAt: "2026-12-07T00:00:00.000Z" },
    { amount: 999, currency: "USD", paymentStatus: "pending" },
    { amount: 199, currency: "USD", paymentStatus: "confirmed", confirmedAt: "2026-11-30T23:59:59.000Z" },
    { amount: 28000, currency: "PKR", paymentStatus: "confirmed", confirmedAt: "2026-12-10T00:00:00.000Z" },
  ];
  const c = C.collections(pays, (a, cur) => (cur === "PKR" ? a / 280 : a), w);
  assert.equal(c.payments, 3); assert.equal(c.reversals, 1);
  assert.deepEqual(c.byCurrency, { USD: 199, PKR: 28000 });
  assert.equal(c.usd, 299);
});
