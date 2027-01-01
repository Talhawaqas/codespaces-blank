// test/erp-more.test.mjs -- subscriptions, leases, supplier checks and project risks (src/lib/erp/more.js).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { company, wipe, ok, no, day } from "./_erp.mjs";
import { dailyMore, monthlyAt, periodStart, leasePayments, presentValue } from "../src/lib/erp/more.js";

let A; let B; let c1; let c2; const s = String; const sys = (X = A) => ({ orgId: X.ORG, actorEmail: "system", system: true, membership: { role: "owner" } });
before(async () => { A = await company("erp more"); B = await company("erp more other"); c1 = await A.contact("Alpha"); c2 = await A.contact("Beta"); });
after(async () => { await wipe(A, B); });
const sub = (x = {}, who) => A.add("recur", { name: "Care plan", contactId: s(c1), departmentId: s(A.dep), price: 90, every: "MONTH", startDate: day(-40), ...x }, who);
const drafts = (no_) => A.c.invoices.find({ orgId: A.orgId, reference: no_ }).toArray();

test("periods keep their day, and money per month is right for every rhythm", () => {
  assert.equal(periodStart("2026-01-31", "MONTH", 1), "2026-02-28"); assert.equal(periodStart("2026-01-31", "MONTH", 2), "2026-03-31"); assert.equal(periodStart("2024-02-29", "YEAR", 1), "2025-02-28");
  const d = (v, st = {}, status = "ACTIVE") => ({ status, v: { price: 120, every: "YEAR", startDate: "2026-01-01", ...v }, s: st }); assert.equal(monthlyAt(d({}), "2026-05-01"), 10); assert.equal(monthlyAt(d({ every: "QUARTER" }), "2026-05-01"), 40); assert.equal(monthlyAt(d({}), "2025-12-31"), 0); assert.equal(monthlyAt(d({}, {}, "DRAFT"), "2026-05-01"), 0);
  assert.equal(monthlyAt(d({}, { endedOn: "2026-04-30" }), "2026-04-30"), 10); assert.equal(monthlyAt(d({}, { endedOn: "2026-04-30" }), "2026-05-01"), 0); assert.equal(monthlyAt(d({}, { pauses: [{ from: "2026-03-01", to: "2026-04-01" }] }), "2026-03-15"), 0); assert.equal(monthlyAt(d({}, { prices: [{ from: "2026-01-01", price: 120 }, { from: "2026-06-01", price: 240 }] }), "2026-06-01"), 20);
  const v = { startDate: "2026-01-01", endDate: "2026-12-31", every: "MONTH", payment: 100, rate: 0 }; assert.equal(leasePayments(v, "2026-10-01").length, 3); assert.equal(presentValue(v, "2026-10-01"), 300); const pv = presentValue({ ...v, rate: 12 }, "2026-10-01"); assert.ok(pv < 300 && pv > 294, s(pv));
});

