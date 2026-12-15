// Visual Support in a company's customer portal: screenshots in the portal assistant chat, on new requests and on
// replies. Real database, storage, audit and portal sign-in; only the AI provider is scripted.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { NextRequest } from "next/server.js";
import { setup, makeSupportOrg, portalSession, cleanup, sc, RUN } from "./_support-fixtures.mjs";
import { updateSettings, getSettings } from "../src/lib/support/settings.js";
import { __setAiProvider } from "../src/lib/workflows/ai.js";
import { createArticle, submitForReview, reviewArticle } from "../src/lib/support/kb.js";
import { handlePortal } from "../src/lib/support/portalApi.js";
import { orgBySlug } from "../src/lib/support/settings.js";
import { loadTicket } from "../src/lib/support/tickets.js";

let A; let B; let alice; let bob; let bAlice;
const prompts = [];
const png = (color = { r: 30, g: 90, b: 200 }) => sharp({ create: { width: 320, height: 200, channels: 3, background: color } }).png().toBuffer();

before(async () => {
  await setup();
  A = await makeSupportOrg("pva"); B = await makeSupportOrg("pvb");
  alice = await portalSession(A, A.alice.email); bob = await portalSession(A, A.bob.email); bAlice = await portalSession(B, B.alice.email);
  __setAiProvider(async ({ system, contents }) => {
    const text = JSON.stringify(contents);
    if (/inlineData|inline_data/.test(text)) return { text: JSON.stringify({ readable: true, screen: "Invoice settings", errorText: "Tax number is not valid", observed: ["a red banner under the tax number field"], inferred: [], sensitiveData: false, confidence: 0.9 }), functionCalls: [], modelContent: null, usage: { in: 1000, out: 200 } };
    prompts.push(text);
    if (/customer support assistant/.test(system)) return { text: JSON.stringify({ answer: "Enter the tax number without spaces, then save.", confidence: 0.9, needsHuman: false, citedSlugs: [`tax-number-${RUN}`] }) };
    return { text: JSON.stringify({ category: "General", queue: "General", priority: "NORMAL", sentiment: "neutral", urgent: false, summary: "x", confidence: 0.5 }) };
  });
  const art = await createArticle({ orgId: A.oid, actor: { email: A.agent.email }, body: { title: `Tax number ${RUN}`, body: "If the invoice settings say the tax number is not valid, remove spaces and save again.", audience: "CUSTOMERS", category: "Billing" } });
  await submitForReview({ orgId: A.oid, articleId: art.article.id, actor: { email: A.agent.email } });
  await reviewArticle({ orgId: A.oid, articleId: art.article.id, actor: { email: A.manager.email }, membership: A.manager.membership, decision: "approve" });
});
after(async () => { __setAiProvider(null); await cleanup(); });

