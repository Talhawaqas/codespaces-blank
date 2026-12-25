// test/microsoft-signin.test.mjs -- "Continue with Microsoft": the address in the token is never believed on its own.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign as rsaSign, createHash } from "node:crypto";
import { TOTP, Secret } from "otpauth";
import { NextRequest } from "next/server";
import { setup, teardown, makeChatOrg } from "./_chat-fixtures.mjs";
import { getOrgCollections, getSession } from "../src/lib/orgs.js";
import * as MFA from "../src/lib/mfa.js";
import * as MS from "../src/lib/microsoftAuth.js";
import * as start from "../src/app/api/orgs/login/microsoft/route.js";
import * as back from "../src/app/api/orgs/login/microsoft/callback/route.js";
process.env.MFA_ENCRYPTION_KEY ||= Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64");

const APP = "11111111-1111-4111-8111-111111111111", TID = "22222222-2222-4222-8222-222222222222", OID = "33333333-3333-4333-8333-333333333333", EVIL = "44444444-4444-4444-8444-444444444444";
let db, org, victim; const mails = []; const sender = async (m) => { mails.push(m); };
const claims = (more = {}) => ({ tid: TID, oid: OID, email: victim.email, ...more });
const begin = async () => { const { url, state } = await MS.startMicrosoft(); return { url: new URL(url), state }; };
const enter = async (c, more = {}) => { const { state } = await begin(); return MS.finishMicrosoft({ code: "x", state, cookieState: state, exchangeCode: async () => c, sender, ...more }); };
const digits = () => mails.at(-1).subject.match(/\d{6}/)[0];
before(async () => { await setup(); db = (await getOrgCollections()).db; org = await makeChatOrg("ms", { people: ["victim", "second"] }); victim = org.victim; });
after(async () => { const e = [victim.email, org.second.email]; await db.collection("member_mfa").deleteMany({ _id: { $in: e } }); await db.collection("mfa_pending").deleteMany({ purpose: { $in: ["microsoft", "microsoft-link"] } }); await db.collection("rate_limit_hits").deleteMany({ action: { $in: ["microsoft-code", "microsoft-login"] } }); delete process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID; delete process.env.MICROSOFT_SIGNIN_CLIENT_SECRET; await teardown(); });

test("off until it is set up", async () => {
  assert.equal(MS.microsoftOn(), false); assert.equal((await start.POST(new NextRequest("http://localhost/api/orgs/login/microsoft", { method: "POST", body: "{}" }))).status, 404);
  process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID = APP; process.env.MICROSOFT_SIGNIN_CLIENT_SECRET = "s"; const res = await start.POST(new NextRequest("http://localhost/api/orgs/login/microsoft", { method: "POST", body: "{}" }));
  assert.equal(res.status, 200); const c = res.cookies.get("inaya_ms"); assert.ok(c.httpOnly); const u = new URL((await res.json()).url); assert.equal(u.host, "login.microsoftonline.com"); assert.equal(u.searchParams.get("state"), c.value); assert.equal(u.searchParams.get("code_challenge_method"), "S256"); assert.ok(!u.search.includes("secret"));
});

test("the first time needs the code from the email; after that the Microsoft account is enough, whatever address it shows", async () => {
  const r = await enter(claims()); assert.ok(r.linkToken); assert.ok(!r.sessionToken); assert.equal(mails.at(-1).to, victim.email);
  const wrong = digits() === "000000" ? "000001" : "000000"; await assert.rejects(MS.confirmMicrosoft({ token: r.linkToken, code: wrong }), /not right/);
  const ok = await MS.confirmMicrosoft({ token: r.linkToken, code: digits() }); assert.equal((await getSession(ok.sessionToken)).email, victim.email); await assert.rejects(MS.confirmMicrosoft({ token: r.linkToken, code: digits() }), /expired/);
  const n = mails.length; const next = await enter(claims({ email: "changed@example.com" })); assert.equal((await getSession(next.sessionToken)).email, victim.email); assert.equal(mails.length, n);
});

