// test/erx-alerts.test.mjs -- phone, email and in-app messages: the right people, once, without private details.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import { ccol } from "../src/lib/commerce/store.js";
import { K, mutateSettings, ensureErxIndexes } from "../src/lib/erx/store.js";
import * as E from "../src/lib/erx/engine.js";
import { alertCompany, pushShiftOffer, __setAlertMail } from "../src/lib/erx/alerts.js";
import { __setPushTransport, registerPushToken } from "../src/lib/ops/core.js";
import { setPrefs } from "../src/lib/notify/router.js";

const orgs = []; let c, x, notes; let mails = [], pushes = []; const DAY = 86400000; const at = (h, d = 0) => { const t = new Date(Date.now() + d * DAY); t.setUTCHours(h, 0, 0, 0); return t; };
before(async () => { await ensureOrgIndexes(); await ensureErxIndexes(); c = await getOrgCollections(); x = await ccol(); notes = c.db.collection("notifications"); __setAlertMail(async (m) => { mails.push(m); return { sent: true }; }); __setPushTransport(async (m) => { pushes.push(...m); return { data: m.map(() => ({ status: "ok" })) }; }); });
after(async () => { __setAlertMail(null); __setPushTransport(null); for (const n of ["org_members", "departments", "crm_contacts", "invoices", "calendar_records", "org_activity", "notifications", "notification_prefs", "tasks"]) await c.db.collection(n).deleteMany({ orgId: { $in: orgs } }).catch(() => {}); for (const k of ["invoices", "crmContacts"]) await c[k].deleteMany({ orgId: { $in: orgs } }); await c.orgs.deleteMany({ _id: { $in: orgs } }); await (await mongoClientPromise).close(); });

async function firm() {
  mails = []; pushes = []; const orgId = new ObjectId(); orgs.push(orgId); const ORG = String(orgId); const u = ORG.slice(-8); const old = new Date(Date.now() - 40 * DAY).toISOString(); await c.orgs.insertOne({ _id: orgId, name: "Harbor Foods", features: { FEATURE_ERX: true }, createdAt: old });
  const dep = (await c.departments.insertOne({ orgId, name: "Finance", createdAt: old })).insertedId; const member = async (name, f) => { const m = { orgId, email: `${name}-${u}@erx.example`, name, role: "member", status: "active", departmentIds: [dep], managedDepartmentIds: [], joinedAt: old, ...f }; await c.orgMembers.insertOne(m); return m; };
  const owner = await member("owner", { role: "owner" }), staff = await member("staff", {}); const contactId = (await c.crmContacts.insertOne({ orgId, departmentId: dep, type: "CUSTOMER", name: "Dana Reed", company: "Bayview Cafe", email: "pay@bayview.example", createdAt: old, deletedAt: null })).insertedId;
  const invoice = (n, days = 20) => c.invoices.insertOne({ orgId, departmentId: dep, contactId, invoiceNumber: n, total: 250, currency: "USD", status: "SENT", dueDate: new Date(Date.now() - days * DAY).toISOString().slice(0, 10), createdByEmail: owner.email, createdAt: old, deletedAt: null });
  await mutateSettings(ORG, owner.email, (s) => ({ ...s, workflows: { "finance.overdue": { mode: "APPROVE" } } }));
  for (const [m, t] of [[owner, "ExponentPushToken[ownerphone1234567]"], [staff, "ExponentPushToken[staffphone1234567]"]]) assert.ok((await registerPushToken({ orgId: ORG, membership: m, token: t, platform: "android" })).ok, "an ERX company may register phones without Manage Orders");
  return { orgId, ORG, owner, staff, invoice, scan: (now) => E.scanCompany({ orgId: ORG, now }), inApp: (email) => notes.find({ orgId, targetEmail: email }).toArray() };
}
const clean = (m) => assert.doesNotMatch(JSON.stringify(m), /Dana|Bayview|250|INV-/, "no customer, invoice or amount leaves the app");

