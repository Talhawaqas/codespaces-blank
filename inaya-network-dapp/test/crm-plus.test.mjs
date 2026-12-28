// test/crm-plus.test.mjs -- CRM gap closure (29 Dec 2026): duplicates + merge, website lead forms, learned lead score,
// complaints, social, two-way email, upsell/repeat suggestions, enrichment (website and the customer's own tool),
// one timeline, smart send timing. src/lib/crm/crmPlus.js
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import { getSupportCollections } from "../src/lib/support/db.js";
import * as P from "../src/lib/crm/crmPlus.js";
import mongoClientPromise from "../src/lib/mongodb.js";

const RUN = randomUUID().slice(0, 8);
let c, s;
const orgIds = [];
before(async () => { await ensureOrgIndexes(); c = await getOrgCollections(); s = await getSupportCollections(); });
after(async () => {
  const f = { orgId: { $in: orgIds } };
  await Promise.all([c.crmContacts, c.crmDeals, c.crmActivities, c.salesOrders, c.departments, s.supportTickets].map((x) => x.deleteMany(f)));
  await c.orgs.deleteMany({ _id: { $in: orgIds } });
  await (await mongoClientPromise).close();
});

async function org() {
  const o = await c.orgs.insertOne({ name: `crmplus-${RUN}`, createdAt: new Date().toISOString() });
  orgIds.push(o.insertedId);
  const d = await c.departments.insertOne({ orgId: o.insertedId, name: "Sales", createdAt: new Date().toISOString() });
  return { orgId: String(o.insertedId), org: o.insertedId, dep: d.insertedId };
}
async function contact(o, extra) {
  const doc = { orgId: o.org, departmentId: o.dep, type: "LEAD", name: "Ali Khan", email: "ali@khantraders.pk", phone: "+92 300 1234567", company: "Khan Traders", deletedAt: null, createdAt: new Date().toISOString(), ...extra };
  const r = await c.crmContacts.insertOne(doc);
  return { ...doc, _id: r.insertedId };
}

test("duplicates: email, phone in another format, name+company; and merge moves everything", async () => {
  const o = await org();
  const a = await contact(o);
  const byPhone = await P.findDuplicates({ orgId: o.orgId, contact: { name: "Someone", phone: "0300-1234567" } });
  assert.deepEqual(byPhone.map((m) => m.reasons), [["same phone"]]);
  assert.equal((await P.findDuplicates({ orgId: o.orgId, contact: { name: "ALI KHAN", company: "khan traders ltd" } })).length, 1);
  assert.equal((await P.findDuplicates({ orgId: o.orgId, contact: { name: "Ali Khan", company: "Other Co" } })).length, 0, "same name alone is not a duplicate");
  const b = await contact(o, { email: "ALI@khantraders.pk", phone: null, company: null, website: "https://khantraders.pk" });
  await c.crmActivities.insertOne({ orgId: o.org, contactId: b._id, type: "NOTE", body: "x", at: new Date().toISOString() });
  await c.crmDeals.insertOne({ orgId: o.org, contactId: b._id, status: "NEW", deletedAt: null });
  const m = await P.mergeContacts({ orgId: o.orgId, keepId: a._id, mergeId: b._id, actorEmail: "t@x" });
  assert.equal(m.moved.activities, 1); assert.equal(m.moved.deals, 1);
  assert.deepEqual(m.filled, ["website"]);
  const gone = await c.crmContacts.findOne({ _id: b._id });
  assert.ok(gone.deletedAt && String(gone.mergedInto) === String(a._id));
});

