// Sign-ins: the audit log, the new-device email, ending sign-ins, signing a colleague out, and the company's number of days.
import test from "node:test"; import assert from "node:assert/strict"; import { randomUUID } from "node:crypto"; import { ObjectId } from "mongodb";
import { getOrgCollections, createSession, getSession, hashToken } from "../src/lib/orgs.js"; import mongoClientPromise from "../src/lib/mongodb.js"; import * as S from "../src/lib/signIns.js"; import { companyMfaGate, clearCompanyMfaCache } from "../src/lib/companyMfa.js";
const c = await getOrgCollections(); const org = new ObjectId(); const u = randomUUID().slice(0, 6); const m = (role, n = role) => ({ orgId: org, email: `${n}-${u}@t.test`, role, status: "active" }); const owner = m("owner"), admin = m("admin"), staff = m("member");
const mails = []; const realFetch = globalThis.fetch; process.env.RESEND_API_KEY = "re_test"; globalThis.fetch = async (url, o) => { if (String(url).includes("api.resend.com")) { mails.push(JSON.parse(o.body)); return new Response(JSON.stringify({ id: "x" }), { status: 200 }); } return realFetch(url, o); };
await c.orgs.insertOne({ _id: org, name: "Sign-in Co", plan: "business", ownerEmail: owner.email }); await c.orgMembers.insertMany([owner, admin, staff]); const who = (x) => ({ orgId: String(org), membership: x, actorEmail: x.email });
test.after(async () => { for (const k of ["orgMembers", "orgActivity", "auditChainEntries", "auditChainHeads"]) await c[k]?.deleteMany({ orgId: org }); await c.orgs.deleteOne({ _id: org }); for (const e of [owner, admin, staff]) { await c.sessions.deleteMany({ email: e.email }); await c.db.collection("calendar_records").deleteMany({ kind: "sign_in_device", email: e.email }); } await (await mongoClientPromise).close(); });
const UA = { win: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36", phone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1", edge: "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/143.0 Safari/537.36 Edg/143.0", android: "Mozilla/5.0 (Linux; Android 15; SM-S921B) AppleWebKit/537.36 SamsungBrowser/28.0 Chrome/130 Mobile Safari/537.36" };
test("the device is described in plain words, without versions", () => { assert.deepEqual([UA.win, UA.phone, UA.edge, UA.android, "okhttp/4.9 Android", ""].map(S.deviceLabel), ["Chrome on Windows", "Safari on iPhone", "Edge on Windows", "Samsung Internet on Android", "Inaya app on Android", null]); });
test("only a new device or country sends an email; every sign-in is in the audit log", async () => {
  const go = (device, country, extra = {}) => S.recordSignIn({ email: staff.email, device, country, ...extra });
  assert.equal((await go("Chrome on Windows", "PK")).fresh, false, "the first ever"); assert.equal((await go("Chrome on Windows", "PK")).fresh, false); assert.equal(mails.length, 0);
  assert.equal((await go("Safari on iPhone", "PK")).fresh, true); assert.equal(mails.length, 1); assert.match(mails[0].subject, /New sign-in/); assert.match(mails[0].text, /Safari on iPhone in Pakistan/); assert.equal([].concat(mails[0].to)[0], staff.email);
  assert.equal((await go("Safari on iPhone", "PK")).fresh, false); assert.equal((await go("Chrome on Windows", "BG")).fresh, true); assert.equal(mails.length, 2);
  await go("Inaya desktop app on Mac", "PK", { quiet: true }); assert.equal(mails.length, 2, "moving into our own app is no alarm"); await go(null, null); assert.equal(mails.length, 2);
  const log = await S.companySignIns(who(owner)); assert.equal(log.log.length, 7); assert.equal(log.log.filter((l) => l.action === "SIGNED_IN_NEW_DEVICE").length, 3); assert.equal((await S.companySignIns(who(staff))).status, 403);
  assert.ok(!JSON.stringify(await c.orgActivity.find({ orgId: org }).toArray()).match(/Mozilla|\d+\.\d+\.\d+\.\d+/), "no browser line, no IP address");
});
test("people end their own sign-ins; only the owner or an admin ends a colleague's, never an owner's by an admin", async () => {
  const t = []; for (let i = 0; i < 3; i++) t.push((await createSession(staff.email)).sessionToken); const s = await getSession(t[0]); const other = await getSession((await createSession(admin.email)).sessionToken);
  let l = await S.mySignIns({ session: s }); assert.equal(l.signIns.length, 3); assert.equal(l.signIns.filter((x) => x.current).length, 1);
  assert.equal((await S.endMySignIns({ session: other, id: l.signIns[0].id })).ended, 0, "not somebody else's"); assert.equal((await S.endMySignIns({ session: s })).ended, 2); assert.equal(await getSession(t[1]), null); assert.ok(await getSession(t[0]));
  assert.equal((await S.signOutColleague({ ...who(staff), email: admin.email })).status, 403); assert.equal((await S.signOutColleague({ ...who(admin), email: owner.email })).status, 403); assert.equal((await S.signOutColleague({ ...who(admin), email: "x@else.test" })).status, 404);
  assert.equal((await S.signOutColleague({ ...who(admin), email: staff.email })).ended, 1); assert.equal(await getSession(t[0]), null);
});
test("the owner chooses the number of days; an older sign-in ends", async () => {
  assert.equal((await S.setSessionDays({ ...who(admin), days: 1 })).status, 403); assert.equal((await S.setSessionDays({ ...who(owner), days: 3 })).status, 400); assert.equal((await S.setSessionDays({ ...who(owner), days: 7 })).days, 7);
  const tok = (await createSession(staff.email)).sessionToken; assert.equal(await companyMfaGate({ orgId: String(org), session: await getSession(tok) }), null);
  await c.sessions.updateOne({ tokenHash: hashToken(tok) }, { $set: { createdAt: new Date(Date.now() - 8 * 86400000).toISOString() } }); const g = await companyMfaGate({ orgId: String(org), session: await getSession(tok) }); assert.equal(g.status, 401); assert.equal(g.code, "SIGN_IN_AGAIN"); assert.equal(await getSession(tok), null);
  await S.setSessionDays({ ...who(owner), days: 30 }); clearCompanyMfaCache(); assert.equal((await c.orgs.findOne({ _id: org })).sessionDays, undefined);
});