test("one new action: the person who decides hears it once, on the phone and in the app, without details outside the app", { timeout: 90000 }, async () => {
  const s = await firm(); await s.invoice("INV-1"); await s.scan(at(10)); const p = await x.findOne({ orgId: s.orgId, kind: K.proposal }); assert.ok(p);
  assert.equal(pushes.length, 1); assert.equal(pushes[0].to, "ExponentPushToken[ownerphone1234567]"); assert.equal(pushes[0].data.actionId, String(p._id)); clean(pushes); const mine = await s.inApp(s.owner.email); assert.equal(mine.filter((n) => n.type === "erx.decision").length, 1); assert.match(mine[0].title, /INV-1/); assert.match(mine[0].actionUrl, new RegExp(String(p._id))); assert.equal((await s.inApp(s.staff.email)).length, 0, "not for someone who can't decide it");
  await s.scan(at(11)); await Promise.all([alertCompany({ orgId: s.ORG, now: at(12) }), alertCompany({ orgId: s.ORG, now: at(12) })]); assert.equal(pushes.length, 1, "once"); assert.equal(mails.length, 1, "only the daily email"); clean(mails); assert.match(mails[0].subject, /1 decision waiting for you today/);
  await s.scan(at(9, 1)); assert.equal(mails.length, 2, "the next day again, because it still waits"); assert.equal(pushes.length, 1);
});
test("several at once make one message; at night only urgent things and failures ring", { timeout: 90000 }, async () => {
  const s = await firm(); await s.invoice("INV-1"); await s.invoice("INV-2"); await s.invoice("INV-3"); await s.scan(at(23)); assert.equal(pushes.length, 0, "not at night"); assert.ok(!mails.some((m) => /Urgent/.test(m.subject))); await s.scan(at(8, 1)); assert.equal(pushes.length, 1); assert.match(pushes[0].title, /^3 decisions waiting for you$/); clean(pushes);
  const [p] = await x.find({ orgId: s.orgId, kind: K.proposal }).toArray(); await x.updateOne({ _id: p._id }, { $set: { xStatus: "FAILED", error: { message: "x" } } }); mails = []; await alertCompany({ orgId: s.ORG, now: at(23, 1) }); assert.equal(pushes.length, 2); assert.match(pushes[1].title, /needs a look/); assert.equal(mails.filter((m) => /needs a look/.test(m.subject)).length, 1, "a failure is also emailed straight away"); clean(mails);
  await alertCompany({ orgId: s.ORG, now: at(23, 1) }); assert.equal(pushes.length, 2);
});
test("each person's own choices, the stop switch and recommend-only are respected", { timeout: 90000 }, async () => {
  const s = await firm(); await setPrefs({ orgId: s.ORG, email: s.owner.email, changes: { "erx.decision": { push: false }, "erx.daily": { email: false } } }); await s.invoice("INV-1"); await s.scan(at(10)); assert.equal(pushes.length, 0); assert.equal(mails.length, 0); assert.equal((await s.inApp(s.owner.email)).length, 1);
  const q = await firm(); await mutateSettings(q.ORG, q.owner.email, (v) => ({ ...v, workflows: { "finance.overdue": { mode: "RECOMMEND" } } })); await q.invoice("INV-1"); await q.scan(at(10)); assert.equal(pushes.length + mails.length, 0, "nothing to decide");
  const z = await firm(); await z.invoice("INV-1"); await mutateSettings(z.ORG, z.owner.email, (v) => ({ ...v, stop: { on: true, by: z.owner.email } })); await z.scan(at(10)); assert.equal(pushes.length + mails.length, 0);
});
test("an open shift rings only for the people it is offered to", { timeout: 60000 }, async () => {
  const s = await firm(); const offer = { _id: new ObjectId(), branch: "High Street", date: "2026-12-28", to: [s.staff.email] }; await pushShiftOffer({ orgId: s.ORG, offer }); await pushShiftOffer({ orgId: s.ORG, offer }); assert.equal(pushes.length, 1); assert.equal(pushes[0].to, "ExponentPushToken[staffphone1234567]"); assert.match(pushes[0].body, /On Mon 28 Dec/); assert.equal((await s.inApp(s.staff.email)).length, 1);
});
