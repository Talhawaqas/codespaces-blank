// test/inventory-product-delete.test.mjs -- Discontinue / Delete product (founder request 22 Dec 2026, from Simon's demo
// feedback). Real MongoDB, real route handlers, real sessions. Proves: a plain member cannot delete; nobody can delete a
// product that still has stock; the owner can delete at zero stock and it leaves the list; any member can discontinue.
//
// Run with: TEST_MONGODB_URI=... node --test test/inventory-product-delete.test.mjs

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { getOrgCollections, ensureOrgIndexes, createSession } from "../src/lib/orgs.js";
import { recordStockMovement } from "../src/lib/inventory.js";
import mongoClientPromise from "../src/lib/mongodb.js";

const route = await import("../src/app/api/orgs/inventory/products/[productId]/route.js");
const list = await import("../src/app/api/orgs/inventory/products/route.js");

const RUN = randomUUID().slice(0, 8);
let c, orgId, deptId, whId, productId, ownerCookie, memberCookie;
const emails = [];

const req = (path, { method = "GET", cookie, body } = {}) => new NextRequest(`http://localhost${path}`, {
  method, headers: { cookie: `inaya_org_session=${cookie}`, "content-type": "application/json", "x-forwarded-for": "203.0.113.7" },
  ...(body ? { body: JSON.stringify(body) } : {}),
});
const del = (cookie) => route.DELETE(req(`/api/orgs/inventory/products/${productId}?orgId=${orgId}`, { method: "DELETE", cookie }), { params: Promise.resolve({ productId: String(productId) }) });

before(async () => {
  await ensureOrgIndexes(); c = await getOrgCollections();
  const now = new Date().toISOString();
  orgId = (await c.orgs.insertOne({ name: `del-${RUN}`, createdAt: now })).insertedId;
  deptId = (await c.departments.insertOne({ orgId, name: "Ops", createdAt: now })).insertedId;
  for (const [k, role] of [["owner", "owner"], ["member", "member"]]) {
    const email = `del-${RUN}-${k}@example.com`; emails.push(email);
    await c.orgMembers.insertOne({ orgId, email, role, departmentIds: [deptId], status: "active", invitedAt: now, joinedAt: now });
  }
  ownerCookie = (await createSession(emails[0])).sessionToken;
  memberCookie = (await createSession(emails[1])).sessionToken;
  whId = (await c.warehouses.insertOne({ orgId, departmentId: deptId, name: "Main", createdAt: now })).insertedId;
  productId = (await c.products.insertOne({ orgId, departmentId: deptId, name: "Widget", sku: `SKU-${RUN}`, status: "ACTIVE", reorderThreshold: 0, createdAt: now, deletedAt: null })).insertedId;
  const r = await recordStockMovement({ orgId, productId, warehouseId: whId, delta: 5, type: "RECEIPT", actorEmail: emails[0] });
  assert.ok(!r.error, r.error);
});

after(async () => {
  for (const n of ["products", "warehouses", "departments", "orgMembers", "stockLevels", "stockMovements", "stockLots", "orgActivity", "auditChainEntries", "auditChainHeads"]) {
    if (c[n]) await c[n].deleteMany({ orgId });
  }
  await c.db.collection("sessions").deleteMany({ email: { $in: emails } }).catch(() => {});
  await c.orgs.deleteOne({ _id: orgId });
  (await mongoClientPromise).close();
});

test("a plain member cannot delete a product", async () => {
  const res = await del(memberCookie);
  assert.equal(res.status, 403);
});

test("the owner cannot delete while stock remains", async () => {
  const res = await del(ownerCookie);
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /still has 5 in stock/);
});

test("any member can discontinue and reactivate", async () => {
  const patch = (status) => route.PATCH(req(`/api/orgs/inventory/products/${productId}`, { method: "PATCH", cookie: memberCookie, body: { orgId: String(orgId), status } }), { params: Promise.resolve({ productId: String(productId) }) });
  assert.equal((await patch("DISCONTINUED")).status, 200);
  assert.equal((await c.products.findOne({ _id: productId })).status, "DISCONTINUED");
  assert.equal((await patch("ACTIVE")).status, 200);
});

test("at zero stock the owner deletes; the product leaves the list but its history stays", async () => {
  const r = await recordStockMovement({ orgId, productId, warehouseId: whId, delta: -5, type: "ISSUE", actorEmail: emails[0] });
  assert.ok(!r.error, r.error);
  const res = await del(ownerCookie);
  assert.equal(res.status, 200);
  const doc = await c.products.findOne({ _id: productId });
  assert.ok(doc.deletedAt); assert.equal(doc.deletedByEmail, emails[0]);
  assert.ok((await c.stockMovements.countDocuments({ orgId, productId })) >= 2, "movements kept");
  const lres = await list.GET(req(`/api/orgs/inventory/products?orgId=${orgId}&departmentId=${deptId}`, { cookie: ownerCookie }));
  const body = await lres.json();
  assert.ok(!(body.products || []).some((p) => p.id === String(productId)), "deleted product not listed");
  assert.equal((await del(ownerCookie)).status, 404, "second delete is not found");
});
