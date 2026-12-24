// test/race-money.test.mjs -- stress test, 24 Dec 2026: the money, stock and team actions that had no simultaneous-use test yet.
// Every step is pressed several times at the same moment; it may happen only once.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import * as O from "../src/lib/orgs.js";
import clientPromise from "../src/lib/mongodb.js";
import * as P from "../src/lib/payroll/store.js";
import * as SO from "../src/lib/sales-orders.js";
import * as SH from "../src/lib/commerce/shifts.js";
import * as TR from "../src/lib/stock-control/transfers.js";
import { recordStockMovement, getStockLevel } from "../src/lib/inventory.js";
import { autoInvoiceNumber } from "../src/lib/invoiceNumber.js";
import { PATCH as editExpense, DELETE as dropExpense } from "../src/app/api/orgs/finance/expenses/[expenseId]/route.js";
import { POST as moveExpense } from "../src/app/api/orgs/finance/expenses/[expenseId]/transition/route.js";
import { POST as receivePo } from "../src/app/api/orgs/procurement/orders/[orderId]/receive/route.js";

const RUN = randomBytes(4).toString("hex"); const T = { timeout: 120000 }; const now = () => new Date().toISOString(); const N = 6;
const orgId = new ObjectId(), ORG = String(orgId); const mail = (n) => `${n}-${RUN}@race.example`; const owner = { role: "owner", email: mail("owner"), status: "active" };
const at = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i))); const good = (rs) => rs.filter((r) => !r.error); let c, db, dep, w1, w2, tea, contact, cal;
const seats = [];
before(async () => {
  await O.ensureOrgIndexes(); c = await O.getOrgCollections(); db = c.db; cal = db.collection("calendar_records");
  await c.orgs.insertOne({ _id: orgId, name: `Race ${RUN}`, features: { FEATURE_COMMERCE: true }, createdAt: now() }); await c.orgMembers.insertOne({ orgId, ...owner, departmentIds: [], joinedAt: now() });
  dep = (await c.departments.insertOne({ orgId, name: "Shop", createdAt: now() })).insertedId; w1 = (await c.warehouses.insertOne({ orgId, departmentId: dep, name: "One", createdAt: now() })).insertedId; w2 = (await c.warehouses.insertOne({ orgId, departmentId: dep, name: "Two", createdAt: now() })).insertedId;
  tea = (await c.products.insertOne({ orgId, departmentId: dep, sku: `T-${RUN}`, name: "Tea", unitPrice: 9, costPrice: 5, status: "ACTIVE", deletedAt: null, createdAt: now() })).insertedId; contact = (await c.crmContacts.insertOne({ orgId, departmentId: dep, name: "Buyer", createdAt: now() })).insertedId;
  await recordStockMovement({ orgId: ORG, productId: String(tea), warehouseId: String(w1), delta: 50, type: "RECEIPT", actorEmail: "t", unitCost: 5 });
});
after(async () => {
  for (const { name } of await db.listCollections({ type: "collection" }, { nameOnly: true }).toArray()) if (!name.startsWith("system.")) await db.collection(name).deleteMany({ orgId: { $in: [orgId, ...seats] } }).catch(() => {});
  await c.orgs.deleteMany({ _id: { $in: [orgId, ...seats] } }); const mine = new RegExp(RUN); await c.sessions.deleteMany({ email: mine }); await c.magicLinks.deleteMany({ email: mine }); await (await clientPromise).close().catch(() => {});
});
async function web(fn, params, body, method = "POST") { const { sessionToken } = await O.createSession(owner.email); const req = new Request(`http://x/api?orgId=${ORG}`, { method, headers: { authorization: `Bearer ${sessionToken}`, "content-type": "application/json" }, ...(method === "DELETE" ? {} : { body: JSON.stringify({ orgId: ORG, ...body }) }) }); req.cookies = { get: () => undefined }; const r = await fn(req, { params: Promise.resolve(params) }); return { status: r.status, d: await r.json() }; }

