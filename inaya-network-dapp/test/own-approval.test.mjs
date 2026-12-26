// Nobody but the owner approves their own spending; the owner may, and it is marked; the strict rule stops the owner too.
import test from "node:test"; import assert from "node:assert/strict"; import { randomUUID } from "node:crypto";
import { getOrgCollections } from "../src/lib/orgs.js"; import mongoClientPromise from "../src/lib/mongodb.js";
import { transitionExpense } from "../src/lib/expense-workflow.js"; import { transitionPurchaseRequest } from "../src/lib/purchase-request-workflow.js"; import { transitionPurchaseOrder } from "../src/lib/purchase-order-workflow.js";
import { configureSodRule, listSodRules } from "../src/lib/segregation-of-duties.js"; import { ObjectId } from "mongodb";
const c = await getOrgCollections(); const org = new ObjectId(), dep = new ObjectId(); const u = randomUUID().slice(0, 6); const now = new Date().toISOString();
const who = (role) => ({ orgId: org, email: `${role}-${u}@t.test`, role, status: "active", departmentIds: [dep] }); const owner = who("owner"), admin = who("admin");
await c.orgMembers.insertMany([owner, admin]);
const base = (by) => ({ orgId: org, departmentId: dep, status: "PENDING_APPROVAL", createdByEmail: by.email, createdAt: now, updatedAt: now, deletedAt: null });
const make = { expense: async (by) => (await c.expenses.insertOne({ ...base(by), vendor: "V", category: "C", amount: 10, currency: "USD" })).insertedId, request: async (by) => (await c.purchaseRequests.insertOne({ ...base(by), title: "T" })).insertedId, order: async (by) => (await c.purchaseOrders.insertOne({ ...base(by), supplierId: new ObjectId(), items: [{ description: "x", quantity: 1, unitPrice: 5 }], currency: "USD" })).insertedId };
const approve = { expense: (id, m, as = m) => transitionExpense({ orgId: String(org), expenseId: String(id), action: "approve", membership: as, actorEmail: m.email }), request: (id, m, as = m) => transitionPurchaseRequest({ orgId: String(org), requestId: String(id), action: "approve", membership: as, actorEmail: m.email }), order: (id, m, as = m) => transitionPurchaseOrder({ orgId: String(org), poId: String(id), action: "approve", membership: as, actorEmail: m.email }) };
const doc = (r) => r.expense || r.request || r.po;
test.after(async () => { for (const k of ["orgMembers", "expenses", "purchaseRequests", "purchaseOrders", "sodRules"]) await c[k].deleteMany({ orgId: org }); await (await mongoClientPromise).close(); });
for (const kind of ["expense", "request", "order"]) test(`${kind}: an admin can't approve their own, not even through an owner's rights; the owner can, marked; others are not marked`, async () => {
  const mine = await make[kind](admin); let r = await approve[kind](mine, admin); assert.equal(r.status, 403); assert.equal(r.code, "OWN_REQUEST");
  r = await approve[kind](mine, admin, { role: "owner" }); assert.equal(r.code, "OWN_REQUEST"); // an approved AI proposal
  r = await approve[kind](mine, { ...admin, email: admin.email.toUpperCase() }); assert.equal(r.code, "OWN_REQUEST");
  r = await approve[kind](mine, owner); assert.ok(!r.error, r.error); assert.equal(doc(r).status, "APPROVED"); assert.ok(!doc(r).selfApproved);
  r = await approve[kind](await make[kind](owner), owner); assert.ok(!r.error, r.error); assert.equal(doc(r).selfApproved, true);
  r = await approve[kind](await make[kind](owner), admin); assert.ok(!r.error, r.error); assert.ok(!doc(r).selfApproved);
});
test("the strict rule is off at first, only the owner switches it, and then the owner needs a second person", async () => {
  assert.equal((await listSodRules(String(org))).find((r) => r.ruleType === "owner_needs_second_person").enabled, false);
  const set = (m, enabled) => configureSodRule({ orgId: String(org), ruleType: "owner_needs_second_person", enabled, actorEmail: m.email, membership: m });
  assert.equal((await set(admin, true)).status, 403); assert.ok(!(await set(owner, true)).error);
  for (const kind of ["expense", "request", "order"]) { const id = await make[kind](owner); assert.equal((await approve[kind](id, owner)).code, "OWN_REQUEST"); assert.ok(!(await approve[kind](id, admin)).error); }
  await set(owner, false); assert.ok(!(await approve.expense(await make.expense(owner), owner)).error);
});
