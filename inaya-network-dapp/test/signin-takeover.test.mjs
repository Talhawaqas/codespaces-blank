// test/signin-takeover.test.mjs -- nobody can receive a sign-in as somebody else (security test, 24 Dec 2026).
//   * inviting an email, or creating a company with it, never hands the caller a link that signs in as that person
//   * a sign-in link works once, also when opened twice at the same moment
//   * second-step and emailed codes allow five tries in total, also when guesses arrive together
//   * single sign-on works only for email domains the company proved it owns
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

delete process.env.RESEND_API_KEY; process.env.NODE_ENV = "production"; process.env.INTEGRATION_ENCRYPTION_KEY ||= randomBytes(32).toString("base64");
const O = await import("../src/lib/orgs.js"); const S = await import("../src/lib/workforceSso.js"); const M = await import("../src/lib/mfa.js"); const P = await import("../src/lib/analytics/oauth.js");
const invite = (await import("../src/app/api/orgs/invite/route.js")).POST; const create = (await import("../src/app/api/orgs/create/route.js")).POST; const room = (await import("../src/app/api/dataroom/request-access/route.js")).POST;
const clientPromise = (await import("../src/lib/mongodb.js")).default;
const RUN = randomBytes(4).toString("hex"); const mail = (n) => `${n}-${RUN}@take-${RUN}.example`; const orgIds = []; const now = () => new Date().toISOString();
const c = await O.getOrgCollections(); const db = (await clientPromise).db(c.orgs.dbName || "inaya_network_corporate"); const pending = db.collection("mfa_pending");
after(async () => {
  for (const id of orgIds) { await c.orgs.deleteOne({ _id: id }); for (const k of ["orgMembers", "orgActivity"]) await c[k]?.deleteMany({ orgId: id }); }
  const mine = new RegExp(`${RUN}`); for (const k of ["orgMembers", "magicLinks", "sessions"]) await c[k].deleteMany({ email: mine }); await c.orgs.deleteMany({ ownerEmail: mine }); await pending.deleteMany({ email: mine }); await db.collection("member_mfa").deleteMany({ _id: mine });
  await (await clientPromise).close().catch(() => {});
});
async function company(owner, extra = {}) { const orgId = (await c.orgs.insertOne({ name: `Take ${RUN} ${owner}`, ownerEmail: mail(owner), createdAt: now(), ...extra })).insertedId; orgIds.push(orgId); await c.orgMembers.insertOne({ orgId, email: mail(owner), role: "owner", status: "active", departmentIds: [], joinedAt: now() }); return orgId; }
async function post(fn, body, email) { const token = email ? (await O.createSession(email)).sessionToken : null; const headers = new Headers({ "content-type": "application/json", "x-forwarded-for": "10.77.1.9", ...(token ? { authorization: `Bearer ${token}` } : {}) }); const req = new Request("https://app.example/api", { method: "POST", headers, body: JSON.stringify(body) }); req.cookies = { get: () => undefined }; const r = await fn(req); return { status: r.status, text: await r.text() }; }

test("inviting somebody gives a page to forward, never a link that signs in as them", async () => {
  await company("victim"); const mineCo = await company("rival");
  const r = await post(invite, { orgId: String(mineCo), email: mail("victim"), role: "member" }, mail("rival")); assert.equal(r.status, 200, r.text);
  assert.doesNotMatch(r.text, /token=|consume/); assert.equal(JSON.parse(r.text).inviteUrl, "https://app.example/business?invited=1");
  const link = await c.magicLinks.findOne({ email: mail("victim") }); assert.equal(link.purpose, "invite", "the real link is made for the inbox");
});

test("creating a company or asking for a data room with somebody's email never returns their link, even when no email can be sent", async () => {
  const a = await post(create, { orgName: `Take ${RUN} new`, ownerEmail: mail("victim") }); assert.equal(a.status, 200, a.text); assert.equal(JSON.parse(a.text).emailSent, false); assert.doesNotMatch(a.text, /token=|loginUrl/);
  const b = await post(room, { name: "Some One", email: mail("visitor") }); assert.equal(b.status, 200, b.text); assert.doesNotMatch(b.text, /token=|verifyUrl/);
});