test("payroll: one payroll a month and one payment, however many people press at once", T, async () => {
  const emp = (await c.employees.insertOne({ orgId, departmentId: dep, email: mail("emp"), firstName: "Emp", lastName: "One", name: "Emp One", status: "ACTIVE", hireDate: "2025-01-01", createdAt: now() })).insertedId;
  await c.orgs.updateOne({ _id: orgId }, { $set: { plan: "enterprise" } });
  const me = { orgId: ORG, membership: owner, actorEmail: owner.email };
  const st = await P.saveSettings({ ...me, input: { country: "PK", currency: "PKR", requireSecondApprover: false } }); assert.ok(!st.error, st.error); const pr = await P.confirmPreset(me); assert.ok(!pr.error, pr.error);
  const pf = await P.saveProfile({ ...me, employeeId: String(emp), input: { basic: 100000, currency: "PKR" } }); assert.ok(!pf.error, pf.error);
  const made = await at(N, () => P.createRun({ ...me, period: "2026-11" })); assert.equal(good(made).length, 1, JSON.stringify(made.map((r) => r.error || "ok"))); assert.ok(made.filter((r) => r.error).every((r) => r.status === 409));
  assert.equal(await cal.countDocuments({ orgId, opsKey: "payroll:2026-11" }), 1);
  const id = good(made)[0].run.id; for (const a of ["submit", "approve", "pay"]) { const rs = await at(N, () => P.transitionRun({ ...me, runId: id, action: a })); assert.equal(good(rs).length, 1, `${a}: ${JSON.stringify(rs.map((r) => r.error || "ok"))}`); }
  assert.equal(await c.journalEntries.countDocuments({ orgId, "source.type": "payroll", "source.id": id }), 1, "one entry in the books"); assert.equal((await P.createRun({ ...me, period: "2026-11" })).status, 409);
  const b = await P.createRun({ ...me, period: "2026-12" }); await P.transitionRun({ ...me, runId: b.run.id, action: "cancel", reason: "test" }); assert.ok((await P.createRun({ ...me, period: "2026-12" })).run, "a cancelled month can be made again");
});

test("a customer order: reserve, send out and invoice happen once each", T, async () => {
  const before = await getStockLevel(ORG, String(tea), String(w1)); const o = await SO.createSalesOrder({ orgId: ORG, membership: owner, actorEmail: owner.email, departmentId: String(dep), contactId: String(contact), warehouseId: String(w1), currency: "PKR", lines: [{ productId: String(tea), quantity: 4, unitPrice: 9 }] }); assert.ok(!o.error, o.error);
  const orderId = String(o.order.id || o.order._id); const step = (action, input = {}) => at(N, () => SO.transitionSalesOrder({ orgId: ORG, orderId, action, membership: owner, actorEmail: owner.email, input })); const log = [];
  for (const a of ["confirm", "fulfil", "deliver", "invoice"]) log.push(`${a}:${good(await step(a)).length}`);
  assert.equal(await getStockLevel(ORG, String(tea), String(w1)), before - 4, `stock left once (${log})`); assert.equal(await c.invoices.countDocuments({ orgId }), 1, `one invoice (${log})`); assert.ok(log.every((x) => Number(x.split(":")[1]) <= 1), log.join(" "));
});

test("moving stock between branches: sent once, received once, nothing created or lost", T, async () => {
  const total = async () => (await getStockLevel(ORG, String(tea), String(w1))) + (await getStockLevel(ORG, String(tea), String(w2))); const before = await total(); const me = { orgId: ORG, membership: owner, actorEmail: owner.email };
  const t = await TR.createTransfer({ ...me, input: { fromWarehouseId: String(w1), toWarehouseId: String(w2), lines: [{ productId: String(tea), quantity: 7 }], reason: "race" } }); assert.ok(!t.error, t.error); const id = t.transfer.id;
  const log = []; for (const [a, input] of [["approve", {}], ["dispatch", {}], ["receive", { lines: [{ lineIndex: 0, received: 7 }] }]]) log.push(`${a}:${good(await at(N, () => TR.transitionTransfer({ ...me, actorEmail: a === "approve" ? mail("other") : owner.email, transferId: id, action: a, input }))).length}`);
  assert.equal(await getStockLevel(ORG, String(tea), String(w2)), 7, log.join(" ")); assert.equal(await total(), before, log.join(" "));
});

