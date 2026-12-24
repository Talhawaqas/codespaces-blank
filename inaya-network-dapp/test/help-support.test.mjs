// Help & Support: Inaya's own users raise tickets to Inaya's own support desk (real database, real ticket pipeline). Outbound email is intercepted, never sent.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { getOrgCollections, ensureOrgIndexes, createSession } from "../src/lib/orgs.js";
import { updateSettings } from "../src/lib/support/settings.js";
import { getSupportCollections } from "../src/lib/support/db.js";
import { POST as ticketPost } from "../src/app/api/help/ticket/route.js";
import { GET as configGet } from "../src/app/api/help/config/route.js";
import clientPromise from "../src/lib/mongodb.js";
import { runSupportTool } from "../src/lib/supportAgent.js";

const RUN = randomBytes(3).toString("hex"); const created = []; const emails = [];
const realFetch = globalThis.fetch;
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || "re_test_key";
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith("https://api.resend.com/")) { emails.push(JSON.parse(init.body)); return new Response("{}", { status: 200 }); }
  return realFetch(url, init);
};
after(async () => {
  globalThis.fetch = realFetch; delete process.env.INAYA_SUPPORT_ORG_ID; delete process.env.INAYA_SUPPORT_NOTIFY_EMAIL;
  try {
    const c = await getOrgCollections();
    for (const n of (await c.db.listCollections({}, { nameOnly: true }).toArray()).map((x) => x.name)) { try { await c.db.collection(n).deleteMany({ orgId: { $in: created } }); } catch { /* ignore */ } }
    await c.orgs.deleteMany({ _id: { $in: created } });
    await c.db.collection("sessions").deleteMany({ email: new RegExp(`^help-${RUN}`) }); await c.db.collection("rate_limit_hits").deleteMany({ key: new RegExp(`^help-${RUN}`) });
  } catch { /* best effort */ }
  try { await (await clientPromise).close(); } catch { /* ignore */ }
});

const req = (body, token) => new NextRequest("http://localhost/api/help/ticket", { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: typeof body === "string" ? body : JSON.stringify(body) });
let deskId; let memberEmail; let memberToken; let memberOrgId; let outsiderEmail; let outsiderToken;
const valid = (o = {}) => ({ subject: "I cannot download a file", description: "Downloading my report fails with an error after a few seconds.", category: "Storage", ...o });

test("setup: Inaya's support desk, a user's own organization, and two signed-in users", async () => {
  await ensureOrgIndexes(); const c = await getOrgCollections(); const now = new Date().toISOString();
  deskId = (await c.orgs.insertOne({ name: `help-${RUN}-inaya-support`, createdAt: now })).insertedId; created.push(deskId);
  await c.departments.insertOne({ orgId: deskId, name: "Support", createdAt: now });
  const u = await updateSettings({ orgId: String(deskId), patch: { portalEnabled: true, portalSlug: `help${RUN}desk`, signup: "open" }, actorEmail: `help-${RUN}-admin@example.com` });
  assert.ok(!u.error, JSON.stringify(u));
  memberOrgId = (await c.orgs.insertOne({ name: `help-${RUN}-customer-co`, createdAt: now })).insertedId; created.push(memberOrgId);
  memberEmail = `help-${RUN}-member@example.com`; outsiderEmail = `help-${RUN}-outsider@example.com`;
  await c.orgMembers.insertOne({ orgId: memberOrgId, email: memberEmail, role: "member", departmentIds: [], status: "active", createdAt: now });
  memberToken = (await createSession(memberEmail)).sessionToken; outsiderToken = (await createSession(outsiderEmail)).sessionToken;
  process.env.INAYA_SUPPORT_ORG_ID = String(deskId); process.env.INAYA_SUPPORT_NOTIFY_EMAIL = "support@inayanetwork.com";
});

test("config: public, reports the portal path, and never the organization id", async () => {
  const body = await (await configGet()).json();
  assert.deepEqual({ enabled: body.enabled, portalPath: body.portalPath }, { enabled: true, portalPath: `/portal/help${RUN}desk` });
  assert.equal(body.visual.enabled, false, "screenshots are off until the desk turns them on"); assert.ok(!JSON.stringify(body).includes(String(deskId)), "no organization id");
  const saved = process.env.INAYA_SUPPORT_ORG_ID; delete process.env.INAYA_SUPPORT_ORG_ID;
  assert.deepEqual(await (await configGet()).json(), { enabled: false, portalPath: null, visual: { enabled: false, aiEnabled: false } });
  process.env.INAYA_SUPPORT_ORG_ID = saved;
});