test("a sign-in link opened many times at once signs in once", async () => {
  const token = O.generateToken(); await c.magicLinks.insertOne({ tokenHash: O.hashToken(token), email: mail("victim"), orgId: null, purpose: "login", usedAt: null, expiresAt: new Date(Date.now() + 60000).toISOString(), createdAt: now() });
  const all = await Promise.all(Array.from({ length: 12 }, () => O.consumeLoginToken(token))); assert.equal(all.filter((x) => x.sessionToken).length, 1);
  assert.ok((await O.consumeLoginToken({ $ne: null })).error); const old = O.generateToken(); await c.magicLinks.insertOne({ tokenHash: O.hashToken(old), email: mail("victim"), purpose: "login", usedAt: null, expiresAt: new Date(Date.now() - 1000).toISOString(), createdAt: now() }); assert.ok((await O.consumeLoginToken(old)).error, "expired");
});

test("forty guesses sent together still count as five tries", async () => {
  await db.collection("member_mfa").insertOne({ _id: mail("victim"), recoveryCodesHashed: [O.hashToken("right-code")] });
  const t = await M.issueMfaPendingToken(mail("victim")); await Promise.all(Array.from({ length: 40 }, (_, i) => M.verifyMfaPending({ token: t, code: `no-${i}` })));
  assert.equal((await pending.findOne({ tokenHash: O.hashToken(t) })).attempts, 5); assert.equal((await M.verifyMfaPending({ token: t, code: "right-code" })).ok, false, "locked");
  const ok = await M.issueMfaPendingToken(mail("victim")); assert.equal((await M.verifyMfaPending({ token: ok, code: "right-code" })).ok, true, "a fresh sign-in works");
  const e = mail("bi"); await pending.insertOne({ tokenHash: O.hashToken(`${e}:123456`), purpose: "pbi-email-code", email: e, usedAt: null, attempts: 0, expiresAt: new Date(Date.now() + 60000).toISOString(), createdAt: now() });
  await Promise.allSettled(Array.from({ length: 40 }, (_, i) => P.verifyEmailCode(e, `9${String(i).padStart(5, "0")}`))); await assert.rejects(P.verifyEmailCode(e, "123456"), /expired/i);
  await pending.insertOne({ tokenHash: O.hashToken(`${e}:654321`), purpose: "pbi-email-code", email: e, usedAt: null, attempts: 0, expiresAt: new Date(Date.now() + 60000).toISOString(), createdAt: now() }); assert.ok((await P.verifyEmailCode(e, "654321")).sessionToken);
});

test("single sign-on: only a proved email domain signs anyone in or is enforced", async () => {
  const domain = `take-${RUN}.example`; const rival = await company("sso"); const m = { role: "owner", email: mail("sso") }; const base = { orgId: String(rival), membership: m, actorEmail: mail("sso"), probe: async () => ({}) };
  const input = { protocol: "oidc", issuer: "https://idp.example", clientId: "x", clientSecret: "y", domains: [domain], enabled: true, enforce: true };
  await assert.rejects(S.setWorkforceSso({ ...base, input, resolveTxt: async () => [["something else"]] }), /prove that take-.* is yours[\s\S]*_inaya-sso\./i);
  assert.equal(await S.ssoOrgForEmail(mail("victim")), null);
  const off = await S.setWorkforceSso({ ...base, input: { ...input, enabled: false, enforce: false }, resolveTxt: async () => { throw new Error("ENOTFOUND"); } }); assert.equal(off.domainProof[0].verified, false);
  // settings saved before this rule existed: switched on, never proved -> not used and not enforced
  await c.orgs.updateOne({ _id: rival }, { $set: { "workforceSso.enabled": true, "workforceSso.enforce": true } }); assert.equal(await S.ssoOrgForEmail(mail("victim")), null); assert.equal(await S.ssoRequiredFor(mail("victim")), null);
  // another company's record is no proof
  const other = await company("other"); assert.notEqual(S.domainRecord(String(other), domain).value, S.domainRecord(String(rival), domain).value);
  await assert.rejects(S.setWorkforceSso({ ...base, input, resolveTxt: async () => [[S.domainRecord(String(other), domain).value]] }), /prove/i);
  const good = await S.setWorkforceSso({ ...base, input, resolveTxt: async (h) => { assert.equal(h, `_inaya-sso.${domain}`); return [["v=spf1"], [S.domainRecord(String(rival), domain).value]]; } });
  assert.equal(good.domainProof[0].verified, true); assert.equal(String((await S.ssoOrgForEmail(mail("victim")))._id), String(rival));
  // proved once, it stays proved; a new domain needs its own proof
  await S.setWorkforceSso({ ...base, input, resolveTxt: async () => [] }); await assert.rejects(S.setWorkforceSso({ ...base, input: { ...input, domains: [domain, "someone-else.example"] }, resolveTxt: async () => [] }), /someone-else\.example/);
});
