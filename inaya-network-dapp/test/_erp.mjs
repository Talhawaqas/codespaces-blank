// test/_erp.mjs -- shared company, people and records for the ERP completion tests (TEST database only).
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import { recordStockMovement } from "../src/lib/inventory.js";
import { ensureChartOfAccounts } from "../src/lib/ledger.js";
import { handle, TYPES, KIT } from "../src/lib/erp/index.js";

process.env.INTEGRATION_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
export const day = (n = 0) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
export const ok = (r, msg) => { assert.ok(!r?.error, `${msg || "call"} failed: ${r?.error}`); return r; };
export const no = (r, rx, msg) => { assert.ok(r?.error, `${msg || "call"} should have been refused, got ${JSON.stringify(r).slice(0, 200)}`); if (rx) assert.match(r.error, rx); return r; };

export async function company(name, extra = {}) {
  await ensureOrgIndexes(); const c = await getOrgCollections(); const orgId = new ObjectId(); const ORG = String(orgId); const now = new Date().toISOString(); const tag = ORG.slice(-6); const E = (n) => `${n}@${tag}.example`;
  await c.orgs.insertOne({ _id: orgId, name, plan: "enterprise", features: { FEATURE_MANAGE_ORDERS: true, FEATURE_COMMERCE: true }, createdAt: now, ...extra });
  const dep = (await c.departments.insertOne({ orgId, name: "Main", createdAt: now })).insertedId; const dep2 = (await c.departments.insertOne({ orgId, name: "Other", createdAt: now })).insertedId;
  const w1 = (await c.warehouses.insertOne({ orgId, departmentId: dep, name: "North", createdAt: now })).insertedId; const w2 = (await c.warehouses.insertOne({ orgId, departmentId: dep, name: "South", createdAt: now })).insertedId;
  const M = { owner: { role: "owner" }, admin: { role: "admin" }, fin: { role: "member", financeRole: "staff", financePreparer: true }, finmgr: { role: "member", financeRole: "manager" }, hr: { role: "member", hrRole: "manager" }, lead: { role: "member", managedDepartmentIds: [dep] }, staff: { role: "member" }, other: { role: "member" }, none: { role: "member" } };
  for (const [k, m] of Object.entries(M)) { m.email = E(k); m.orgId = orgId; m.departmentIds = k === "other" ? [dep2] : k === "none" ? [] : [dep]; m.status = "active"; m.createdAt = now; }
  await c.orgMembers.insertMany(Object.values(M).map((m) => ({ ...m })));
  const product = async (n, x = {}) => (await c.products.insertOne({ orgId, departmentId: dep, sku: `${n.replace(/\W/g, "").slice(0, 8).toUpperCase()}-${tag}`, name: n, unitPrice: 100, costPrice: 40, reorderThreshold: 5, status: "ACTIVE", deletedAt: null, createdAt: now, ...x })).insertedId;
  const contact = async (n, x = {}) => (await c.crmContacts.insertOne({ orgId, departmentId: dep, type: "CUSTOMER", name: n, email: `${n.replace(/\W/g, "").toLowerCase()}@${tag}.example`, deletedAt: null, createdAt: now, ...x })).insertedId;
  const supplier = async (n, x = {}) => (await c.suppliers.insertOne({ orgId, departmentId: dep, name: n, contactEmail: `${n.replace(/\W/g, "").toLowerCase()}@${tag}.example`, status: "ACTIVE", deletedAt: null, createdAt: now, ...x })).insertedId;
  const employee = async (n, x = {}) => (await c.employees.insertOne({ orgId, departmentId: dep, fullName: n, memberEmail: null, employmentStatus: "ACTIVE", joiningDate: now, deletedAt: null, createdAt: now, ...x })).insertedId;
  const stock = async (p, n, w = w1, cost = 40) => ok(await recordStockMovement({ orgId: ORG, productId: String(p), warehouseId: String(w), delta: n, type: "RECEIPT", actorEmail: "t", unitCost: cost }), "stock");
  let seq = 0; const invoice = async (contactId, net, x = {}) => { const tax = x.tax || 0; delete x.tax; return (await c.invoices.insertOne({ orgId, departmentId: dep, contactId, customerName: "C", invoiceNumber: `INV-${tag}-${++seq}`, issueDate: day(), dueDate: day(30), lineItems: [{ description: "Work", quantity: 1, unitPrice: net }], subtotal: net, taxTotal: tax, total: net + tax, currency: "USD", status: "SENT", deletedAt: null, createdAt: now, updatedAt: now, ...x })).insertedId; };
  const expense = async (vendor, amount, x = {}) => (await c.expenses.insertOne({ orgId, departmentId: dep, vendor, category: "Rent", amount, currency: "USD", expenseDate: day(), status: "APPROVED", deletedAt: null, createdAt: now, updatedAt: now, ...x })).insertedId;
  await ensureChartOfAccounts(ORG);
  const as = (who) => ({ orgId: ORG, membership: M[who], actorEmail: M[who].email });
  /** The same path as the web and open API: api("owner", "GET", "finance/records/budget", {query}, {body}) */
  const api = (who, method, path, query = {}, body = {}) => handle(as(who), method, path.split("/"), query, body);
  const add = async (type, values, who = "owner") => ok(await api(who, "POST", `${TYPES[type].area}/records/${type}`, {}, { values }), `new ${type}`).item;
  const act = (type, id, action, values = {}, who = "owner", opId = null) => api(who, "POST", `${TYPES[type].area}/records/${type}/${id}/${action}`, {}, { values, opId });
  const read = async (type, id, who = "owner") => ok(await api(who, "GET", `${TYPES[type].area}/records/${type}/${id}`)).item;
  const rep = (area, name, query = {}, who = "owner") => api(who, "GET", `${area}/report/${name}`, query); const run = (area, name, body = {}, who = "owner") => api(who, "POST", `${area}/do/${name}`, {}, body);
  return { c, orgId, ORG, M, E, dep, dep2, w1, w2, product, contact, supplier, employee, stock, invoice, expense, as, api, add, act, read, rep, run };
}
export async function wipe(...cos) {
  const { db } = await getOrgCollections(); const ids = cos.filter(Boolean).map((x) => x.orgId);
  for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) { try { await db.collection(name).deleteMany({ orgId: { $in: ids } }); } catch { /* not ours */ } } await db.collection("orgs").deleteMany({ _id: { $in: ids } });
  await (await mongoClientPromise).close();
}
export { TYPES, KIT };