test("an anonymous visitor cannot file a ticket; without a configured desk the answer is a clear 503 and nothing is created", async () => {
  assert.equal((await ticketPost(req(valid()))).status, 401);
  const saved = process.env.INAYA_SUPPORT_ORG_ID; delete process.env.INAYA_SUPPORT_ORG_ID;
  const r = await ticketPost(req(valid(), memberToken)); assert.equal(r.status, 503); assert.equal((await r.json()).reasonCode, "NOT_CONFIGURED");
  process.env.INAYA_SUPPORT_ORG_ID = saved;
  const { supportTickets } = await getSupportCollections(); assert.equal(await supportTickets.countDocuments({ orgId: deskId }), 0);
});

test("a signed-in member's request becomes a ticket in Inaya's desk, from the VERIFIED email, with their organization as context and a copy to the support mailbox", async () => {
  emails.length = 0;
  const res = await ticketPost(req(valid({ orgId: String(memberOrgId), email: "someone.else@example.com", requester: { email: "boss@example.com" }, description: "Report fails. <script>alert(1)</script>" }), memberToken));
  assert.equal(res.status, 201); const out = await res.json();
  assert.match(out.ticketNumber, /-\d+$/); assert.equal(out.portalPath, `/portal/help${RUN}desk`); assert.equal(out.customerOrganization, `help-${RUN}-customer-co`);
  const { supportTickets } = await getSupportCollections();
  const t = await supportTickets.findOne({ orgId: deskId, number: out.ticketNumber });
  assert.ok(t, "the ticket exists in Inaya's support desk"); assert.equal(t.requester.email, memberEmail, "requester is the signed-in account, whatever the request body claims");
  assert.ok(t.tags.includes("inaya-app")); assert.ok(t.tags.some((x) => x.startsWith("org:help-")));
  assert.equal(await supportTickets.countDocuments({ orgId: memberOrgId }), 0, "nothing is created in the user's own organization");
  const mailbox = (m) => m.to === "support@inayanetwork.com" && m.subject.startsWith("[Support ");
  const mail = emails.find((m) => mailbox(m) && m.subject.includes(out.ticketNumber)); assert.ok(mail, "the support mailbox is notified");
  assert.equal(mail.to, "support@inayanetwork.com"); assert.equal(mail.reply_to, memberEmail, "replying from the mailbox reaches the requester");
  assert.ok(!mail.html.includes("<script>"), "the requester's text is escaped in the email"); assert.ok(mail.html.includes("&lt;script&gt;"));
});

test("organization context is honored only for an organization the user belongs to", async () => {
  const res = await ticketPost(req(valid({ orgId: String(memberOrgId) }), outsiderToken)); const out = await res.json();
  assert.equal(res.status, 201); assert.equal(out.customerOrganization, null, "a non-member cannot attach someone else's organization");
  const { supportTickets } = await getSupportCollections(); const t = await supportTickets.findOne({ orgId: deskId, number: out.ticketNumber });
  assert.ok(!t.tags.some((x) => x.startsWith("org:")));
});

test("a repeated submission (double click, retry) creates one ticket and one email", async () => {
  emails.length = 0; const key = `idem-${RUN}`;
  const a = await (await ticketPost(req(valid({ subject: "Double click test", idempotencyKey: key }), memberToken))).json();
  const bRes = await ticketPost(req(valid({ subject: "Double click test", idempotencyKey: key }), memberToken)); const b = await bRes.json();
  assert.equal(b.ticketNumber, a.ticketNumber); assert.equal(b.duplicate, true); assert.equal(bRes.status, 200);
  assert.equal(emails.filter((m) => m.to === "support@inayanetwork.com" && m.subject.includes(a.ticketNumber)).length, 1, "one copy to the support mailbox, not two");
});

test("validation and limits: short text is refused, oversized bodies are refused, the sixth request in an hour is rate limited", async () => {
  assert.equal((await ticketPost(req(valid({ subject: "x" }), outsiderToken))).status, 400);
  assert.equal((await ticketPost(req(valid({ description: "short" }), outsiderToken))).status, 400);
  assert.equal((await ticketPost(req("{not json", outsiderToken))).status, 400);
  assert.equal((await ticketPost(req(JSON.stringify(valid({ description: "x".repeat(40000) })), outsiderToken))).status, 413);
  const codes = []; for (let i = 0; i < 6; i++) codes.push((await ticketPost(req(valid({ subject: `Rate limit ${i}` }), outsiderToken))).status);
  assert.equal(codes.at(-1), 429, `rate limited: ${codes}`);
});

