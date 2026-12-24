// Earlier versions: nobody can wipe a project by saving over it, not even with a stolen access code or by saving very often.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { world, sweepPrivate } from "./world.mjs";
import * as C from "../src/client.js";
import * as K from "../src/core.js";

let db, mongo; if (process.env.TEST_MONGODB_URI) { const { createRequire } = await import("node:module"); const { MongoClient, ObjectId } = createRequire(new URL("../../inaya-network-dapp/package.json", import.meta.url))("mongodb"); mongo = await MongoClient.connect(process.env.TEST_MONGODB_URI); const d = mongo.db("inaya_code_versions_test"); db = { orgs: d.collection("organizations"), orgMembers: d.collection("org_members"), apiKeys: d.collection("api_keys"), toObjectId: (x) => new ObjectId(String(x)) }; }
const w = await world({ db }); after(async () => { await w.close(); rmSync(w.dir, { recursive: true, force: true }); if (db) { await mongo.db("inaya_code_versions_test").dropDatabase(); await mongo.close(); } });
const DAY = 86400_000, MIN = 60_000; let clock = Date.now(); const pass = (ms) => { clock += ms; world.now = clock; }; world.now = clock;
const owner = await w.person("ana@acme.test", "owner"), ben = await w.person("ben@acme.test"); const web = w.web(owner); const v0 = await C.prepareVault(); await C.switchOn(web, String(owner._id), v0);
{ const j = await C.openInvitation(w.web(ben), C.parseInvite((await C.invite(web, v0.ring, String(ben._id))).code)); await j.finish(); }
const newCode = async () => (await w.web(ben)("token.create", { scope: "write", days: 90 })).token; let token = await newCode();
const thief = async (action, body) => { const r = await fetch(`${w.url}/api`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ ...body, action }) }); const o = await r.json(); if (!r.ok) throw Object.assign(new Error(o.error), o); return o; };
const vault = async () => (await w.deps.orgs.findOne({ _id: w.orgId })).code.vault; const repo = async (id) => (await vault()).repos.find((r) => r.id === id);
const project = async (name) => { const id = await C.createProject(web, v0.ring, [], { name }); return (await C.openProjects(v0.ring, (await web("status")).repos)).find((p) => p.id === id); };
const put = async (p, bytes, call = web) => C.putObject(call, p.ring, p.id, { size: bytes.length, read: async (o, l) => new Uint8Array(bytes.subarray(o, o + l)) });
const save = async (p, packs, note, call = web) => C.writeHead(call, p.ring, p.id, await C.readHead(call, p.ring, p.id), { head: "refs/heads/main", refs: { "refs/heads/main": note }, packs });
const get = async (p, id) => { const l = []; await C.getObject(web, p.ring, p.id, { id }, (b) => { l.push(Buffer.from(b)); }); return Buffer.concat(l); };
const junk = () => `0.${randomBytes(60).toString("base64url")}`; const wipe = async (p, objects = []) => thief("commit", { repoId: p.id, expectGen: (await repo(p.id)).gen, manifest: junk(), objects });
const stored = (p) => w.files().filter((f) => f.replace(/\\/g, "/").includes(`${p.id}/o/`) && /[\\/]\d+$/.test(f)).reduce((n, f) => n + statSync(f).size, 0);
const age = () => { for (const f of w.files()) utimesSync(f, 1, 1); };
/** The numbers in the database equal what is in storage: everything kept, split in "in use" and "earlier versions only". */
const numbers = async (projects) => { const v = await vault(); const all = projects.reduce((n, p) => n + stored(p), 0); assert.equal((v.usedBytes || 0) + (v.keptBytes || 0), all, "storage count"); assert.ok(v.usedBytes >= 0 && (v.keptBytes || 0) >= 0); return { used: v.usedBytes, kept: v.keptBytes || 0 }; };
const later = async (p) => (await web("versions", { repoId: p.id })).versions;

