// test/free-access-end.test.mjs
//
// Founder decision (13 Dec 2026), "Restrict from 1 Jan": from 00:00 on 1 January 2027 (Pakistan time) a company that
// has not paid for a package is restricted like a suspended license. Billing, the license status, the data export and
// the session stay open; everything else answers 403. Before that moment nothing changes. Test database only.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "../src/lib/mongodb.js";

// The test runner keeps the restriction off for other tests (test/_next-loader.mjs); this file tests it, so it is on here.
process.env.FREE_ACCESS_RESTRICTION = "on";
const G = await import("../src/lib/licensing/gate.js");
const RUN = randomUUID().slice(0, 8);
const orgIds = [];
async function db() { return (await connectToDatabase()).db; }
async function mkOrg(extra = {}, email = null) {
  const d = await db(); const _id = new ObjectId(); orgIds.push(_id);
  await d.collection("orgs").insertOne({ _id, name: `FreeEnd ${RUN} ${orgIds.length}`, ownerEmail: email || `owner${orgIds.length}-${RUN}@fixture-shop.co`, requiresPlanSelection: true, createdAt: new Date("2026-06-01").toISOString(), ...extra });
  return String(_id);
}
const req = (path, method = "GET") => ({ url: `https://www.inayanetwork.com${path}`, method });
const BEFORE = new Date("2026-12-28T18:59:00Z"); // 23:59 on 28 Dec, PKT
const AFTER = new Date("2026-12-28T19:00:00Z"); // 00:00 on 29 Dec 2026, PKT (brought forward 28 Dec)

after(async () => {
  const d = await db();
  await d.collection("orgs").deleteMany({ _id: { $in: orgIds } });
  for (const c of ["billing_requests", "org_subscriptions"]) await d.collection(c).deleteMany({ orgId: { $in: orgIds } });
});

test("the moment is 00:00 on 29 December 2026 in Pakistan", () => {
  assert.equal(G.FREE_ACCESS_RESTRICT_FROM.toISOString(), "2026-12-28T19:00:00.000Z");
});

test("unpaid company: normal until 28 Dec ends, then only Billing, status, export and session are open", async () => {
  const orgId = await mkOrg();
  assert.equal(await G.licenseGate(req(`/api/orgs/inventory?orgId=${orgId}`), orgId, { isManager: true, now: BEFORE }), null);
  assert.equal(await G.companyMayOperate(orgId, BEFORE), true);
  G.invalidateLicenseCache(orgId);

  const denied = await G.licenseGate(req(`/api/orgs/inventory?orgId=${orgId}`), orgId, { isManager: true, now: AFTER });
  assert.equal(denied.status, 403); assert.equal(denied.code, "LICENSE_RESTRICTED"); assert.equal(denied.licenseState, "free_access_ended");
  assert.match(denied.error, /Billing/);
  const member = await G.licenseGate(req("/api/orgs/inventory"), orgId, { isManager: false, now: AFTER });
  assert.match(member.error, /owner or admin/);
  for (const [p, m] of [["/api/orgs/billing", "POST"], ["/api/orgs/license/status", "GET"], ["/api/orgs/export-zip", "GET"], ["/api/orgs/session", "GET"]]) {
    assert.equal(await G.licenseGate(req(p, m), orgId, { isManager: true, now: AFTER }), null, `${m} ${p} stays open`);
  }
  assert.equal(await G.companyMayOperate(orgId, AFTER), false, "jobs, share links and keys stop too");
  assert.equal((await G.companyAccess(orgId, AFTER)).state, "free_access_ended");
});