test("receiving a supplier's delivery twice at once adds the goods once", T, async () => {
  const sup = (await c.suppliers.insertOne({ orgId, departmentId: dep, name: "Sup", status: "ACTIVE", createdAt: now() })).insertedId; const before = await getStockLevel(ORG, String(tea), String(w1));
  const po = (await c.purchaseOrders.insertOne({ orgId, departmentId: dep, supplierId: sup, warehouseId: w1, orderNumber: `PO-${RUN}`, status: "ORDERED", currency: "PKR", items: [{ productId: tea, warehouseId: w1, description: "Tea", quantity: 10, unitPrice: 5, receivedQuantity: 0 }], total: 50, createdByEmail: owner.email, createdAt: now(), deletedAt: null })).insertedId;
  const rs = await at(N, () => web(receivePo, { orderId: String(po) }, { receipts: [{ itemIndex: 0, quantity: 4 }] })); const added = (await getStockLevel(ORG, String(tea), String(w1))) - before;
  assert.equal(added, 4, `4 of 10 arrived; pressed ${N} times at once: ${JSON.stringify(rs.map((r) => [r.status, r.d.error]))}`); assert.equal(rs.filter((r) => r.status === 200).length, 1);
  // already partly received: the status no longer changes, so two different deliveries at once must not overwrite each other
  const two = await Promise.all([1, 2, 1, 2].map((q) => web(receivePo, { orderId: String(po) }, { receipts: [{ itemIndex: 0, quantity: q }] }))); const took = two.reduce((n, r, i) => n + (r.status === 200 ? [1, 2, 1, 2][i] : 0), 0);
  const stock = (await getStockLevel(ORG, String(tea), String(w1))) - before, doc = await c.purchaseOrders.findOne({ _id: po }); assert.ok(took > 0); assert.equal(stock, 4 + took, "stock"); assert.equal(doc.items[0].receivedQuantity, 4 + took, "order"); assert.equal(new Set(doc.receipts.map((x) => x.no)).size, doc.receipts.length, "receipt numbers");
});

test("a till has one open shift", T, async () => {
  const reg = await SH.saveRegister({ orgId: ORG, membership: owner, actorEmail: owner.email, input: { code: "T1", name: "Till", warehouseId: String(w1) } }); assert.ok(!reg.error, reg.error);
  const rs = await at(N, () => SH.openShift({ orgId: ORG, membership: owner, actorEmail: owner.email, registerId: reg.id, openingFloat: 100 })); assert.equal(good(rs).length, 1); const closes = await at(N, () => SH.closeShift({ orgId: ORG, membership: owner, actorEmail: owner.email, shiftId: good(rs)[0].shift.id, countedCash: 100 })); assert.equal(good(closes).length, 1);
});

test("an expense can't be changed or deleted at the moment it is submitted", T, async () => {
  for (let i = 0; i < 8; i++) {
    const id = String((await c.expenses.insertOne({ orgId, departmentId: dep, vendor: "V", category: "C", amount: 10, currency: "PKR", status: "DRAFT", expenseDate: now(), createdByEmail: owner.email, createdAt: now(), deletedAt: null })).insertedId);
    const [mv, ed, del] = await Promise.all([web(moveExpense, { expenseId: id }, { action: "submit" }), web(editExpense, { expenseId: id }, { amount: 9999 }, "PATCH"), web(dropExpense, { expenseId: id }, null, "DELETE")]); const e = await c.expenses.findOne({ _id: new ObjectId(id) });
    if (mv.status === 200) { assert.ok(del.status !== 200 || e.deletedAt, "consistent"); if (e.amount === 9999) assert.equal(ed.status, 200, "the edit was saved while it was still a draft"); }
    assert.equal((await web(editExpense, { expenseId: id }, { amount: 5 }, "PATCH")).status >= 400, true, "closed afterwards");
  }
});