test("a stolen write code empties the project: every version is still there and the owner goes back", async () => {
  const p = await project("shop"); const a = randomBytes(300_000), b = randomBytes(200_000); const pa = await put(p, a); await save(p, [pa], "one"); pass(5 * MIN); const pb = await put(p, b); await save(p, [pa, pb], "two"); const good = (await repo(p.id)).gen; const before = await numbers([p]);
  for (let i = 0; i < 6; i++) await wipe(p); // two saves were enough to destroy everything before
  assert.equal(stored(p), before.used); let n = await numbers([p]); assert.equal(n.used, 0); assert.equal(n.kept, before.used); await assert.rejects(C.readHead(web, p.ring, p.id), /couldn't be opened/);
  age(); await sweepPrivate(w.deps); assert.equal(stored(p), before.used, "the daily clean-up leaves it alone"); await numbers([p]);
  await assert.rejects(thief("versions", { repoId: p.id }), /Sign in on the website/); await assert.rejects(w.web(ben)("versions", { repoId: p.id }), /owner or an admin/); await assert.rejects(w.web(ben)("version.get", { repoId: p.id, gen: good }), /owner or an admin/);
  const l = await later(p); assert.ok(l.some((x) => x.gen === good)); await C.goBack(web, p.ring, p.id, good); const h = await C.readHead(web, p.ring, p.id); assert.deepEqual(h.manifest.refs, { "refs/heads/main": "two" }); assert.ok((await get(p, pa.id)).equals(a)); assert.ok((await get(p, pb.id)).equals(b)); n = await numbers([p]); assert.equal(n.used, before.used); assert.equal(n.kept, 0);
  await C.goBack(web, p.ring, p.id, good - 1); assert.deepEqual((await C.readHead(web, p.ring, p.id)).manifest.refs, { "refs/heads/main": "one" }); await C.goBack(web, p.ring, p.id, good); await numbers([p]); // going back can be undone
  await assert.rejects(web("version.get", { repoId: p.id, gen: 9999 }), /no longer kept/); await assert.rejects(web("version.get", { repoId: p.id, gen: { $gt: 0 } }), /no longer kept/); await C.deleteProject(web, p, "shop"); assert.equal(stored(p), 0); const v = await vault(); assert.equal(v.usedBytes, 0); assert.equal(v.keptBytes, 0);
});

test("the parts stay but only the list of branches is replaced: that can be undone too", async () => {
  const p = await project("refs"); const pa = await put(p, randomBytes(50_000)); await save(p, [pa], "good"); const good = (await repo(p.id)).gen; pass(3 * MIN); for (let i = 0; i < 5; i++) await wipe(p, [pa.id]); await C.goBack(web, p.ring, p.id, good); assert.deepEqual((await C.readHead(web, p.ring, p.id)).manifest.refs, { "refs/heads/main": "good" }); await C.deleteProject(web, p, "refs");
});

test("a flood of saves can't push the good version out, and the owner can still go back in the middle of it", async () => {
  const p = await project("flood"); const a = randomBytes(80_000); const pa = await put(p, a); await save(p, [pa], "good"); const good = (await repo(p.id)).gen; pass(MIN * 30); const x = await put(p, randomBytes(1000), thief); let stopped = 0;
  for (let i = 0; i < 260; i++) { pass(MIN * 3); try { await wipe(p, i % 2 ? [] : [x.id]); } catch (e) { assert.equal(e.code, "KEPT_FULL"); stopped++; await wipe(p, await objects(p)); /* a save that loses nothing is never refused */ } }
  assert.ok(stopped > 50); assert.ok((await repo(p.id)).kept.length <= 61); assert.ok((await later(p)).some((v) => v.gen === good)); await C.goBack(web, p.ring, p.id, good); assert.ok((await get(p, pa.id)).equals(a)); await numbers([p]);
  // the same, slowly: saves that lose nothing, every three minutes for days
  const now = (await repo(p.id)).gen; for (let i = 0; i < 200; i++) { pass(MIN * 3); await wipe(p, [pa.id]); } assert.ok((await later(p)).some((v) => v.gen === now), "the last good version was thinned out"); await C.goBack(web, p.ring, p.id, now); await numbers([p]); await C.deleteProject(web, p, "flood");
});
const objects = async (p) => JSON.parse(readFileSync(path.join(w.dir, (await repo(p.id)).head))).objects;

test("big uploads can't push it out either: recent versions stay, the save is refused", async () => {
  const limit = (n) => w.deps.orgs.updateOne({ _id: w.orgId }, { $set: { "code.vault.keptBytes": n } }); const p = await project("big"); const pa = await put(p, randomBytes(90_000)); await save(p, [pa], "good"); const good = (await repo(p.id)).gen; pass(MIN * 5); await limit(20 * 1024 ** 3 - 1000);
  await assert.rejects(wipe(p), (e) => e.code === "KEPT_FULL"); assert.equal((await repo(p.id)).gen, good); await save(p, [pa, await put(p, randomBytes(10))], "adding always works"); await limit(0); await sweepPrivate(w.deps); await numbers([p]); await C.deleteProject(web, p, "big");
});

test("after 30 days old versions go, their files too, and nothing else", async () => {
  const p = await project("months"); const keep = await put(p, randomBytes(40_000)); let last; const sizes = [];
  for (let i = 0; i < 12; i++) { last = randomBytes(60_000); const part = await put(p, last); await save(p, [keep, part], `v${i}`); sizes.push(part); pass(5 * DAY); age(); await sweepPrivate(w.deps); await numbers([p]); }
  const r = await repo(p.id); assert.ok(r.kept.length >= 5 && r.kept.length <= 7, `${r.kept.length} versions`); for (const k of await later(p)) assert.ok(clock - Date.parse(k.until) <= 30 * DAY);
  for (const x of sizes.slice(-6)) assert.equal((await get(p, x.id)).length, 60_000); await assert.rejects(get(p, sizes[0].id), /not found/); assert.equal((await get(p, keep.id)).length, 40_000);
  const oldest = (await later(p)).at(-1).gen; await C.goBack(web, p.ring, p.id, oldest); await numbers([p]); pass(40 * DAY); age(); await sweepPrivate(w.deps); assert.equal((await repo(p.id)).kept.length, 0); await numbers([p]); const h = await C.readHead(web, p.ring, p.id); for (const x of h.manifest.packs) await get(p, x.id); await C.deleteProject(web, p, "months");
});

test("a busy month at random: the count is right all the time and every version offered can really be opened", async () => {
  const p = await project("busy"); let packs = [await put(p, randomBytes(5000))]; await save(p, packs, "0"); let seed = 7; const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 1; i < 260; i++) {
    pass([20_000, MIN * 4, MIN * 90, DAY / 2][rnd(4)]); const k = rnd(10);
    if (k < 6) packs = [...packs, await put(p, randomBytes(200 + rnd(4000)))]; else if (k < 8) packs = [await put(p, randomBytes(3000 + rnd(9000)))]; else if (k === 8) { const l = await later(p); if (l.length) { await C.goBack(web, p.ring, p.id, l[rnd(l.length)].gen); packs = (await C.readHead(web, p.ring, p.id)).manifest.packs; continue; } } else { age(); await sweepPrivate(w.deps); }
    await save(p, packs, String(i)); if (i % 20 === 0) await numbers([p]);
  }
  await numbers([p]); const l = await later(p); assert.ok(l.length > 5); for (const x of l) { const m = await K.openJson(p.ring, p.id, "manifest", x.gen, (await web("version.get", { repoId: p.id, gen: x.gen })).manifest); for (const o of m.packs) assert.equal((await get(p, o.id)).length, o.size, `version ${x.gen}`); }
  await C.deleteProject(web, p, "busy"); const v = await vault(); assert.equal(v.usedBytes, 0); assert.equal(v.keptBytes, 0);
});

