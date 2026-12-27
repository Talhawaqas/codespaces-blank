// The backup identity check: used only when Didit has no credits and the switch is on; same rules, same document = same person.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
import { createIdentitySession, getIdentityDecision } from "../src/lib/identityCheck.js";
import { toDecision, verifyIdAnalyzerWebhook, iso3 } from "../src/lib/idAnalyzer.js";
import { getReferralCollections, ensureReferralIndexes, computeIdentityFingerprint, isDiditSessionStillUsable } from "../src/lib/referrals.js";
import { handleActivationDecision, handleReferralDecision } from "../src/lib/referral-webhook-logic.js";
import { reconcilePendingReferrer } from "../src/lib/referral-reconciliation.js";
import { DiditOutOfCreditsError, DiditSessionNotFoundError } from "../src/lib/didit.js";
import { connectToDatabase } from "../src/lib/mongodb.js";
import mongoClientPromise from "../src/lib/mongodb.js";

const RUN = randomUUID().slice(0, 8); const mail = (x) => `ida-${RUN}-${x}@example.com`; const docNo = () => String(Math.floor(1e12 + Math.random() * 8e12));
const real = globalThis.fetch; let calls = []; let ida = {}; let diditOut = true; let c;
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
const tx = (over = {}) => ({ decision: "accept", data: { documentNumber: [{ value: "AB123" }], countryIso2: [{ value: "PK" }], fullName: [{ value: "Test Person" }] }, ...over });
before(async () => {
  await ensureReferralIndexes(); c = await getReferralCollections();
  Object.assign(process.env, { DIDIT_API_KEY: "k", DIDIT_WORKFLOW_ID: "w", IDANALYZER_API_KEY: "k2", IDANALYZER_PROFILE_ID: "p", IDANALYZER_WEBHOOK_SECRET: "s3", IDANALYZER_DAILY_LIMIT: "1000" });
  globalThis.fetch = async (url, o = {}) => {
    const u = new URL(url); const m = o.method || "GET"; calls.push(`${m} ${u.hostname}${u.pathname}`);
    if (u.hostname === "verification.didit.me") return diditOut ? json({ detail: "You don't have enough credits" }, 400) : json({ session_id: "didit-1", url: "https://verify.didit.me/x" });
    if (m === "POST") return ida.create ? ida.create(JSON.parse(o.body), o.headers) : json({ reference: "US" + RUN.toUpperCase(), url: "https://docupass.example/x" });
    if (m === "DELETE") return json({ success: true });
    if (u.pathname.startsWith("/docupass/")) return ida.link ? json(ida.link) : json({ success: false, error: { code: "NOT_FOUND" } }, 404);
    return json(ida.tx);
  };
});
beforeEach(() => { calls = []; ida = {}; diditOut = true; process.env.IDANALYZER_FALLBACK = "1"; });
after(async () => {
  globalThis.fetch = real; const rx = { $regex: `^ida-${RUN}-` }; const { db } = await connectToDatabase();
  const n = await c.referralRewards.countDocuments({ user: rx, role: "referred" });
  if (n) await c.programCounters.updateOne({ _id: "global" }, { $inc: { totalDistributedInaya: -0.5 * n, totalSuccessfulReferrals: -n } });
  await Promise.all([c.referrers.deleteMany({ email: rx }), c.referrals.deleteMany({ referrerEmail: rx }), c.kycIdentities.deleteMany({ email: rx }), c.referralRewards.deleteMany({ user: rx }), db.collection("rate_limit_hits").deleteMany({ action: "ida:link" })]);
  await (await mongoClientPromise).close();
});

