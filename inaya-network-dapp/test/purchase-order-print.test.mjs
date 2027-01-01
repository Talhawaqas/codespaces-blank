// test/purchase-order-print.test.mjs -- the purchase order print page: figures, access and escaping.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import { createSession } from "../src/lib/orgs.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import { GET } from "../src/app/api/orgs/procurement/orders/[orderId]/print/route.js";

const RUN = randomUUID().slice(0, 8);
const mail = (w) => `test-poprint-${RUN}-${w}@example.com`;
const orgIds = []; let c; let fx;

before(async () => {
  await ensureOrgIndexes(); c = await getOrgCollections(); const now = "2027-01-01T10:00:00.000Z";
  const mk = async (name) => { const r = await c.orgs.insertOne({ name, createdAt: now }); orgIds.push(r.insertedId); return r.insertedId; };
  const orgId = await mk("Print Test & Sons"); const other = await mk("Other Co");
  const dept = (await c.departments.insertOne({ orgId, name: "Purchasing", createdAt: now })).insertedId;
  const dept2 = (await c.departments.insertOne({ orgId, name: "Elsewhere", createdAt: now })).insertedId;
  const member = (o, e, d) => c.orgMembers.insertOne({ orgId: o, email: e, role: "member", departmentIds: d, status: "active", invitedAt: now, joinedAt: now });
  await member(orgId, mail("in"), [dept]); await member(orgId, mail("out"), [dept2]); await member(other, mail("other"), []);
  const supplierId = (await c.suppliers.insertOne({ orgId, departmentId: dept, name: "Acme <script>alert(1)</script>", contactEmail: "acme@example.com", phone: "+1 555 0100", notes: "INTERNAL-NOTE", createdAt: now, deletedAt: null })).insertedId;
  const poId = (await c.purchaseOrders.insertOne({ orgId, departmentId: dept, supplierId, items: [{ description: "Widgets <b>", sku: "W-1", quantity: 10, unitPrice: 125.5 }, { description: "Gadgets", quantity: 3, unitPrice: null }], currency: "USD", taxRate: 10, shippingCost: 20, expectedDeliveryDate: "2027-01-15", status: "PARTIALLY_RECEIVED", createdAt: now, updatedAt: now, deletedAt: null })).insertedId;
  fx = { orgId, other, poId };
});
after(async () => {
  for (const k of ["orgMembers", "departments", "suppliers", "purchaseOrders"]) await c[k].deleteMany({ orgId: { $in: orgIds } });
  await c.orgs.deleteMany({ _id: { $in: orgIds } }); await (await mongoClientPromise).close();
});
const open = async (who, orgId = fx.orgId, id = fx.poId) => {
  const headers = who ? { cookie: `inaya_org_session=${(await createSession(mail(who))).sessionToken}` } : {};
  return GET(new NextRequest(`http://localhost/api/orgs/procurement/orders/${id}/print?orgId=${orgId}`, { headers }), { params: Promise.resolve({ orderId: String(id) }) });
};

test("prints the order with the same totals as the order itself", async () => {
  const r = await open("in"); assert.equal(r.status, 200); const h = await r.text();
  assert.match(r.headers.get("content-type"), /text\/html/);
  for (const s of ["Print Test &amp; Sons", "acme@example.com", "+1 555 0100", "USD 1,255.00", "USD 125.50", "USD 20.00", "USD 1,400.50", "15 Jan 2027", "1 Jan 2027", "PARTIALLY RECEIVED", "window.print()"]) assert.ok(h.includes(s), s);
  assert.ok(!h.includes("<script>alert")); assert.ok(!h.includes("Widgets <b>")); assert.ok(!h.includes("INTERNAL-NOTE"));
  if (process.env.PO_PRINT_OUT) writeFileSync(process.env.PO_PRINT_OUT, h);
});
test("refuses signed-out people, other departments, other companies and unknown orders", async () => {
  assert.equal((await open(null)).status, 401); assert.equal((await open("out")).status, 403);
  assert.ok([401, 403].includes((await open("other")).status)); assert.equal((await open("other", fx.other)).status, 404);
  assert.equal((await open("in", fx.orgId, new ObjectId())).status, 404);
});