test("a wrong storage number corrects itself, and an unreadable record never causes a deletion", async () => {
  const p = await project("count"); const pa = await put(p, randomBytes(70_000)); await save(p, [pa], "x"); await w.deps.orgs.updateOne({ _id: w.orgId }, { $inc: { "code.vault.usedBytes": 123456 } }); await sweepPrivate(w.deps); await numbers([p]);
  const f = path.join(w.dir, (await repo(p.id)).head); const was = readFileSync(f); rmSync(f); age(); const err = console.error; console.error = () => {}; try { await sweepPrivate(w.deps); } finally { console.error = err; } writeFileSync(f, was); assert.equal((await get(p, pa.id)).length, 70_000); await C.readHead(web, p.ring, p.id);
});

test("a project saved before this existed: its first saves after the update are protected as well", async () => {
  token = await newCode(); const p = await project("legacy"); const pa = await put(p, randomBytes(30_000)), pb = await put(p, randomBytes(20_000)); await save(p, [pa], "1"); await save(p, [pb], "2"); await w.deps.orgs.updateOne({ _id: w.orgId, "code.vault.repos.id": p.id }, { $set: { "code.vault.repos.$.kept": [] } }); const good = (await repo(p.id)).gen;
  for (let i = 0; i < 4; i++) await wipe(p); await C.goBack(web, p.ring, p.id, good); assert.equal((await get(p, pb.id)).length, 20_000); await sweepPrivate(w.deps);
  const v = await vault(); const all = w.files().filter((f) => /[\\/]o[\\/][0-9a-f]{32}[\\/]\d+$/.test(f)).reduce((n, f) => n + statSync(f).size, 0); assert.equal(v.usedBytes + (v.keptBytes || 0), all);
});
