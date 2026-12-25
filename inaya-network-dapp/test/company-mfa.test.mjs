// test/company-mfa.test.mjs -- the owner can require an authenticator app from everyone: notice, refusal, setting it up,
// passkey and company sign-in, lost phones; and the person's own second step can't be swapped from a computer left open.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { TOTP, Secret } from "otpauth";
import { NextRequest } from "next/server";
import { setup, teardown, makeChatOrg } from "./_chat-fixtures.mjs";
import { createSession, getOrgCollections, hashToken, requireMembership, toObjectId, SESSION_COOKIE } from "../src/lib/orgs.js";
import * as MFA from "../src/lib/mfa.js";
import * as C from "../src/lib/companyMfa.js";
import { grantStepUp } from "../src/lib/stepup.js";
import { createHandoff, exchangeHandoff, challengeFor } from "../src/lib/appHandoff.js";
import * as company from "../src/app/api/orgs/mfa/company/route.js";
import * as sessionRoute from "../src/app/api/orgs/session/route.js";
import * as enroll from "../src/app/api/orgs/mfa/totp/enroll/route.js";
import * as passkey from "../src/app/api/orgs/passkeys/register/route.js";
process.env.MFA_ENCRYPTION_KEY ||= Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64");

let db, org, owner, admin, member, plain, id; const emails = [];
const gen = (email, secret, at = Date.now()) => new TOTP({ issuer: "Inaya Network", label: email, algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret) }).generate({ timestamp: at });
const setUp = async (email) => { const e = await MFA.enrollTotp(email); await MFA.confirmTotp(email, gen(email, e.secret)); return e.secret; };
const sign = async (email, how) => (await createSession(email, how)).sessionToken;
const req = (token, url = "http://localhost/api/x", body) => new NextRequest(url, { method: body ? "POST" : "GET", headers: { cookie: `${SESSION_COOKIE}=${token}`, "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });
const open = async (token, orgId = id) => requireMembership(req(token), orgId);
const post = async (token, body) => { const r = await company.POST(req(token, "http://localhost/api/orgs/mfa/company", { orgId: id, ...body })); return { status: r.status, ...(await r.json()) }; };
const policy = (p) => getOrgCollections().then(({ orgs }) => orgs.updateOne({ _id: toObjectId(id) }, p ? { $set: { mfaPolicy: p } } : { $unset: { mfaPolicy: "" } })).then(C.clearCompanyMfaCache);
const age = (token, minutes) => getOrgCollections().then(({ sessions }) => sessions.updateOne({ tokenHash: hashToken(token) }, { $set: { createdAt: new Date(Date.now() - minutes * 60000).toISOString() } }));

before(async () => {
  await setup(); db = (await getOrgCollections()).db; org = await makeChatOrg("cmfa", { people: ["admin", "member", "plain"] }); ({ owner, admin, member, plain } = org); id = String(org.orgId);
  await db.collection("org_members").updateOne({ orgId: toObjectId(id), email: admin.email }, { $set: { role: "admin" } }); emails.push(...[owner, admin, member, plain].map((p) => p.email));
});
after(async () => { await db.collection("member_mfa").deleteMany({ _id: { $in: emails } }); await db.collection("step_ups").deleteMany({ email: { $in: emails } }); await db.collection("mfa_pending").deleteMany({ email: { $in: emails } }); await teardown(); });

test("only the owner can switch it on, and only with a working app and a fresh code", async () => {
  const o = await sign(owner.email), a = await sign(admin.email), m = await sign(member.email);
  assert.equal((await post(m, { action: "set", on: true, days: 7 })).status, 403); assert.equal((await post(a, { action: "set", on: true, days: 7 })).status, 403);
  const no = await post(o, { action: "set", on: true, days: 7 }); assert.equal(no.status, 403); assert.equal(no.code, "STRONGER_AUTH_REQUIRED");
  const secret = await setUp(owner.email); await grantStepUp({ email: owner.email, code: gen(owner.email, secret) });
  for (const days of [undefined, 5, -1, "7", { $gt: 0 }]) assert.equal((await post(o, { action: "set", on: true, days })).status, 400);
  const on = await post(o, { action: "set", on: true, days: 7 }); assert.equal(on.status, 200); assert.equal(on.required, true); assert.ok(Math.abs(new Date(on.from) - Date.now() - 7 * 86400000) < 60000);
  assert.deepEqual(on.members.filter((x) => x.ready).map((x) => x.email), [owner.email]);
  assert.equal((await company.GET(req(m, `http://localhost/api/orgs/mfa/company?orgId=${id}`))).status, 403);
  const text = JSON.stringify(await (await company.GET(req(a, `http://localhost/api/orgs/mfa/company?orgId=${id}`))).json()); assert.ok(!/secret|Encrypted|Hashed|credential|phone/i.test(text));
});

test("during the notice everyone works on; after it only those who are ready, and setting it up helps at once", async () => {
  const m = await sign(member.email); assert.ok(!(await open(m)).error);
  const seen = async (t) => (await (await sessionRoute.GET(req(t))).json()).orgs.find((x) => x.orgId === id).mfaDuty;
  assert.equal((await seen(m)).now, false);
  await policy({ required: true, from: new Date(Date.now() - 1000).toISOString(), setBy: owner.email });
  const no = await open(m); assert.equal(no.status, 403); assert.equal(no.code, "MFA_SETUP_REQUIRED"); assert.match(no.error, /Security/); assert.equal((await seen(m)).now, true);
  assert.ok(!(await open(await sign(owner.email))).error);
  const r = await (await enroll.POST(req(m, "http://localhost/api/orgs/mfa/totp/enroll", {}))).json(); assert.ok((await open(m)).error, "started is not finished"); // reachable while the company is closed
  await MFA.confirmTotp(member.email, gen(member.email, r.secret)); assert.ok(!(await open(m)).error); assert.equal(await seen(m), null);
});

test("a passkey sign-in counts, this company's own sign-in counts, another company's doesn't, also through the app hand-over", async () => {
  assert.ok((await open(await sign(plain.email))).error); assert.ok(!(await open(await sign(plain.email, { via: "passkey" }))).error);
  assert.ok(!(await open(await sign(plain.email, { via: "sso", ssoOrgId: id }))).error); assert.ok((await open(await sign(plain.email, { via: "sso", ssoOrgId: "6b2d5e3cf095187fd3841299" }))).error);
  const verifier = "v".repeat(50); const { code } = await createHandoff({ email: plain.email, challenge: challengeFor(verifier), sessionCreatedAt: new Date().toISOString(), via: "passkey" });
  assert.ok(!(await open((await exchangeHandoff({ code, verifier })).sessionToken)).error);
});

test("a company without the rule notices nothing", async () => {
  const other = await makeChatOrg("cmfb", { people: ["member"] }); emails.push(other.owner.email, other.member.email); assert.ok(!(await open(await sign(other.member.email), String(other.orgId))).error);
});

test("lost phone: signed out everywhere and starts again; not for yourself, an owner, or someone another company relies on", async () => {
  const o = await sign(owner.email), a = await sign(admin.email); const secret = await setUp(admin.email);
  assert.equal((await post(a, { action: "reset", email: member.email })).code, "STRONGER_AUTH_REQUIRED"); await grantStepUp({ email: admin.email, code: gen(admin.email, secret) });
  assert.equal((await post(a, { action: "reset", email: owner.email })).status, 403); assert.equal((await post(a, { action: "reset", email: admin.email })).status, 400); assert.equal((await post(a, { action: "reset", email: "nobody@example.com" })).status, 404); assert.equal((await post(a, { action: "reset", email: { $ne: "" } })).status, 400);
  await db.collection("org_members").insertOne({ orgId: toObjectId("6b2d5e3cf095187fd3841299"), email: member.email, role: "employee", status: "active", marker: "cmfa" });
  assert.equal((await post(a, { action: "reset", email: member.email })).status, 409); await db.collection("org_members").deleteOne({ marker: "cmfa" });
  const old = await sign(member.email); assert.equal((await post(a, { action: "reset", email: member.email })).status, 200); assert.equal((await open(old)).status, 401);
  const again = await open(await sign(member.email)); assert.equal(again.code, "MFA_SETUP_REQUIRED");
  assert.equal((await post(o, { action: "remind" })).people, 2); assert.equal((await post(o, { action: "remind" })).status, 429);
});

test("switching off opens the company for everyone again", async () => {
  const o = await sign(owner.email); assert.equal((await post(o, { action: "set", on: false })).required, false); assert.ok(!(await open(await sign(member.email))).error); assert.equal((await post(o, { action: "remind" })).status, 409); assert.equal((await post(o, { action: "zzz" })).status, 400);
});

test("a computer left open can't swap the authenticator or add a passkey; right after signing in it can", async () => {
  const t = await sign(owner.email); await age(t, 60); await db.collection("step_ups").deleteMany({ email: owner.email });
  assert.equal((await enroll.POST(req(t, "http://localhost/api/orgs/mfa/totp/enroll", {}))).status, 403); assert.equal((await passkey.POST(req(t, "http://localhost/api/orgs/passkeys/register", { step: "start" }))).status, 403);
  await age(t, 5); assert.equal((await enroll.POST(req(t, "http://localhost/api/orgs/mfa/totp/enroll", {}))).status, 200);
  assert.equal(await MFA.isMfaEnrolled(owner.email), true, "a new app that was started but not confirmed leaves the old one working");
});

test("a code signs in once, a recovery code too when used twice at the same moment, guesses to switch off are limited, passkeys stay", async () => {
  const email = plain.email; const e = await MFA.enrollTotp(email); const { recoveryCodes } = await MFA.confirmTotp(email, gen(email, e.secret)); const code = gen(email, e.secret);
  const enter = async (c) => MFA.verifyMfaPending({ token: await MFA.issueMfaPendingToken(email), code: c });
  assert.equal((await enter(code)).ok, true); const again = await enter(code); assert.equal(again.ok, false); assert.match(again.error, /already used/);
  const both = await Promise.all([enter(recoveryCodes[0]), enter(recoveryCodes[0])]); assert.equal(both.filter((r) => r.ok).length, 1);
  await db.collection("member_mfa").updateOne({ _id: email }, { $push: { passkeys: { id: "x", credentialId: "cmfa-x", name: "Laptop" } } });
  for (let i = 0; i < 4; i++) await assert.rejects(MFA.disableMfa(email, "000000"), /Incorrect/);
  await MFA.disableMfa(email, gen(email, e.secret)); const left = await db.collection("member_mfa").findOne({ _id: email }); assert.equal(left.passkeys.length, 1); assert.ok(!left.totp && !left.recoveryCodesHashed);
  await assert.rejects(MFA.disableMfa(email, "000000"), /Too many/);
});