test("website lead form: creates a lead with its source, attaches a repeat visitor, ignores bots", async () => {
  const o = await org();
  const f = await P.saveLeadForm({ orgId: o.orgId, form: { name: "Contact us", departmentId: String(o.dep) } });
  assert.ok(f.form.key);
  assert.equal((await P.saveLeadForm({ orgId: o.orgId, form: { name: "x", departmentId: String(o.dep), fields: ["message"] } })).status, 400);
  const r1 = await P.submitLeadForm({ formKey: f.form.key, raw: { name: "Sara", email: "sara@acme.com", message: "Price?", utm_source: "google" } });
  assert.equal(r1.created, true);
  const lead = await c.crmContacts.findOne({ _id: new ObjectId(r1.contactId) });
  assert.equal(lead.type, "LEAD"); assert.equal(lead.source.kind, "WEB_FORM"); assert.equal(lead.source.utm_source, "google");
  const r2 = await P.submitLeadForm({ formKey: f.form.key, raw: { name: "Sara A.", email: "SARA@acme.com" } });
  assert.equal(r2.created, false); assert.equal(r2.contactId, r1.contactId);
  assert.equal(await c.crmActivities.countDocuments({ contactId: lead._id, type: "FORM" }), 2);
  const bot = await P.submitLeadForm({ formKey: f.form.key, raw: { name: "Bot", email: "b@b.com", website: "spam" } });
  assert.equal(bot.ignored, true);
  assert.equal((await P.submitLeadForm({ formKey: f.form.key, raw: { name: "No contact" } })).status, 400);
  assert.equal((await P.submitLeadForm({ formKey: "a".repeat(24), raw: { name: "x", email: "x@y.z" } })).status, 404);
});

test("lead scoring learns from won and lost deals, and says why", async () => {
  assert.equal(P.trainLeadModel([{ won: true, features: ["a"] }]).ready, false);
  const samples = [];
  for (let i = 0; i < 15; i++) samples.push({ won: true, features: ["business email", "has phone"] });
  for (let i = 0; i < 15; i++) samples.push({ won: false, features: ["personal email", "no phone"] });
  const m = P.trainLeadModel(samples);
  const good = P.scoreWithModel(m, ["business email", "has phone"]); const bad = P.scoreWithModel(m, ["personal email", "no phone"]);
  assert.ok(good.score > 80 && bad.score < 20, `${good.score} / ${bad.score}`);
  assert.ok(good.reasons.some((r) => r.label === "business email" && r.effect === "raises"));
  const o = await org();
  const x = await contact(o);
  const r = await P.learnedScore({ orgId: o.orgId, contact: x });
  assert.equal(r.learned, false); assert.match(r.why, /20 closed deals/);
});

test("complaints: marked, priority raised, report, overdue escalated once, closed with root cause", async () => {
  const o = await org();
  const t = await s.supportTickets.insertOne({ orgId: o.org, seq: 1, number: `T-${RUN}`, subject: "Late delivery", status: "OPEN", priority: "NORMAL", category: "Delivery", tags: [], requester: { email: "c@x.com" }, createdAt: new Date().toISOString() });
  const m = await P.markComplaint({ orgId: o.orgId, ticketId: t.insertedId, severity: "HIGH", actorEmail: "agent@x" });
  assert.equal(m.priority, "URGENT");
  assert.equal((await P.markComplaint({ orgId: o.orgId, ticketId: t.insertedId, severity: "HUGE" })).status, 400);
  await s.supportTickets.updateOne({ _id: t.insertedId }, { $set: { "complaint.dueAt": new Date(Date.now() - 1000).toISOString() } });
  const notes = [];
  const e1 = await P.escalateOverdueComplaints({ notify: async (n) => notes.push(n) });
  const e2 = await P.escalateOverdueComplaints({ notify: async (n) => notes.push(n) });
  assert.ok(e1.escalated >= 1); assert.equal(e2.escalated, 0); assert.ok(notes.some((n) => n.title.includes(`T-${RUN}`)));
  const list = await P.listComplaints({ orgId: o.orgId });
  assert.equal(list.summary.open, 1); assert.equal(list.summary.overdue, 1); assert.equal(list.complaints[0].overdue, true);
  assert.equal((await P.closeComplaint({ orgId: o.orgId, ticketId: t.insertedId, rootCause: "", resolution: "x" })).status, 400);
  await P.closeComplaint({ orgId: o.orgId, ticketId: t.insertedId, rootCause: "Courier delay", resolution: "Refunded delivery fee", actorEmail: "agent@x" });
  assert.equal((await P.listComplaints({ orgId: o.orgId })).summary.closed, 1);
});

