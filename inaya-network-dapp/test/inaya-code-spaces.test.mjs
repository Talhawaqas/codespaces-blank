// test/inaya-code-spaces.test.mjs -- the dApp version of Inaya Code on a real MongoDB: signing in, spaces, people, the
// free limit, paid storage and the wall between this and Business OS. Run with TEST_MONGODB_URI (a throwaway database).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { ethers } from "ethers";
import { MongoClient, ObjectId } from "mongodb";
import * as S from "../src/lib/code/private/spaces.js";
import * as P from "../src/lib/code/private/plans.js";
import * as L from "../src/lib/code/private/levels.js";
import { handlePrivate, sweepPrivate, tokenAuth } from "../src/lib/code/private/server.js";
import { folderStore } from "../src/lib/code/private/store.js";
import { walletMessage } from "../src/lib/code/private/walletMessage.js";
import * as C from "../src/lib/code/private/client.js";

const uri = process.env.TEST_MONGODB_URI; const go = (n, f) => test(n, { skip: !uri && "TEST_MONGODB_URI is not set" }, f);
const site = "https://www.inayanetwork.com"; const run = randomBytes(4).toString("hex"); const mail = (n) => `${n}-${run}@example.test`; let mongo, c, store, clock = 0, invoice = 0; const told = []; const ids = [];
const deps = () => S.spaceDeps({ ...c, store, now: () => new Date(Date.now() + clock), sales: { open: async () => ({ number: `T-${run}-${++invoice}`, payLink: "https://link.payoneer.com/x" }), tell: async (x) => told.push(x) } });
const as = (who, id) => async (action, body = {}) => handlePrivate(await S.enter(who, id, c), { ...body, action }, await deps());
const make = async (who, name) => { const s = await S.createSpace(who, name, c); ids.push(s.id); return s.id; };
before(async () => { if (!uri) return; mongo = await MongoClient.connect(uri); const db = mongo.db(new URL(uri).pathname.slice(1) || "inaya_test"); const col = (n) => db.collection(n); c = { meta: col("_meta"), activity: col("rate_limit_hits"), magicLinks: col("magic_links"), sessions: col("sessions"), apiKeys: col("api_keys"), orgs: col("orgs"), toObjectId: (x) => new ObjectId(x) }; store = folderStore(mkdtempSync(join(tmpdir(), "inaya-spaces-")), "http://x"); await c.apiKeys.createIndex({ tokenHash: 1 }, { unique: true }); });
after(async () => { if (!uri) return; await c.meta.deleteMany({ _id: { $in: ids.map((x) => new ObjectId(x)) } }); await c.apiKeys.deleteMany({ orgId: { $in: ids.map((x) => new ObjectId(x)) } }); await c.sessions.deleteMany({ who: new RegExp(run) }); await c.magicLinks.deleteMany({ who: new RegExp(run) }); await mongo.close(); });

go("an email link works once, and only for Inaya Code", async () => {
  await assert.rejects(S.newLink("not an address", c), /Enter an email/); await assert.rejects(S.newLink("0x" + "a".repeat(40), c), /Enter an email/);
  const t = await S.newLink(` ${mail("Sara").toUpperCase()} `, c); const [one, two] = await Promise.allSettled([S.useLink(t, c), S.useLink(t, c)]); const ok = [one, two].filter((x) => x.status === "fulfilled"); assert.equal(ok.length, 1, "two people at the same moment"); const { who, token } = ok[0].value;
  assert.equal(who, `email:${mail("sara")}`); assert.equal(await S.sessionOf(token, c), who); await assert.rejects(S.useLink(t, c), /already used/); assert.equal(await S.sessionOf("x".repeat(43), c), null);
  // Business OS looks sessions and links up by the plain hash of the token. Ours can't be found that way, and carry no email.
  const { hashToken } = await import("../src/lib/orgs.js"); for (const col of [c.sessions, c.magicLinks]) assert.equal(await col.countDocuments({ tokenHash: { $in: [hashToken(token), hashToken(t)] } }), 0); const row = await c.sessions.findOne({ who }); assert.equal(row.email, undefined); assert.ok(row.expiresAt instanceof Date); assert.ok(!JSON.stringify(row).includes(token));
  // ...and a Business OS session or link is nothing here.
  const theirs = randomBytes(32).toString("base64url"); await c.sessions.insertOne({ tokenHash: hashToken(theirs), email: mail("boss"), who: `email:${mail("boss")}`, expiresAt: new Date(Date.now() + 1e6) }); assert.equal(await S.sessionOf(theirs, c), null);
  const old = await S.newLink(mail("late"), c); await c.magicLinks.updateOne({ who: `email:${mail("late")}` }, { $set: { expiresAt: new Date(Date.now() - 1000) } }); await assert.rejects(S.useLink(old, c), /expired/); await S.signOut(token, c); assert.equal(await S.sessionOf(token, c), null);
});