test("subscriptions: one draft invoice per period, never two, never for time that is already over", async () => {
  const x = await sub(); no(await A.act("recur", x.id, "activate", {}, "fin"), /manager/i); no(await A.act("recur", x.id, "activate", {}, "staff"), /role|not found/i); const on = ok(await A.act("recur", x.id, "activate")).item; assert.equal(on.status, "ACTIVE"); assert.ok(on.nextInvoice <= day() && on.nextInvoice > day(-32), on.nextInvoice);
  await Promise.all([dailyMore(sys()), dailyMore(sys())]); await dailyMore(sys()); const inv = await drafts(x.no); assert.equal(inv.length, 1); assert.equal(inv[0].status, "DRAFT"); assert.equal(inv[0].subtotal, 90); assert.match(inv[0].lineItems[0].description, new RegExp(on.nextInvoice)); const now = await A.read("recur", x.id); assert.ok(now.nextInvoice > day());
  ok(await A.act("recur", x.id, "price", { price: 120, from: now.nextInvoice })); assert.equal((await A.read("recur", x.id)).priceNow, 90); no(await A.act("recur", x.id, "price", { price: 5, from: day(-39) }), /earliest/); ok(await A.act("recur", x.id, "bill")); const two = await drafts(x.no); assert.equal(two.length, 2); assert.ok(two.some((i) => i.subtotal === 120)); no(await A.act("recur", x.id, "bill"), /can be made from/);
  const y = await sub({ name: "Yearly", contactId: s(c2), every: "YEAR", price: 1200, startDate: day(5) }); ok(await A.act("recur", y.id, "activate")); await dailyMore(sys()); assert.equal((await drafts(y.no)).length, 0);
  no(await A.api("owner", "POST", "finance/records/recur", {}, { values: { name: "x", contactId: s(c1), departmentId: s(A.dep), price: 1, startDate: day(), endDate: day(-1) } }), /before/); no(await A.api("owner", "POST", "finance/records/recur", {}, { values: { name: "x", contactId: s(await B.contact("Theirs")), departmentId: s(A.dep), price: 1, startDate: day() } }), /wasn't found/);
});

test("subscriptions: pausing, stopping, and who left and why", async () => {
  const p = await sub({ name: "Paused", contactId: s(c2), startDate: day(-3) }); ok(await A.act("recur", p.id, "activate")); ok(await A.act("recur", p.id, "pause", { reason: "holiday" })); await dailyMore(sys()); assert.equal((await drafts(p.no)).length, 0); const back = ok(await A.act("recur", p.id, "resume")).item; assert.equal(back.nextInvoice, day());
  const later = ok(await A.act("recur", p.id, "cancel", { lastDay: day(10), why: "PRICE" })).item; assert.equal(later.status, "ACTIVE"); assert.equal(ok(await A.act("recur", p.id, "cancel", { lastDay: day(-1), why: "PRICE" })).item.status, "CANCELLED"); await dailyMore(sys()); assert.equal((await drafts(p.no)).length, 0);
  const r = ok(await A.rep("finance", "subscriptions")); assert.equal(r.rows.length, 12); assert.equal(r.customers, 1); assert.equal(r.perMonth, 90); assert.equal(r.perYear, 1080); assert.deepEqual(r.whyTheyLeft, [{ reason: "Too expensive", count: 1 }]); assert.equal(r.rows.reduce((a, x) => a + x.newCustomers, 0), day(-3).slice(0, 7) === day().slice(0, 7) ? 1 : 2, "a customer who was there at the end of a month counts for that month"); no(await A.rep("finance", "subscriptions", {}, "staff"), /role/i); assert.equal(ok(await B.rep("finance", "subscriptions")).customers, 0);
});

test("leases: what is left to pay, a warning before the last day to decide, and an end", async () => {
  no(await A.api("owner", "POST", "finance/records/lease", {}, { values: { name: "Van", party: "L", payment: 0, startDate: day(-10), endDate: day(100) } }), /above zero/); const l = await A.add("lease", { name: "Van", kind: "VEHICLE", party: "Leasing Ltd", payment: 300, startDate: day(-10), endDate: day(50), noticeDays: 45, rate: 5 });
  const on = ok(await A.act("lease", l.id, "activate")).item; assert.equal(on.decideBy, day(5)); assert.ok(on.paymentsLeft >= 1 && on.leftToPay === on.paymentsLeft * 300); assert.ok(on.valueToday < on.leftToPay); const r = ok(await A.rep("finance", "leases")); assert.equal(r.totals[0].perYear, 3600); assert.equal(r.decideSoon.length, 1);
  assert.ok((await dailyMore(sys())).told >= 1); ok(await A.act("lease", l.id, "change", { payment: 320, reason: "index" })); no(await A.act("lease", l.id, "renew", { endDate: day(20) }), /after/); ok(await A.act("lease", l.id, "renew", { endDate: day(400) })); ok(await A.act("lease", l.id, "end", { date: day(-1), reason: "returned" })); assert.equal(ok(await A.rep("finance", "leases")).active, 0);
});

test("supplier checks: no approval while papers are missing, and an old paper ends the approval", async () => {
  const S = await A.supplier("Steel Co"); await A.supplier("Unknown Co"); const k = await A.add("supcheck", { supplierId: s(S), papers: [{ name: "Insurance", have: false }], quality: "4", delivery: "2" }); no(await A.act("supcheck", k.id, "approve", { until: day(300) }), /Insurance/); no(await A.api("owner", "POST", "sourcing/records/supcheck", {}, { values: { supplierId: s(S) } }), /already/);
  ok(await A.api("owner", "PUT", `sourcing/records/supcheck/${k.id}`, {}, { values: { papers: [{ name: "Insurance", have: true, validUntil: day(20) }] } })); no(await A.act("supcheck", k.id, "approve", { until: day(300) }, "staff"), /manager/i); const on = ok(await A.act("supcheck", k.id, "approve", { until: day(300) })).item; assert.equal(on.score, 3); let r = ok(await A.rep("sourcing", "supplierChecks")); assert.equal(r.approved, 1); assert.equal(r.notChecked, 1);
  const { getOrgCollections } = await import("../src/lib/orgs.js"); const { KIT } = await import("../src/lib/erp/index.js"); await getOrgCollections(); await KIT.patch(sys(), "supcheck", k.id, { $set: { "v.papers.0.validUntil": day(-1) } }); await dailyMore(sys()); assert.equal((await A.read("supcheck", k.id)).status, "EXPIRED"); r = ok(await A.rep("sourcing", "supplierChecks")); assert.equal(r.checkAgain, 1); assert.equal(r.rows[0].missing, "Insurance");
});

test("project risks: points, level, and only for people who may see them", async () => {
  const P = (await A.c.projects.insertOne({ orgId: A.orgId, departmentId: A.dep, name: "Bridge", createdAt: new Date().toISOString() })).insertedId; const mk = (x) => A.add("prisk", { projectId: s(P), title: "Rain", chance: "5", impact: "4", plan: "Tents", ownerEmail: A.E("lead"), reviewOn: day(), ...x }); const a = await mk({}); await mk({ title: "Theft", chance: "1", impact: "3" });
  const r = ok(await A.rep("projects", "risks")); assert.equal(r.high, 1); assert.equal(r.low, 1); assert.equal(r.rows[0].project, "Bridge"); assert.equal(r.rows[0].riskPoints, 20); assert.ok((await dailyMore(sys())).told >= 1); ok(await A.act("prisk", a.id, "happened", { note: "It rained" })); assert.equal(ok(await A.rep("projects", "risks")).open, 1); no(await A.rep("projects", "risks", {}, "none"), /role/i); assert.equal(ok(await B.rep("projects", "risks")).open, 0); no(await B.api("owner", "GET", `projects/records/prisk/${a.id}`), /not found/i);
});