test("social: signed deliveries only; a message lands on the person, sentiment flagged", async () => {
  const sec = "s3cret";
  const body = JSON.stringify({ platform: "instagram", handle: "@AliK", text: "Worst service, I want a refund" });
  const ts = Math.floor(Date.now() / 1000);
  assert.equal(P.verifySocialDelivery({ secret: sec, timestamp: ts, signature: P.socialSignature(sec, ts, body), rawBody: body }), true);
  assert.equal(P.verifySocialDelivery({ secret: sec, timestamp: ts, signature: P.socialSignature("wrong", ts, body), rawBody: body }), false);
  assert.equal(P.verifySocialDelivery({ secret: sec, timestamp: ts - 600, signature: P.socialSignature(sec, ts - 600, body), rawBody: body }), false, "old delivery refused");
  const o = await org();
  const r1 = await P.receiveSocial({ orgId: o.orgId, event: JSON.parse(body) });
  assert.equal(r1.sentiment, "NEGATIVE"); assert.equal(r1.created, true);
  const r2 = await P.receiveSocial({ orgId: o.orgId, event: { platform: "instagram", handle: "alik", text: "thanks, great now" } });
  assert.equal(r2.contactId, r1.contactId, "same handle, same person"); assert.equal(r2.sentiment, "POSITIVE");
});

test("email: replies from a contact are logged once; opens need the signed token", async () => {
  const o = await org();
  const x = await contact(o);
  assert.equal((await P.logInboundEmail({ orgId: o.orgId, from: "stranger@x.com", subject: "hi" })).skipped, "not a CRM contact");
  assert.equal((await P.logInboundEmail({ orgId: o.orgId, from: "Ali@KhanTraders.pk", subject: "Re: quote", text: "ok", messageId: "<m1>" })).logged, true);
  assert.equal((await P.logInboundEmail({ orgId: o.orgId, from: "ali@khantraders.pk", subject: "Re: quote", messageId: "<m1>" })).skipped, "already logged");
  process.env.CRM_TRACKING_SECRET = "test-secret";
  const a = await c.crmActivities.insertOne({ orgId: o.org, contactId: x._id, type: "EMAIL", subject: "Quote", at: new Date().toISOString(), opens: 0, openedAt: null });
  const id = String(a.insertedId);
  assert.equal((await P.recordOpen({ activityId: id, token: "0".repeat(24) })).ok, false);
  assert.match(P.openPixelUrl("https://www.inayanetwork.com", id), /\/api\/public\/crm\/open\/[a-f0-9]{24}\.[a-f0-9]{24}\.gif$/);
  await P.recordOpen({ activityId: id, token: P.openToken("test-secret", id) });
  const after = await c.crmActivities.findOne({ _id: a.insertedId });
  assert.equal(after.opens, 1); assert.ok(after.openedAt);
});

test("upsell and repeat-purchase suggestions", () => {
  const D = 86400000; const now = Date.UTC(2026, 11, 29);
  const mine = [{ createdAt: new Date(now - 60 * D).toISOString(), lines: [{ productId: "rice" }] }, { createdAt: new Date(now - 30 * D).toISOString(), lines: [{ productId: "rice" }] }];
  const all = [{ lines: [{ productId: "rice" }, { productId: "oil" }] }, { lines: [{ productId: "rice" }, { productId: "oil" }] }, { lines: [{ productId: "rice" }, { productId: "salt" }] }];
  const r = P.buildSuggestions({ contactOrders: mine, allOrders: all, now, productNames: { oil: "Cooking oil" } });
  assert.deepEqual(r.upsell.map((u) => u.productId), ["oil"], "salt bought together only once: not suggested");
  assert.equal(r.repeat[0].productId, "rice"); assert.equal(r.repeat[0].everyDays, 30);
});