go("a wallet signs in with its own signature, for this site, within ten minutes", async () => {
  const w = ethers.Wallet.createRandom(); const at = Date.now(); const signature = await w.signMessage(walletMessage(w.address, at, site)); const s = await S.walletLogin({ address: w.address, issuedAt: at, signature }, site, c); assert.equal(s.who, `wallet:${w.address.toLowerCase()}`); await S.signOut(s.token, c);
  const other = ethers.Wallet.createRandom(); await assert.rejects(S.walletLogin({ address: other.address, issuedAt: at, signature }, site, c), /doesn't belong/); await assert.rejects(S.walletLogin({ address: w.address, issuedAt: at, signature }, "https://evil.example", c), /doesn't belong/); await assert.rejects(S.walletLogin({ address: w.address, issuedAt: at + 1, signature }, site, c), /doesn't belong/);
  const past = at - 11 * 60_000; await assert.rejects(S.walletLogin({ address: w.address, issuedAt: past, signature: await w.signMessage(walletMessage(w.address, past, site)) }, site, c), /too old/); await assert.rejects(S.walletLogin({ address: { $ne: 1 }, issuedAt: at, signature }, site, c), /not valid/);
});

go("a whole team: own space, invite, remove, delete; others and Business OS see nothing", async () => {
  const sara = `email:${mail("sara2")}`, ali = `wallet:${ethers.Wallet.createRandom().address.toLowerCase()}`, eve = `email:${mail("eve")}`;
  const both = await Promise.allSettled([make(sara, "Sara's  <b>projects"), make(sara, "Twice")]); assert.equal(both.filter((x) => x.status === "fulfilled").length, 1); const id = both.find((x) => x.status === "fulfilled").value; await assert.rejects(S.createSpace(sara, "Again", c), /already have/); assert.equal(await c.orgs.countDocuments({ _id: new ObjectId(id) }), 0);
  await assert.rejects(S.enter(eve, id, c), /not found/); for (const bad of ["", "zz", null, { $ne: 1 }]) await assert.rejects(S.enter(sara, bad, c), /not found/);
  const web = as(sara, id); const v = await C.prepareVault(); let st = await web("status"); assert.equal(st.enabled, false); await C.switchOn(web, st.memberId, v); st = await web("status"); assert.equal(st.storage.limitBytes, 1024 ** 3); const project = await C.createProject(web, v.ring, [], { name: "app" });
  await S.addPerson(await S.enter(sara, id, c), labelUpper(ali), c); await assert.rejects(S.addPerson(await S.enter(sara, id, c), S.labelOf(ali), c), /already here/); await assert.rejects(S.addPerson(await S.enter(ali, id, c), eve.slice(6), c), /Only the owner/); await assert.rejects(S.addPerson(await S.enter(sara, id, c), "bob", c), /Enter an email address, or/);
  const aliWeb = as(ali, id); const person = (await web("status")).people.find((p) => p.email === S.labelOf(ali)); const inv = await C.invite(web, v.ring, person.memberId); const j = await C.openInvitation(aliWeb, C.parseInvite(inv.code)); await j.finish(); const seen = await aliWeb("status"); assert.equal(seen.canManage, false); assert.equal((await C.openProjects(await C.unlock(seen, j), seen.repos))[0].name, "app"); await assert.rejects(aliWeb("repo.delete", { repoId: project, confirm: project }), /owner/); await assert.rejects(aliWeb("plan.order", { plan: "1tb", interval: "year" }), /owner/);
  const { token } = await aliWeb("token.create", { scope: "write", days: 30, label: "x" }); assert.equal((await tokenAuth(token, await deps())).email, S.labelOf(ali)); const business = { ...(await deps()), orgMembers: mongo.db().collection("org_members") }; assert.equal(await tokenAuth(token, business), null, "Business OS must not accept it");
  await assert.rejects(S.removePerson(await S.enter(sara, id, c), (await web("status")).memberId, c), /yourself/); await S.removePerson(await S.enter(sara, id, c), person.memberId, c); assert.equal(await tokenAuth(token, await deps()), null); await assert.rejects(S.enter(ali, id, c), /not found/); assert.deepEqual(await S.listSpaces(ali, c), []); st = await web("status"); assert.equal(st.leavers, 1); assert.ok(!JSON.stringify(await c.meta.findOne({ _id: new ObjectId(id) })).includes(ali), "a removed person's address is not kept");
  const n = await C.rotate(web, v.ring); assert.equal((await web("status")).leavers, 0); const p = (await C.openProjects(n.ring, (await web("status")).repos))[0]; assert.deepEqual(await C.deleteProject(web, p, "app"), { deleted: true, cleaned: true }); clock = 3 * 3600_000; await sweepPrivate(await deps()); clock = 0; const left = (await c.meta.findOne({ _id: new ObjectId(id) })).code.vault; assert.deepEqual([left.repos, left.trash], [[], []]);
});
const labelUpper = (w) => `  ${S.labelOf(w).toUpperCase().replace("0X", "0x")} `;

go("free storage stops at 1 GB, and nobody can start endless uploads", async () => {
  const who = `email:${mail("big")}`; const id = await make(who, "Big"); const web = as(who, id); const v = await C.prepareVault(); await C.switchOn(web, (await web("status")).memberId, v); const repoId = await C.createProject(web, v.ring, [], { name: "app" }); const GB = 1024 ** 3; const parts = Math.ceil(GB / 8388608);
  await assert.rejects(web("obj.start", { repoId, size: GB + 1e6, parts: parts + 1 }), /full/); for (let i = 0; i < 3; i++) await web("obj.start", { repoId, size: GB, parts }); await assert.rejects(web("obj.start", { repoId, size: 1000, parts: 1 }), /lot of uploads/);
});

go("paid storage: order, payment received, extending, ending, reminder", async () => {
  assert.deepEqual(P.STORAGE_PLANS.map((p) => [P.priceOf(p, "month").amount, P.priceOf(p, "month").months, P.priceOf(p, "year").amount]), [[27, 3, 90], [29, 1, 290], [59, 1, 590], [279, 1, 2790], [549, 1, 5490]]);
  const who = `email:${mail("buyer")}`; const id = await make(who, "Buyer"); const web = as(who, id); await assert.rejects(web("plan.order", { plan: "1tb", interval: "year" }), /Switch on/); const v = await C.prepareVault(); await C.switchOn(web, (await web("status")).memberId, v); const books = [{ kind: "dapp", orgs: (await deps()).orgs }];
  await assert.rejects(web("plan.order", { plan: "9tb", interval: "year" }), /Choose a storage/); const a = (await web("plan.order", { plan: "500gb", interval: "month" })).order; const b = (await web("plan.order", { plan: "1tb", interval: "year", amount: 1, limitBytes: 1e15 })).order; assert.deepEqual([b.amount, b.fee], [602, 12], "a year of 1 TB plus the yearly maintenance"); assert.equal(told.length, 2); let st = await web("status"); assert.equal(st.order.number, b.number); assert.equal(st.storage.limitBytes, 1024 ** 3, "an order alone opens nothing");
  assert.equal((await P.closeOrder(books, { number: a.number, paid: true })).status, 404, "the replaced order is closed"); const list = (await P.listOrders(books)).filter((o) => o.number.includes(run)); assert.deepEqual(list.map((o) => o.status), ["waiting", "cancelled"]); assert.equal(list[0].by, mail("buyer"));
  const [x, y] = await Promise.all([1, 2].map(() => P.closeOrder(books, { number: b.number, paid: true, reference: "PAY-1" }, new Date("2027-01-31T10:00:00Z")))); assert.equal([x, y].filter((r) => r.ok).length, 1, "pressing twice pays once"); assert.equal((x.ok ? x : y).paidUntil, "2028-01-31T10:00:00.000Z");
  const T = P.STORAGE_PLANS.find((p) => p.id === "1tb"); const Ten = P.STORAGE_PLANS.find((p) => p.id === "10tb"); const paid = { id: "1tb", paidUntil: "2027-03-01T00:00:00.000Z", feeUntil: "2028-01-01T00:00:00.000Z", feePaid: 12 }; const day = new Date("2027-02-01T00:00:00Z");
  assert.equal(P.quote(T, "month", paid, day).amount, 59, "maintenance is paid once a year, not every month"); assert.equal(P.quote(Ten, "month", paid, day).fee, 36, "a bigger plan inside the year: only the difference"); assert.equal(P.quote(T, "month", { ...paid, feeUntil: "2027-03-01T00:00:00.000Z" }, day).fee, 12, "due again after a year"); assert.deepEqual((await web("status")).prices.map((x) => x.year.fee), [0, 0, 12, 12, 36]);
  const c2 = (await web("plan.order", { plan: "1tb", interval: "month" })).order; assert.equal(c2.amount, 71); assert.equal((await P.closeOrder(books, { number: c2.number, paid: true }, new Date("2027-02-01T00:00:00Z"))).paidUntil, "2028-02-29T10:00:00.000Z", "paid early: nothing lost, and a short month doesn't skip one"); assert.equal((await web("status")).storage.limitBytes, 1024 ** 4);
  const due = await P.dueReminders(books, new Date("2028-02-25T00:00:00Z")); assert.equal(due.filter((d) => d.to === mail("buyer")).length, 1); assert.equal((await P.dueReminders(books, new Date("2028-02-26T00:00:00Z"))).filter((d) => d.to === mail("buyer")).length, 0);
  clock = +new Date("2028-03-05T00:00:00Z") - Date.now(); assert.equal((await web("status")).plan.active, true, "a week of grace"); clock = +new Date("2028-03-09T00:00:00Z") - Date.now(); st = await web("status"); clock = 0; assert.equal(st.plan.active, false); assert.equal(st.storage.limitBytes, 1024 ** 3);
});

test("Team and DevOps cost the same on the dApp as the add-ons of Business OS", () => {
  const row = (key) => { const line = readFileSync(new URL("../src/lib/addOns.js", import.meta.url), "utf8").split("\n").find((l) => l.trim().startsWith(`${key}: {`)); return { usd: Number(/usd: (\d+)/.exec(line)[1]), max: Number(/max: (\d+)/.exec(line)?.[1]) }; };
  assert.deepEqual(L.PACKS.map((p) => [p.USD, p.dev]), [[row("codeTeam").usd, row("codeTeamDevs").usd], [row("codeDevops").usd, row("codeDevopsDevs").usd]]); assert.equal(L.MAX_EXTRA, row("codeTeamDevs").max);
});
