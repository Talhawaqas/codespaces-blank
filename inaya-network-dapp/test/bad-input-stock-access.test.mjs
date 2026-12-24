// test/bad-input-stock-access.test.mjs -- security test, 24 Dec 2026: requests the server can't read get a clear 400 on every
// company route, real errors stay 500, and a person who was given nothing yet can't read or order the company's stock.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { badInputMessage, badInput } from "../src/lib/badInput.js";
import * as A from "../src/lib/stock-control/access.js";
import * as O from "../src/lib/orgs.js";
import clientPromise from "../src/lib/mongodb.js";
import { GET, POST } from "../src/app/api/orgs/stock/[[...path]]/route.js";

const RUN = randomBytes(4).toString("hex"); const c = await O.getOrgCollections(); const now = new Date().toISOString(); const orgId = (await c.orgs.insertOne({ name: `Stock ${RUN}`, createdAt: now })).insertedId;
const dept = (await c.departments.insertOne({ orgId, name: "Shop", createdAt: now })).insertedId, other = (await c.departments.insertOne({ orgId, name: "Cafe", createdAt: now })).insertedId;
const people = { owner: { role: "owner" }, nobody: {}, clerk: { departmentIds: [dept] }, lead: { departmentIds: [dept], managedDepartmentIds: [dept] }, cafe: { departmentIds: [other] }, books: { financeRole: "staff" } }; const mail = (n) => `${n}-${RUN}@stock.example`;
for (const [n, f] of Object.entries(people)) await c.orgMembers.insertOne({ orgId, email: mail(n), role: "member", status: "active", departmentIds: [], joinedAt: now, ...f });
const wh = (await c.warehouses.insertOne({ orgId, departmentId: dept, name: "Main", createdAt: now })).insertedId; const product = (await c.products.insertOne({ orgId, departmentId: dept, sku: `S-${RUN}`, name: "Tea", costPrice: 5, unitPrice: 9, status: "active", deletedAt: null, createdAt: now })).insertedId; await c.stockLevels.insertOne({ orgId, productId: product, warehouseId: wh, quantity: 4, updatedAt: now });
after(async () => { for (const k of ["orgMembers", "departments", "warehouses", "products", "stockLevels", "purchaseRequests", "orgActivity"]) await c[k].deleteMany({ orgId }); await c.orgs.deleteOne({ _id: orgId }); await c.sessions.deleteMany({ email: new RegExp(RUN) }); await (await clientPromise).close().catch(() => {}); });
async function call(fn, who, p, body) { const { sessionToken } = await O.createSession(mail(who)); const req = new Request(`http://x/api/orgs/stock/${p}${p.includes("?") ? "&" : "?"}orgId=${orgId}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${sessionToken}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify({ orgId: String(orgId), ...body }) } : {}) }); req.cookies = { get: () => undefined }; const r = await fn(req, { params: Promise.resolve({ path: p.split("?")[0].split("/") }) }); return { status: r.status, d: await r.json() }; }

const grab = (fn) => { try { fn(); } catch (e) { return e; } return null; };
test("unreadable input is told apart from a real fault", async () => {
  for (const e of [grab(() => new ObjectId("abc")), grab(() => new ObjectId({ $ne: null })), grab(() => JSON.parse("{oops")), grab(() => { const { orgId } = null; return orgId; }), grab(() => new Date("x").toISOString()), grab(() => decodeURIComponent("%"))]) { const m = badInputMessage(e); assert.ok(m, `${e?.name}: ${e?.message}`); assert.doesNotMatch(m, /BSON|ObjectId|JSON|null|undefined/); }
  for (const e of [new Error("x"), grab(() => null.name), grab(() => undefined.toString()), new TypeError("fn is not a function"), Object.assign(new Error("E11000 duplicate key"), { name: "MongoServerError" }), null, undefined]) assert.equal(badInputMessage(e), null);
  const r = badInput(grab(() => new ObjectId("abc"))); assert.equal(r.status, 400); assert.equal((await r.json()).code, "BAD_INPUT");
});
test("every company route that answers 500 checks for unreadable input first", () => {
  const missing = []; const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (f.name === "route.js") { const s = fs.readFileSync(p, "utf8"); if (/catch \(\w+\) \{[^}]*\b500\b/.test(s) && !s.includes("badInput(")) missing.push(p); } } };
  walk(new URL("../src/app/api/orgs", import.meta.url).pathname); assert.deepEqual(missing, []);
});

test("stock: nothing for a person without a department or role; its worth only for managers and finance", async () => {
  for (const p of ["availability", "replenishment", "valuation", "transfers", "counts", "supplier-items", "supplier-returns"]) assert.equal((await call(GET, "nobody", p)).status, 403, p);
  assert.equal((await call(GET, "clerk", "availability")).status, 200); assert.equal((await call(GET, "clerk", "valuation")).status, 403);
  for (const who of ["owner", "lead", "books"]) { const r = await call(GET, who, "valuation"); assert.equal(r.status, 200, who); assert.equal(r.d.total, 20); }
  assert.equal((await call(GET, "owner", "availability?warehouseId=abc")).status, 400);
});
test("a reorder can only be asked for by the product's own department", async () => {
  const body = { productId: String(product), warehouseId: String(wh), quantity: 3, reason: "low stock" };
  for (const who of ["nobody", "cafe", "books"]) for (const p of ["replenishment/request", "replenishment/override"]) assert.equal((await call(POST, who, p, body)).status, 403, `${who} ${p}`);
  assert.equal(await c.purchaseRequests.countDocuments({ orgId }), 0); assert.equal((await call(POST, "clerk", "replenishment/request", { ...body, productId: "abc" })).status, 404);
  assert.equal((await call(POST, "clerk", "replenishment/request", body)).status, 200); assert.equal(await c.purchaseRequests.countDocuments({ orgId }), 1);
});
test("someone assigned to one branch sees only that branch's rows", () => { const rows = [{ warehouseId: "a".repeat(24) }, { warehouseId: "b".repeat(24) }]; assert.equal(A.branchRows({ role: "member", locationIds: ["a".repeat(24)] }, rows).length, 1); assert.equal(A.branchRows({ role: "owner" }, rows).length, 2); });