test("enrichment: company website (free) and the customer's own lead tool", async () => {
  assert.equal(P.companyDomain({ email: "x@gmail.com" }), null);
  assert.equal(P.companyDomain({ email: "x@khantraders.pk" }), "khantraders.pk");
  const page = P.parseCompanyPage('<title>Khan Traders | Wholesale rice</title><meta name="description" content="Rice &amp; grains since 1990"><a href="https://www.linkedin.com/company/khan-traders">in</a>');
  assert.equal(page.description, "Rice & grains since 1990"); assert.ok(page.socials.linkedin);
  const o = await org();
  const x = await contact(o, { company: null, email: "ali@khantraders.pk" });
  const r = await P.enrichContact({ orgId: o.orgId, contactId: x._id, fetchText: async () => "<title>Khan Traders | Wholesale</title>" });
  assert.deepEqual(r.filled.sort(), ["company", "website"]);
  assert.equal((await c.crmContacts.findOne({ _id: x._id })).company, "Khan Traders");

  assert.equal(P.validateEnrichConnector({ url: "http://x.com", map: { title: "a" } }).error, "The address must start with https://.");
  assert.equal(P.pickPath({ data: { people: [{ title: "CEO" }] } }, "data.people[0].title"), "CEO");
  const v = P.validateEnrichConnector({ name: "My tool", url: "https://api.example.com/enrich", map: { title: "person.title", phone: "person.phone", bogus: "x" } });
  assert.deepEqual(Object.keys(v.connector.map), ["title", "phone"]);
  await c.orgs.updateOne({ _id: o.org }, { $set: { "crmSettings.enrichConnector": v.connector } });
  const y = await contact(o, { phone: null, email: "sara@acme.com" });
  let sent;
  const t = await P.enrichWithTool({ orgId: o.orgId, contactId: y._id, actorEmail: "t@x", fetchImpl: async (url, init) => { sent = { url, init }; return { ok: true, status: 200, text: JSON.stringify({ person: { title: "Buyer", phone: "+1 555" } }) }; } });
  assert.deepEqual(t.found, { title: "Buyer", phone: "+1 555" }); assert.deepEqual(t.filled, ["phone"]);
  assert.equal(JSON.parse(sent.init.body).domain, "acme.com");
});

test("one timeline across channels; smart send hour", async () => {
  const o = await org();
  const x = await contact(o);
  await c.crmActivities.insertOne({ orgId: o.org, contactId: x._id, type: "SOCIAL", subject: "ig", at: "2026-12-01T10:00:00.000Z", social: { platform: "instagram", sentiment: "NEGATIVE" } });
  await c.salesOrders.insertOne({ orgId: o.org, contactId: x._id, number: "SO-1", status: "CONFIRMED", channel: "SHOPIFY", createdAt: "2026-12-05T10:00:00.000Z", lines: [] });
  await s.supportTickets.insertOne({ orgId: o.org, seq: 2, number: `P-${RUN}`, subject: "Called about order", channel: "PHONE", status: "OPEN", contactId: x._id, createdAt: "2026-12-06T10:00:00.000Z" });
  const tl = await P.contactTimeline({ orgId: o.orgId, contactId: x._id });
  assert.deepEqual(tl.items.map((i) => i.channel), ["phone", "online store", "instagram"]);
  assert.equal(P.bestSendHour(["2026-01-01T09:10:00Z", "2026-01-02T09:40:00Z", "2026-01-03T15:00:00Z"]), 9);
  assert.equal(P.bestSendHour(["2026-01-01T09:10:00Z"]), null);
  assert.equal(P.alignToHour(new Date("2026-01-05T11:00:00Z"), 9).toISOString(), "2026-01-06T09:00:00.000Z");
});