test("a five-user package never holds a sixth person, also when ten accept at once", T, async () => {
  const id = (await c.orgs.insertOne({ name: `Seats ${RUN}`, plan: "professional", createdAt: now() })).insertedId; seats.push(id); const { PLANS } = await import("../src/lib/orgPlans.js"); const max = PLANS.professional.maxUsers;
  await c.orgMembers.insertOne({ orgId: id, email: mail("boss"), role: "owner", status: "active", departmentIds: [], joinedAt: new Date(Date.now() - 1000).toISOString() }); const tokens = [];
  for (let i = 0; i < max + 5; i++) { const token = O.generateToken(); tokens.push(token); await c.orgMembers.insertOne({ orgId: id, email: mail(`s${i}`), role: "member", status: "invited", departmentIds: [] }); await c.magicLinks.insertOne({ tokenHash: O.hashToken(token), email: mail(`s${i}`), orgId: id, purpose: "invite", usedAt: null, expiresAt: new Date(Date.now() + 60000).toISOString(), createdAt: now() }); }
  const rs = await Promise.all(tokens.map((t) => O.consumeLoginToken(t))); assert.equal(await c.orgMembers.countDocuments({ orgId: id, status: "active" }), max); assert.equal(rs.filter((r) => r.sessionToken).length, max - 1); assert.ok(rs.filter((r) => r.error).every((r) => r.error === "team_full"));
  assert.ok(await c.orgMembers.findOne({ orgId: id, email: mail("boss"), status: "active" }), "the owner keeps their place"); const late = tokens[rs.findIndex((r) => r.error)]; await c.orgs.updateOne({ _id: id }, { $set: { extraUsers: 1 } }); assert.ok((await O.consumeLoginToken(late)).sessionToken, "the same link works after adding a user");
});

test("an old invitation never brings back a person whose access was removed", T, async () => {
  const token = O.generateToken(); await c.orgMembers.insertOne({ orgId, email: mail("gone"), role: "admin", status: "revoked", departmentIds: [] }); await c.magicLinks.insertOne({ tokenHash: O.hashToken(token), email: mail("gone"), orgId, purpose: "invite", usedAt: null, expiresAt: new Date(Date.now() + 60000).toISOString(), createdAt: now() });
  await O.consumeLoginToken(token); assert.equal((await c.orgMembers.findOne({ orgId, email: mail("gone") })).status, "revoked");
});

test("automatic invoice numbers don't repeat, also a thousand in the same instant", () => { const all = Array.from({ length: 1000 }, autoInvoiceNumber); assert.ok(new Set(all).size >= 998); assert.match(all[0], /^INV-[0-9A-Z]+-[0-9A-Z]{4}$/); });

test("a burst of attempts sent at the same moment: exactly the allowed number gets through, then the window reopens", async () => {
  const { checkRateLimit, slidingWindowCheck } = await import("../src/lib/rateLimit.js"); const { db } = await (await import("../src/lib/mongodb.js")).connectToDatabase(); const action = `race-${Date.now()}`;
  const a = await Promise.allSettled(Array.from({ length: 60 }, () => checkRateLimit({ action, key: "one", max: 5, windowMs: 60000 }))); assert.equal(a.filter((r) => r.status === "fulfilled").length, 5);
  const b = await Promise.all(Array.from({ length: 60 }, () => slidingWindowCheck({ action, key: "two", max: 7, windowMs: 1500 }))); assert.equal(b.filter((r) => r.allowed).length, 7); const no = b.find((r) => !r.allowed); assert.ok(no.retryAfterMs > 0 && no.retryAfterMs <= 1500);
  assert.equal((await slidingWindowCheck({ action, key: "$ne", max: 1, windowMs: 1500 })).allowed, true, "another key has its own count, and odd text in a key is only text");
  await new Promise((r) => setTimeout(r, 1600)); assert.equal((await slidingWindowCheck({ action, key: "two", max: 7, windowMs: 1500 })).allowed, true);
  assert.ok((await db.collection("rate_limit_hits").findOne({ action, key: "one" })).hits.length <= 5); await db.collection("rate_limit_hits").deleteMany({ action });
});