test("Didit is asked first and ID Analyzer is left alone while Didit works", async () => {
  diditOut = false;
  assert.equal((await createIdentitySession({ vendorData: "activation:1", clientKey: RUN })).sessionId, "didit-1");
  assert.ok(calls.every((x) => !x.includes("idanalyzer")));
});
test("switched off, nothing changes: the person gets the same answer as before", async () => {
  delete process.env.IDANALYZER_FALLBACK;
  await assert.rejects(createIdentitySession({ vendorData: "activation:1", clientKey: RUN }), DiditOutOfCreditsError);
  assert.ok(calls.every((x) => !x.includes("idanalyzer")));
});
test("no Didit credits: a document + face link comes from ID Analyzer, at most three a day for one caller", async () => {
  let sent; ida.create = (b, h) => { sent = { b, h }; return json({ reference: "USABC12345", url: "https://docupass.example/x" }); };
  const s = await createIdentitySession({ vendorData: "activation:1", clientKey: RUN + "a" });
  assert.equal(s.sessionId, "ida:USABC12345"); assert.deepEqual(sent.b, { version: 3, mode: 0, profile: "p", customData: "activation:1" }); assert.equal(sent.h["X-API-KEY"], "k2");
  for (let i = 0; i < 2; i++) await createIdentitySession({ vendorData: "activation:1", clientKey: RUN + "a" });
  await assert.rejects(createIdentitySession({ vendorData: "activation:1", clientKey: RUN + "a" }), DiditOutOfCreditsError);
});
test("ID Analyzer out of credits or broken: temporarily unavailable, never a crash", async () => {
  for (const f of [() => json({ success: false, error: { code: "X" } }, 403), () => json({ error: { code: "QUOTA" } }), () => new Response("<html>", { status: 502 }), () => json({}), () => { throw new Error("network"); }]) {
    ida.create = f; await assert.rejects(createIdentitySession({ vendorData: "a", clientKey: randomUUID() }), DiditOutOfCreditsError);
  }
});
test("answers: only a finished, accepted document + face check is Approved", () => {
  const link = { reference: "R", completedAt: 1, transactionId: "t", mode: 0, decision: "accept" };
  assert.equal(toDecision({ reference: "R" }, null).status, "In Progress");
  assert.equal(toDecision(link, tx()).status, "Approved"); assert.equal(toDecision(link, tx()).id_verifications[0].issuing_state, "PAK");
  assert.equal(toDecision(link, null).status, "In Review", "the link alone is not proof");
  assert.equal(toDecision({ ...link, mode: 1 }, tx()).status, "In Review", "document without a face is not enough");
  assert.equal(toDecision(link, tx({ decision: "review" })).status, "In Review"); assert.equal(toDecision(link, tx({ decision: "reject" })).status, "Declined");
  assert.equal(toDecision(link, tx({ decision: "reject", warning: [{ code: "DOCUPASS_EXPIRED" }] })).status, "Expired"); assert.equal(toDecision(link, tx({ decision: undefined })).status, "In Review");
  for (const [a, b] of [["GB", "GBR"], ["NG", "NGA"], ["BD", "BGD"], ["in", "IND"], ["USA", "USA"], ["", ""]]) assert.equal(iso3(a), b);
});
test("a check ID Analyzer doesn't know is dead, not usable forever", async () => {
  await assert.rejects(getIdentityDecision("ida:GONE123"), DiditSessionNotFoundError); assert.equal(await isDiditSessionStillUsable("ida:GONE123"), false);
});
test("webhook signature: right one passes; wrong, old, altered or unsigned ones fail", () => {
  const raw = '{"docupass":"R"}'; const now = Date.now(); const t = String(Math.floor(now / 1000)); const sign = (ts, b, k = "s3") => "v1=" + createHmac("sha256", k).update(`${ts}.${b}`).digest("hex");
  const v = (ts, sig, body = raw) => verifyIdAnalyzerWebhook({ rawBody: body, headers: new Headers({ ...(ts ? { "x-ida-timestamp": ts } : {}), ...(sig ? { "x-ida-signature": sig } : {}) }), now }).valid;
  assert.equal(v(t, sign(t, raw)), true); assert.equal(v(t, sign(t, raw, "other")), false); assert.equal(v(t, sign(t, raw), raw + " "), false); assert.equal(v(t, ""), false); assert.equal(v("", sign(t, raw)), false);
  const old = String(Number(t) - 400); assert.equal(v(old, sign(old, raw)), false);
  delete process.env.IDANALYZER_WEBHOOK_SECRET; assert.equal(v(t, sign(t, raw, "")), false); process.env.IDANALYZER_WEBHOOK_SECRET = "s3";
});
test("a finished check gives a referral code and asks ID Analyzer to delete the pictures", async () => {
  const now = new Date().toISOString(); const { insertedId } = await c.referrers.insertOne({ email: mail("r"), status: "pending", successfulReferralCount: 0, createdAt: now, diditSessionId: "ida:USR1" });
  ida.link = { reference: "USR1", completedAt: 1, transactionId: "t1", mode: 0 }; ida.tx = tx({ data: { documentNumber: [{ value: docNo() }], countryIso2: [{ value: "PK" }] } });
  const r = await reconcilePendingReferrer(await c.referrers.findOne({ _id: insertedId }));
  assert.equal(r.status, "verified"); assert.match(r.referralCode, /^[A-Z2-9]{8}$/); assert.ok(calls.includes("DELETE api2.idanalyzer.com/docupass/USR1"));
});
test("one document is one person across both providers, with or without dashes, old records included", async () => {
  const n = docNo(); const dashed = `${n.slice(0, 5)}-${n.slice(5, 12)}-${n.slice(12)}`; const now = new Date().toISOString();
  await c.kycIdentities.insertOne({ email: mail("old"), identityFingerprint: computeIdentityFingerprint({ documentNumber: dashed, issuingState: "PAK" }), verifiedAt: now }); // verified by Didit before today
  const add = async (x) => (await c.referrers.insertOne({ email: mail(x), status: "pending", successfulReferralCount: 0, createdAt: now })).insertedId;
  const id = await add("new"); await handleActivationDecision(String(id), toDecision({ reference: "R", completedAt: 1 }, tx({ data: { documentNumber: [{ value: n }], countryIso2: [{ value: "PK" }] } })));
  assert.equal((await c.referrers.findOne({ _id: id })).rejectionReason, "duplicate_identity");
  const m = docNo(); const a = await add("a"); await handleActivationDecision(String(a), toDecision({ reference: "R", completedAt: 1 }, tx({ data: { documentNumber: [{ value: m }], countryIso2: [{ value: "PK" }] } })));
  assert.equal((await c.referrers.findOne({ _id: a })).status, "verified");
  const b = await add("b"); await handleActivationDecision(String(b), { status: "Approved", id_verifications: [{ document_number: `${m.slice(0, 5)}-${m.slice(5, 12)}-${m.slice(12)}`, issuing_state: "PAK" }] });
  assert.equal((await c.referrers.findOne({ _id: b })).rejectionReason, "duplicate_identity");
  const other = await add("c"); await handleActivationDecision(String(other), { status: "Approved", id_verifications: [{ document_number: m, issuing_state: "IND" }] });
  assert.equal((await c.referrers.findOne({ _id: other })).status, "verified", "the same number from another country is another person");
});
test("a webhook and a status poll at the same moment credit a referral once", async () => {
  const now = new Date().toISOString(); await c.referrers.insertOne({ email: mail("ref"), status: "verified", referralCode: RUN.toUpperCase(), successfulReferralCount: 0, createdAt: now });
  const { insertedId } = await c.referrals.insertOne({ referrerEmail: mail("ref"), referredEmail: mail("friend"), status: "pending", createdAt: now });
  const d = { status: "Approved", id_verifications: [{ document_number: docNo(), issuing_state: "PAK" }] };
  await Promise.all(Array.from({ length: 8 }, () => handleReferralDecision(String(insertedId), d)));
  assert.equal(await c.referralRewards.countDocuments({ referralId: insertedId }), 2); assert.equal((await c.referrers.findOne({ email: mail("ref") })).successfulReferralCount, 1);
});
test("the webhook address: unsigned is refused, signed settles the right person from ID Analyzer's own answer", async () => {
  const { POST } = await import("../src/app/api/referrals/webhook-ida/route.js"); const now = new Date().toISOString();
  const { insertedId } = await c.referrers.insertOne({ email: mail("wh"), status: "pending", successfulReferralCount: 0, createdAt: now, diditSessionId: "ida:USWH12345" });
  ida.link = { reference: "USWH12345", completedAt: 1, transactionId: "t1", mode: 0 }; ida.tx = tx({ decision: "reject" });
  const raw = JSON.stringify({ docupass: "USWH12345", decision: "accept", event: "docupass_conclusive" }); const t = String(Math.floor(Date.now() / 1000));
  const send = (sig) => POST(new Request("http://x/api", { method: "POST", body: raw, headers: { "x-ida-timestamp": t, "x-ida-signature": sig } }));
  assert.equal((await send("v1=" + "0".repeat(64))).status, 401); assert.equal((await c.referrers.findOne({ _id: insertedId })).status, "pending");
  assert.equal((await send("v1=" + createHmac("sha256", "s3").update(`${t}.${raw}`).digest("hex"))).status, 200);
  assert.equal((await c.referrers.findOne({ _id: insertedId })).status, "rejected", "the message said accept, ID Analyzer said reject");
});