test("the AI support agent's hand-over opens a desk ticket (once, even if repeated) with the customer's organization, and copies the support mailbox", async () => {
  emails.length = 0;
  const ctx = { orgId: String(memberOrgId), email: memberEmail, membership: { role: "member", orgId: memberOrgId, email: memberEmail }, isManager: false };
  const args = { summary: "Invoice shows the wrong amount", details: "Customer says invoice INV-1 shows PKR 30,000 but they are on Professional.", urgency: "urgent" };
  const out = await runSupportTool("escalate_to_team", args, ctx);
  assert.equal(out.done, true); assert.match(out.ticketNumber, /-\d+$/); assert.match(out.portalUrl, new RegExp(`/portal/help${RUN}desk$`));
  const { supportTickets } = await getSupportCollections();
  const t = await supportTickets.findOne({ orgId: deskId, number: out.ticketNumber });
  assert.ok(t, "ticket is on Inaya's desk"); assert.equal(t.requester.email, memberEmail); assert.match(t.subject, /^URGENT: Invoice shows the wrong amount/);
  assert.ok(t.tags.includes(`org:help-${RUN}-customer-co`)); assert.match(t.description, /Handed over by the Inaya Support Agent/);
  assert.equal(emails.filter((e) => /\[Support /.test(e.subject)).length, 1, "one mailbox copy, no duplicate escalation email");
  assert.equal(emails.filter((e) => /\[Inaya support/.test(e.subject)).length, 0);
  const again = await runSupportTool("escalate_to_team", args, ctx);
  assert.equal(again.ticketNumber, out.ticketNumber, "a repeated hand-over does not open a second ticket");
  const saved = process.env.INAYA_SUPPORT_ORG_ID; delete process.env.INAYA_SUPPORT_ORG_ID; emails.length = 0;
  const fallback = await runSupportTool("escalate_to_team", { summary: "Desk down case", details: "Nothing" }, ctx);
  process.env.INAYA_SUPPORT_ORG_ID = saved;
  assert.equal(fallback.done, true); assert.equal(fallback.ticketNumber, undefined);
  assert.equal(emails.filter((e) => /\[Inaya support\]/.test(e.subject)).length, 1, "without a desk the team still gets the email");
});

test("Inaya's desk mailbox also hears about portal tickets, customer answers and late replies; one agent reply sends the customer one email; other desks get no copy", async () => {
  const { createTicket } = await import("../src/lib/support/tickets.js"); const { addReply } = await import("../src/lib/support/messages.js"); const { notifyStaff } = await import("../src/lib/support/notify.js"); const { getSettings } = await import("../src/lib/support/settings.js");
  const settings = await getSettings(deskId); const cust = `help-${RUN}-shop@example.com`; const actor = { type: "customer", email: cust };
  const toOf = (m) => [].concat(m.to).join(","); const desk = () => emails.filter((m) => toOf(m).includes("support@inayanetwork.com")); const theirs = () => emails.filter((m) => toOf(m).includes(cust));
  emails.length = 0;
  const { ticket } = await createTicket({ orgId: deskId, settings, actor, requester: { email: cust }, subject: "Till not opening", description: "Customers are waiting at the till.", channel: "AI_CHAT" });
  assert.equal(desk().length, 1); assert.match(desk()[0].subject, /^\[Support\] New ticket /); assert.match(desk()[0].text, /Customers are waiting at the till\./); assert.match(desk()[0].text, new RegExp(`/business\\?view=support&ticket=${ticket._id}`)); assert.ok(desk()[0].text.includes(cust));
  emails.length = 0;
  assert.ok(!(await addReply({ orgId: deskId, settings, ticketId: ticket._id, author: { type: "agent", email: `help-${RUN}-admin@example.com` }, body: "Which till is it?", setStatus: "WAITING_FOR_CUSTOMER" })).error);
  assert.equal(theirs().length, 1, "one reply, one email"); assert.match(theirs()[0].text, /Which till is it\?/); assert.equal(desk().length, 0, "our own reply is not copied");
  emails.length = 0;
  assert.ok(!(await addReply({ orgId: deskId, settings, ticketId: ticket._id, author: actor, body: "The one by the door." })).error);
  assert.equal(desk().length, 1); assert.match(desk()[0].subject, /Customer replied on /); assert.match(desk()[0].text, /The one by the door\./);
  emails.length = 0;
  const late = { orgId: deskId, emails: [`help-${RUN}-admin@example.com`], title: `SLA breached on ${ticket.number}`, body: ticket.subject, ticket, dedupeKey: `late:${RUN}`, severity: "critical", deskMail: true };
  await notifyStaff(late); await notifyStaff(late); assert.equal(desk().length, 1, "sent once, also after a retry"); assert.match(desk()[0].subject, /^URGENT: /);
  emails.length = 0;
  await notifyStaff({ ...late, orgId: memberOrgId, ticket: null, dedupeKey: `other:${RUN}` }); assert.equal(emails.length, 0, "another company's desk sends nothing to our mailbox");
});