test("not restricted after 1 Jan: paid, exempt, internal, waiting for activation", async () => {
  const d = await db();
  const paid = await mkOrg({ plan: "business" });
  await d.collection("org_subscriptions").insertOne({ orgId: new ObjectId(paid), licenseId: `lic-${RUN}`, licenseStatus: "active", paymentDueAt: new Date("2027-02-01").toISOString(), lastPaymentAt: new Date("2026-12-20").toISOString() });
  const exempt = await mkOrg({ transitionExempt: { at: new Date().toISOString(), by: "admin", reason: "partner" } });
  const internal = await mkOrg({}, `team-${RUN}@inayanetwork.com`);
  const waiting = await mkOrg();
  await d.collection("billing_requests").insertOne({ orgId: new ObjectId(waiting), status: "pending", planId: "starter", currency: "PKR", requestedAt: new Date().toISOString() });
  for (const [name, id] of [["paid", paid], ["exempt", exempt], ["internal", internal], ["waiting for activation", waiting]]) {
    assert.equal(await G.licenseGate(req("/api/orgs/inventory"), id, { isManager: true, now: AFTER }), null, name);
  }
});

test("paying ends the restriction (cache cleared on activation)", async () => {
  const d = await db();
  const orgId = await mkOrg();
  assert.ok(await G.licenseGate(req("/api/orgs/inventory"), orgId, { now: AFTER }));
  await d.collection("orgs").updateOne({ _id: new ObjectId(orgId) }, { $set: { plan: "starter" } });
  await d.collection("org_subscriptions").insertOne({ orgId: new ObjectId(orgId), licenseId: `lic2-${RUN}`, licenseStatus: "active", paymentDueAt: new Date("2027-02-01").toISOString(), lastPaymentAt: new Date("2027-01-02").toISOString() });
  G.invalidateLicenseCache(orgId);
  assert.equal(await G.licenseGate(req("/api/orgs/inventory"), orgId, { now: AFTER }), null);
});

test("switch: FREE_ACCESS_RESTRICTION=off turns it off", async () => {
  const orgId = await mkOrg();
  process.env.FREE_ACCESS_RESTRICTION = "off";
  try { assert.equal(await G.licenseGate(req("/api/orgs/inventory"), orgId, { now: AFTER }), null); }
  finally { process.env.FREE_ACCESS_RESTRICTION = "on"; }
});

test("Admin label for a company without a package follows the lock", async () => {
  const { noPackageLabel: label } = await import("../src/lib/freePlanTransition.js");
  const now = new Date("2026-12-31T00:00:00Z"); const org = { ownerEmail: "a@customer.com", plan: null };
  assert.equal(label({ org: { ...org, requiresPlanSelection: true } }, now), "Signed up, not paid (locked)");
  assert.equal(label({ org }, now), "Old company, not paid (locked)");
  assert.equal(label({ org: { ...org, demoPresenter: "x@y.com" } }, now), "Demo company");
  assert.equal(label({ org: { ...org, ownerEmail: "demo-owner@inaya-demo.test" } }, now), "Demo company");
  assert.equal(label({ org: { ...org, transitionExempt: { at: "2026-12-13" } } }, now), "Own or exempt company");
  assert.equal(label({ org: { ...org, ownerEmail: "contact@inayanetwork.com" } }, now), "Own or exempt company");
  assert.equal(label({ org: { ...org, transitionExempt: { at: "2026-12-13", until: "2026-12-20" } } }, now), "Old company, not paid (locked)");
  // Waiting for Inaya to activate, or a card trial: not locked, so the label must not say so.
  assert.equal(label({ org, pendingRequests: 1 }, now), "No Plan Selected");
  assert.equal(label({ org, sub: { status: "trialing" } }, now), "No Plan Selected");
});

test("nothing for Business OS promises a free trial or free access any more", async () => {
  const { readFileSync } = await import("node:fs"); const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
  for (const p of ["lib/email.js", "app/business/demo/page.js", "app/business/BusinessClient.js", "lib/whyInaya/script.js", "lib/salesPortal/assistant.js", "lib/salesPortal/affiliateAssistant.js", "lib/salesPortal/successAssistant.js"]) assert.doesNotMatch(read(p).replace(/^\s*(\/\/|\*|\/\*).*$/gm, ""), /14-day|with a free trial|the free trial|continue for free on|free to start/i, p);
});