test("a personal account with a mailbox at Microsoft itself needs no code; the same address from anywhere else does", async () => {
  const PERSONAL = "9188040d-6c67-4c5b-b112-36a304b66dad"; const email = "ms-signin-test@hotmail.com"; const oid = "00000000-0000-0000-aaaa-0123456789ab"; const n = mails.length;
  try {
    const r = await enter(claims({ tid: PERSONAL, oid, email })); assert.equal((await getSession(r.sessionToken)).email, email); assert.equal(mails.length, n);
    assert.ok((await enter(claims({ tid: EVIL, oid: oid.replace("ab", "ad"), email }))).linkToken, "an administrator elsewhere can write any address"); assert.ok((await enter(claims({ tid: PERSONAL, oid: oid.replace("ab", "ac"), email: victim.email }))).linkToken, "a mailbox somewhere else has to be proven");
  } finally { await db.collection("member_mfa").deleteMany({ _id: email }); }
});

test("a code that can't be sent says so", async () => { await assert.rejects(enter(claims({ tid: EVIL, email: "nobody-gets-this@example.com" }), { sender: async () => ({ sent: false }) }), /couldn't send/); });

test("another Microsoft tenant that writes the victim's address into its token gets nothing", async () => {
  const r = await enter(claims({ tid: EVIL, oid: EVIL })); assert.ok(r.linkToken && !r.sessionToken); for (let i = 0; i < 5; i++) await assert.rejects(MS.confirmMicrosoft({ token: r.linkToken, code: digits() === "111111" ? "222222" : "111111" }));
  await assert.rejects(MS.confirmMicrosoft({ token: r.linkToken, code: digits() }), /too often/); assert.equal(await db.collection("member_mfa").countDocuments({ "microsoft.tid": EVIL }), 0);
});

test("two-step verification still asks for its code, and a tied account stays when that is switched off", async () => {
  const e = await MFA.enrollTotp(victim.email); const gen = () => new TOTP({ issuer: "Inaya Network", label: victim.email, algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(e.secret) }).generate(); await MFA.confirmTotp(victim.email, gen());
  const r = await enter(claims()); assert.ok(r.mfaPendingToken && !r.sessionToken); await MFA.disableMfa(victim.email, gen()); assert.ok((await enter(claims())).sessionToken);
});

test("only the browser that started can finish, once; one Microsoft account belongs to one person", async () => {
  const { state } = await begin(); const go = (cookieState) => MS.finishMicrosoft({ code: "x", state, cookieState, exchangeCode: async () => claims(), sender });
  await assert.rejects(go("other")); await assert.rejects(go(undefined)); assert.ok((await go(state)).sessionToken); await assert.rejects(go(state), /already used/);
  await assert.rejects(enter(claims({ oid: "nope" }))); await assert.rejects(enter(claims({ oid: EVIL, email: "" })), /no email/);
  const res = await back.GET(new NextRequest("http://localhost/api/orgs/login/microsoft/callback?code=x&state=y")); assert.match(res.headers.get("location"), /ssoError=/);
});

test("a real token is checked: signature, app, tenant and this very sign-in", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 }); const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey; const real = globalThis.fetch; let make, verifier;
  const token = (c, key = privateKey) => { const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"); const d = `${b({ alg: "RS256", kid: "k1" })}.${b(c)}`; return `${d}.${rsaSign("RSA-SHA256", Buffer.from(d), key).toString("base64url")}`; };
  globalThis.fetch = async (url, o) => { if (String(url).includes("/discovery/")) return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", use: "sig" }] }); verifier = new URLSearchParams(o.body).get("code_verifier"); return Response.json({ id_token: make() }); };
  try {
    const run = async (change = {}, key) => { const { url, state } = await begin(); make = () => token({ iss: `https://login.microsoftonline.com/${TID}/v2.0`, aud: APP, exp: Date.now() / 1000 + 600, nonce: url.searchParams.get("nonce"), ...claims(), ...change }, key); const r = await MS.finishMicrosoft({ code: "x", state, cookieState: state, sender }); assert.equal(createHash("sha256").update(verifier).digest("base64url"), url.searchParams.get("code_challenge")); return r; };
    assert.ok((await run()).sessionToken); await assert.rejects(run({}, other), /signature/); await assert.rejects(run({ aud: EVIL }), /different application/); await assert.rejects(run({ tid: EVIL }), /different provider/); await assert.rejects(run({ nonce: "old" }), /this sign-in/); await assert.rejects(run({ exp: 1 }), /expired/); await assert.rejects(run({ tid: "common" }), /tenant/);
  } finally { globalThis.fetch = real; }
});