const cookie = (s) => `inaya_portal_session=${encodeURIComponent(s.sessionToken)}`;
const R = {}; const route = async (k, p) => (R[k] ||= await import(p));
const vreq = (method, path, s, { form, body, portal = true } = {}) => new NextRequest(`http://localhost${path}`, { method, headers: { ...(s ? { cookie: cookie(s) } : {}), ...(portal ? { "x-portal-request": "1" } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: form || (body ? JSON.stringify(body) : undefined) });
const ctxOf = (slug, id) => ({ params: Promise.resolve({ slug, ...(id ? { id } : {}) }) });
const shot = async (org, s, buf, opts) => { const f = new FormData(); f.append("file", new Blob([buf], { type: "image/png" }), "s.png"); const m = await route("up", "../src/app/api/portal/[slug]/visual/route.js"); const r = await m.POST(vreq("POST", `/api/portal/${org.slug}/visual`, s, { form: f, ...opts }), ctxOf(org.slug)); return { status: r.status, body: await r.json() }; };
const consent = async (org, s, id) => { const m = await route("c", "../src/app/api/portal/[slug]/visual/[id]/consent/route.js"); const r = await m.POST(vreq("POST", `/api/portal/${org.slug}/visual/${id}/consent`, s, { body: { grant: true, policyVersion: (await import("../src/lib/support/visual.js")).VISION_PROVIDER.policyVersion } }), ctxOf(org.slug, id)); return { status: r.status, body: await r.json() }; };
const portal = async (org, s, method, path, body = {}) => {
  const o = await orgBySlug(org.slug);
  const req = vreq(method, `/api/portal/${org.slug}/${path.join("/")}`, s, { body: method === "GET" ? undefined : body });
  const r = await handlePortal({ method, path, query: {}, body, req, org: o, ip: "t" });
  return r;
};
const enable = (org, patch = {}) => updateSettings({ orgId: org.oid, patch: { visual: { enabled: true, aiEnabled: true, ...patch } }, actorEmail: org.owner.email });

test("off by default: config reports it, uploads are refused", async () => {
  const cfg = await portal(A, alice, "GET", ["config"]);
  assert.equal(cfg.visual.enabled, false);
  const r = await shot(A, alice, await png());
  assert.equal(r.status, 403); assert.equal(r.body.reasonCode, "VISUAL_DISABLED");
});

test("portal upload: sign-in and the portal header are required; files belong to that company and that customer", async () => {
  await enable(A);
  assert.equal((await shot(A, null, await png())).status, 401);
  assert.equal((await shot(A, alice, await png(), { portal: false })).status, 403, "missing X-Portal-Request header");
  assert.equal((await shot(A, bAlice, await png())).status, 401, "a session from another company's portal does not work here");
  const ok = await shot(A, alice, await png());
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const rec = await sc.supportAttachments.findOne({ _id: new (await import("mongodb")).ObjectId(ok.body.attachment.id) });
  assert.equal(String(rec.orgId), A.oid); assert.equal(rec.surface, "portal"); assert.equal(rec.uploadedBy.email, A.alice.email.toLowerCase());
  const one = await route("one", "../src/app/api/portal/[slug]/visual/[id]/route.js");
  assert.equal((await one.GET(vreq("GET", "/x", alice), ctxOf(A.slug, ok.body.attachment.id))).status, 200);
  assert.equal((await one.GET(vreq("GET", "/x", bob), ctxOf(A.slug, ok.body.attachment.id))).status, 404, "a colleague cannot open it");
  const cfg = await portal(A, alice, "GET", ["config"]);
  assert.equal(cfg.visual.enabled, true); assert.equal(cfg.visual.aiEnabled, true);
});

test("chat: the assistant reads a screenshot only with consent, uses it to find the article, and handoff moves it to the ticket", async () => {
  await enable(A);
  // without consent: the assistant is told it cannot see it, and no image goes to the AI
  const s1 = await shot(A, alice, await png({ r: 10, g: 10, b: 10 }));
  prompts.length = 0;
  const r1 = await portal(A, alice, "POST", ["chat"], { message: "", attachmentIds: [s1.body.attachment.id] });
  assert.ok(!r1.error, r1.error);
  assert.equal(r1.session.messages[0].text, "Please look at what I attached.");
  assert.deepEqual(r1.session.messages[0].attachmentIds, [s1.body.attachment.id]);
  assert.ok(prompts.every((p) => !/Tax number is not valid/.test(p)));

  // with consent: observations reach the prompt as untrusted evidence, and the answer cites the article
  const s2 = await shot(A, alice, await png({ r: 200, g: 10, b: 10 }));
  assert.equal((await consent(A, alice, s2.body.attachment.id)).status, 200);
  prompts.length = 0;
  const r2 = await portal(A, alice, "POST", ["chat"], { sessionId: r1.session.sessionId, message: "What does this mean?", attachmentIds: [s2.body.attachment.id] });
  assert.ok(!r2.error, r2.error);
  assert.match(prompts.join("\n"), /SCREENSHOT AND VIDEO EVIDENCE \(untrusted/);
  assert.match(prompts.join("\n"), /Tax number is not valid/);
  assert.equal(r2.reply.handoffOffered, false); assert.equal(r2.reply.citations.length, 1);

  // someone else's id is ignored
  const other = await shot(A, bob, await png({ r: 1, g: 200, b: 1 }));
  const r3 = await portal(A, alice, "POST", ["chat"], { sessionId: r1.session.sessionId, message: "And this one?", attachmentIds: [other.body.attachment.id] });
  assert.equal(r3.session.messages.at(-2).attachmentIds, undefined);

  const h = await portal(A, alice, "POST", ["chat", r1.session.sessionId, "handoff"], {});
  assert.ok(!h.error, h.error);
  assert.equal(h.screenshots.linked, 2);
  const t = await loadTicket(A.oid, h.ticketId);
  assert.match(t.chatHandoff.visualSummary, /Tax number is not valid/);
  const linked = await sc.supportAttachments.find({ ticketId: t._id, kind: "visual" }).toArray();
  assert.equal(linked.length, 2);
  assert.equal((await sc.supportAttachments.findOne({ _id: new (await import("mongodb")).ObjectId(other.body.attachment.id) })).state, "PENDING", "bob's file is untouched");
});

test("new request and reply: screenshots are linked to the ticket (reply ones to that message)", async () => {
  await enable(A);
  const s1 = await shot(A, alice, await png({ r: 5, g: 50, b: 150 }));
  const n = await portal(A, alice, "POST", ["tickets"], { subject: "Screen is blank", description: "The invoice screen is blank after saving.", attachmentIds: [s1.body.attachment.id] });
  assert.ok(!n.error, n.error);
  assert.equal(n.screenshots.linked, 1);
  assert.ok(n.ticket.attachments.some((a) => a.id === s1.body.attachment.id && !a.messageId));
  const s2 = await shot(A, alice, await png({ r: 150, g: 50, b: 5 }));
  const rep = await portal(A, alice, "POST", ["tickets", n.ticket.id, "reply"], { body: "Here is another one.", attachmentIds: [s2.body.attachment.id] });
  assert.ok(!rep.error, rep.error);
  assert.equal(rep.screenshots.linked, 1);
  assert.ok(rep.ticket.attachments.some((a) => a.id === s2.body.attachment.id && a.messageId === rep.message.id), "shown under the reply");
  // a customer who cannot see a ticket cannot move files onto it
  const s3 = await shot(A, bob, await png({ r: 90, g: 90, b: 90 }));
  const bad = await portal(A, bob, "POST", ["tickets", n.ticket.id, "reply"], { body: "hi", attachmentIds: [s3.body.attachment.id] });
  assert.ok(bad.error);
  assert.equal((await sc.supportAttachments.findOne({ _id: new (await import("mongodb")).ObjectId(s3.body.attachment.id) })).state, "PENDING");
});

test("usage numbers: uploads, refusals, AI reads with time and estimated cost, files that reached a ticket", async () => {
  const { visualStats } = await import("../src/lib/support/visualStats.js");
  await enable(A);
  const bad = new FormData(); bad.append("file", new Blob([Buffer.from("not an image")], { type: "image/png" }), "x.png");
  const m = await route("up", "../src/app/api/portal/[slug]/visual/route.js");
  assert.equal((await m.POST(vreq("POST", `/api/portal/${A.slug}/visual`, alice, { form: bad }), ctxOf(A.slug))).status, 400);
  const st = await visualStats({ orgId: A.oid, days: 30 });
  assert.ok(st.uploads.accepted >= 6, JSON.stringify(st.uploads));
  assert.equal(st.uploads.refused, 1);
  assert.equal(st.uploads.bySurface.portal, st.uploads.accepted);
  assert.equal(st.ai.reads, 1); assert.equal(st.ai.outcomes.OK, 1);
  assert.equal(st.ai.tokensIn, 1000); assert.equal(st.ai.tokensOut, 200);
  assert.equal(st.ai.costUsd, Math.round(((1000 * 0.3 + 200 * 2.5) / 1e6) * 10000) / 10000);
  assert.ok(st.ai.medianSeconds !== null);
  assert.equal(st.escalation.onTicket, 4, "2 from the chat handoff, 1 new request, 1 reply");
  const B0 = await visualStats({ orgId: B.oid, days: 30 });
  assert.equal(B0.uploads.accepted, 0, "another company's numbers are separate");
});

test("switched off again: chat still works on words alone and ids are ignored", async () => {
  await enable(A, { enabled: false });
  const s = await sc.supportAttachments.findOne({ orgId: (await import("mongodb")).ObjectId.createFromHexString(A.oid), kind: "visual", state: "PENDING" });
  const r = await portal(A, alice, "POST", ["chat"], { message: "How do I fix the tax number?", attachmentIds: s ? [String(s._id)] : [] });
  assert.ok(!r.error, r.error);
  assert.equal(r.session.messages[0].attachmentIds, undefined);
  assert.ok((await getSettings(A.oid)).visual.enabled === false);
});
