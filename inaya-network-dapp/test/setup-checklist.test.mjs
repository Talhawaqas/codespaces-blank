// test/setup-checklist.test.mjs -- Launch Readiness SOW 1.3: a synthetic company completes "Set up your company".
// Every tick comes from real data; only "not needed" marks and hide/show are stored. Synthetic data only.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const { getOrgCollections } = await import("../src/lib/orgs.js");
const { getSetupChecklist, updateSetupChecklist } = await import("../src/lib/setupChecklist.js");
const { updateOrgProfile } = await import("../src/lib/industry-config.js");
const { updateDocumentSettings } = await import("../src/lib/documentAutomation/settings.js");
const { commitImport } = await import("../src/lib/businessImport.js");
const clientPromise = (await import("../src/lib/mongodb.js")).default;

const RUN = randomBytes(3).toString("hex");
const owner = { role: "owner", email: `owner-${RUN}@example.com` };
const member = { role: "member", email: `staff-${RUN}@example.com` };
let orgId; let oid;
after(async () => {
  const c = await getOrgCollections();
  if (oid) for (const coll of ["orgs"]) await c[coll].deleteOne({ _id: oid });
  if (oid) for (const coll of ["departments", "products", "crmContacts", "journalEntries", "orgMembers", "documentAutomationSettings", "migrationRuns", "ledgerAccounts"]) await c[coll]?.deleteMany({ orgId: oid }).catch(() => {});
  await (await clientPromise).close().catch(() => {});
});
const status = (d) => Object.fromEntries(d.steps.map((s) => [s.key, s.done ? "done" : s.skipped ? "skipped" : "todo"]));

test("new company: everything to do; members cannot see it", async () => {
  const c = await getOrgCollections();
  oid = (await c.orgs.insertOne({ name: `Setup Co ${RUN}`, ownerEmail: owner.email, plan: null, createdAt: new Date().toISOString() })).insertedId; orgId = String(oid);
  await c.orgMembers.insertOne({ orgId: oid, email: owner.email, role: "owner", status: "active" });
  const d = await getSetupChecklist({ orgId, membership: owner });
  assert.equal(d.finished, 0); assert.equal(d.total, 8); assert.equal(d.complete, false);
  assert.equal((await getSetupChecklist({ orgId, membership: member })).status, 403);
});

test("bad time zone refused; good one ticks the step", async () => {
  assert.equal((await updateOrgProfile({ orgId, updates: { timeZone: "Mars/Olympus" }, actorEmail: owner.email, membership: owner })).status, 400);
  assert.ok(!(await updateOrgProfile({ orgId, updates: { timeZone: "America/New_York" }, actorEmail: owner.email, membership: owner })).error);
  assert.equal(status(await getSetupChecklist({ orgId, membership: owner })).timeZone, "done");
});

test("required steps cannot be skipped; optional ones can, and undo works", async () => {
  assert.equal((await updateSetupChecklist({ orgId, membership: owner, action: "skip", key: "plan" })).status, 400);
  assert.equal(status(await updateSetupChecklist({ orgId, membership: owner, action: "skip", key: "openingBalances" })).openingBalances, "skipped");
  assert.equal(status(await updateSetupChecklist({ orgId, membership: owner, action: "unskip", key: "openingBalances" })).openingBalances, "todo");
  assert.equal((await updateSetupChecklist({ orgId, membership: member, action: "skip", key: "team" })).status, 403);
});

test("doing the real work completes the checklist", async () => {
  const c = await getOrgCollections();
  const r = await updateDocumentSettings({ orgId, updates: { billingProfile: { legalName: `Setup Co ${RUN} LLC`, defaultTaxPercent: 8 }, defaults: { currency: "USD" } }, membership: owner, actorEmail: owner.email });
  assert.ok(!r.error && !r.errors, JSON.stringify(r));
  const dep = (await c.departments.insertOne({ orgId: oid, name: "Main", createdAt: new Date().toISOString() })).insertedId;
  const imp = (type, headers, rows) => commitImport({ orgId, membership: owner, actorEmail: owner.email, type, table: { headers, rows }, departmentId: String(dep), fileName: `${type}.csv` });
  assert.equal((await imp("product", ["SKU", "Name"], [["S-1", "Mug"]])).run.status, "COMPLETED");
  assert.equal((await imp("customer", ["Name", "Email"], [["Acme", `acme-${RUN}@example.com`]])).run.status, "COMPLETED");
  assert.equal((await imp("opening_balance", ["Account", "Debit", "Credit"], [["1000", "500", ""], ["3000", "", "500"]])).run.status, "COMPLETED");
  await c.orgMembers.insertOne({ orgId: oid, email: member.email, role: "member", status: "invited", invitedAt: new Date().toISOString() });
  await c.orgs.updateOne({ _id: oid }, { $set: { plan: "business" } });
  const d = await getSetupChecklist({ orgId, membership: owner });
  assert.deepEqual(status(d), { timeZone: "done", billing: "done", departments: "done", products: "done", customers: "done", openingBalances: "done", team: "done", plan: "done" });
  assert.equal(d.complete, true);
});

test("hide and show are saved", async () => {
  assert.equal((await updateSetupChecklist({ orgId, membership: owner, action: "hide" })).hidden, true);
  assert.equal((await getSetupChecklist({ orgId, membership: owner })).hidden, true);
  assert.equal((await updateSetupChecklist({ orgId, membership: owner, action: "show" })).hidden, false);
});
