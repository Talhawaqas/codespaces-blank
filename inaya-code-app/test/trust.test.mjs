// Signing keys: who saved what, and what happens when our server, a member or a thief tries to cheat.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
process.env.INAYA_CODE_SIGNING = "on";
const { world } = await import("./world.mjs"); const C = await import("../src/client.js"); const K = await import("../src/core.js"); const T = await import("../src/trust.js");
let db, mongo; if (process.env.TEST_MONGODB_URI) { const { createRequire } = await import("node:module"); const { MongoClient, ObjectId } = createRequire(new URL("../../inaya-network-dapp/package.json", import.meta.url))("mongodb"); mongo = await MongoClient.connect(process.env.TEST_MONGODB_URI); const d = mongo.db("inaya_test"); db = { orgs: d.collection("orgs"), orgMembers: d.collection("org_members"), apiKeys: d.collection("api_keys"), toObjectId: (x) => new ObjectId(x) }; }
const worlds = []; after(async () => { for (const w of worlds) { await w.close(); if (db) { await db.orgs.deleteOne({ _id: w.orgId }); await db.orgMembers.deleteMany({ orgId: w.orgId }); await db.apiKeys.deleteMany({ orgId: w.orgId }); } } await mongo?.close(); });
const PASS = "a long backup password 1"; let w, ana, ben, ring, repoId;

const open = async (p) => { const s = await p.call("status"); p.ring = await C.unlock(s, p); p.signer = await T.mySigner(p.call, p.ring, s, p.identity, { make: true }); const t = await p.call("trust.get"); const v = await T.verifyTrust(p.ring, t, p.pin || (p.root ? { root: p.root } : {})); if (v) p.pin = v.pin; return { s, t, v, project: (await C.openProjects(p.ring, s.repos))[0] }; };
const review = async (p, yes = []) => { const { t, v } = await open(p); const r = await T.reviewTrust(p.ring, t, v); const change = { ...r.safe }; for (const [k, to] of [["keys", "add"], ["managers", "managers"], ["unmanagers", "unmanagers"]]) if (yes.includes(k)) change[to] = [...(change[to] || []), ...r.ask[k]]; if (Object.values(change).some((l) => l.length)) await T.changeTrust(p.call, p.ring, p.signer, v, change); return { r, ...(await open(p)) }; };
const join = async (email, by) => { const m = await w.person(email); const call = w.web(m); const { code } = await C.invite(by.call, by.ring, String(m._id), by.pin?.root); const i = await C.openInvitation(call, C.parseInvite(code)); await i.finish(); return { id: String(m._id), m, call, identity: i.identity, ring: i.ring, root: i.root }; };
const save = async (p, refs) => { const { project, v } = await open(p); const h = await C.readHead(p.call, project.ring, project.id, undefined, v); return C.writeHead(p.call, project.ring, project.id, h, { head: "refs/heads/main", refs, packs: h.manifest.packs }, p.signer && { id: p.id, signer: p.signer }); };
const look = async (p) => { const { project, v } = await open(p); return C.readHead(p.call, project.ring, project.id, undefined, v); };
const vault = async () => (await w.deps.orgs.findOne({ _id: w.orgId })).code.vault; const put = async (x) => w.deps.orgs.updateOne({ _id: w.orgId }, { $set: { "code.vault": x } });
const oid = (n) => String(n).repeat(40);

beforeEach(async () => {
  w = await world({ db }); worlds.push(w); const m = await w.person("ana@acme.test", "owner"); const v = await C.prepareVault(); ana = { id: String(m._id), m, call: w.web(m), identity: v.identity, ring: v.ring, recovery: v.recovery };
  await C.switchOn(ana.call, ana.id, v); ring = v.ring; repoId = await C.createProject(ana.call, ring, [], { name: "falcon" });
  const s = await ana.call("status"); ana.signer = await T.mySigner(ana.call, ring, s, ana.identity, { make: true }); await T.startTrust(ana.call, ring, s, ana.signer); await open(ana);
  ben = await join("ben@acme.test", ana); await open(ben); await review(ana);
});

test("a save shows who made it, and the new person knew the first key from the invite, not from us", async () => {
  assert.equal(ben.root, ana.signer.pub); await save(ben, { "refs/heads/main": oid(1) }); const h = await look(ana); assert.deepEqual([h.saved.state, h.saved.by], ["signed", ben.id]);
  const code = await T.checkCode(repoId, h.gen, h.hash); assert.match(code, /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/); const b = await look(ben); assert.equal(await T.checkCode(repoId, b.gen, b.hash), code);
  assert.ok(!(await w.everything()).includes(Buffer.from(ben.signer.priv)) && !(await w.everything()).includes(Buffer.from(ana.signer.priv)), "a signing key reached the server");
});
test("a member with the company key can't save under a colleague's name", async () => {
  await save(ana, { "refs/heads/main": oid(1) }); const id = ben.id; ben.id = ana.id; await save(ben, { "refs/heads/main": oid(2) }); ben.id = id;
  await assert.rejects(look(ana), (e) => e.code === "BAD_SIGNATURE"); const { project } = await open(ana); const v = (await ana.call("versions", { repoId })).versions; // and the good version comes back
  await C.goBack(ana.call, project.ring, repoId, v[0].gen, { id: ana.id, signer: ana.signer }); assert.equal((await look(ben)).manifest.refs["refs/heads/main"], oid(1));
  const real = ben.signer; const h = await look(ben); await C.writeHead(ben.call, project.ring, repoId, h, { head: "refs/heads/main", refs: { "refs/heads/main": oid(3) }, packs: [] }, { id: ana.id, signer: await K.newSigner() }); assert.equal((await look(ana)).saved.state, "unknown", "a made-up key proves nothing");
  const h2 = await look(ben); await C.writeHead(ben.call, project.ring, repoId, h2, { head: "refs/heads/main", refs: { "refs/heads/main": oid(4) }, packs: [] }, { id: ana.id, signer: { pub: ana.signer.pub, priv: real.priv } }); await assert.rejects(look(ana), (e) => e.code === "BAD_SIGNATURE");
});
test("our server can't swap a key, add a manager, go back to an old list or hide the lists", async () => {
  const good = await vault(); const evil = await K.newSigner(); const tries = {
    "swapped key in the list": (x) => { const p = JSON.parse(x.trust.people.body); p.list.find((y) => y[0] === ben.id)[1] = evil.pub; x.trust.people.body = JSON.stringify(p); },
    "own list signed with its own key": async (x) => { const p = JSON.parse(x.trust.people.body); p.n++; p.list.find((y) => y[0] === ben.id)[1] = evil.pub; const body = JSON.stringify(p); x.trust.people = { body, by: evil.pub, sig: await K.signText(evil, "people", body) }; },
    "own manager": async (x) => { const o = JSON.parse(x.trust.chain[0].body); const body = JSON.stringify({ ...o, n: 1, prev: await K.sha256Hex(x.trust.chain[0].body), list: [...o.list, ["evil", evil.pub]] }); x.trust.chain.push({ body, by: evil.pub, sig: await K.signText(evil, "managers", body) }); },
    "new first key": async (x) => { const o = JSON.parse(x.trust.chain[0].body); const body = JSON.stringify({ ...o, list: [[ana.id, evil.pub], ["recovery", evil.pub]] }); x.trust.chain = [{ body, by: evil.pub, sig: await K.signText(evil, "managers", body) }]; },
    "lists gone": (x) => { delete x.trust; }, "a signature for another kind of list": (x) => { x.trust.people = { ...x.trust.chain[0] }; },
  };
  for (const [name, change] of Object.entries(tries)) for (const who of [ana, ben]) { const x = structuredClone(good); await change(x); await put(x); await assert.rejects(open(who), (e) => e.code === "TRUST_BROKEN", name); }
  // a computer that has never seen this company: without the company mark a new first key is refused as well
  const x = structuredClone(good); await tries["new first key"](x); await put(x); await assert.rejects(open({ ...ben, pin: null, root: null }), (e) => e.code === "TRUST_BROKEN");
  await put(good); const old = structuredClone(good); const cy = await join("cy@acme.test", ana); await open(cy); await review(ana); await put({ ...(await vault()), trust: old.trust }); await assert.rejects(open(ana), (e) => e.code === "TRUST_BROKEN", "an older list");
});
test("only managers can change the lists, and someone who is no longer a manager can't", async () => {
  const { v } = await open(ben); await assert.rejects(T.changeTrust(ben.call, ben.ring, ben.signer, v, { managers: [{ id: ben.id, pub: ben.signer.pub }] }), /owner or an admin/);
  await w.deps.orgMembers.updateOne({ _id: ben.m._id }, { $set: { role: "admin" } }); await assert.rejects(T.changeTrust(ben.call, ben.ring, ben.signer, v, { managers: [{ id: ben.id, pub: ben.signer.pub }] }), /not valid/, "the role alone is not enough: a manager must sign");
  let r = await review(ana); assert.deepEqual(r.r.ask.managers.map((x) => x.name), ["ben@acme.test"]); assert.ok(!r.v.managers.has(ben.id), "never by itself"); r = await review(ana, ["managers"]); assert.ok(r.v.managers.has(ben.id));
  const mine = await open(ben); await w.deps.orgMembers.updateOne({ _id: ben.m._id }, { $set: { role: "member" } }); await review(ana, ["unmanagers"]); await w.deps.orgMembers.updateOne({ _id: ben.m._id }, { $set: { role: "admin" } });
  await assert.rejects(T.changeTrust(ben.call, ben.ring, ben.signer, { ...(await open(ben)).v }, { add: [] , left: [{ id: ana.id }] }), /not valid/); assert.ok(mine.v.managers.has(ben.id));
});
test("a replaced signing key is never accepted without a person's yes", async () => {
  await save(ben, { "refs/heads/main": oid(1) }); const { code } = await C.invite(ana.call, ana.ring, ben.id, ana.pin.root); const i = await C.openInvitation(ben.call, C.parseInvite(code)); await i.finish(); const again = { ...ben, identity: i.identity, ring: i.ring, pin: null }; await open(again); assert.notEqual(again.signer.pub, ben.signer.pub);
  await save(again, { "refs/heads/main": oid(5) }); assert.equal((await look(ana)).saved.state, "unknown", "not confirmed yet, but nobody is locked out");
  let r = await review(ana); assert.deepEqual(r.r.ask.keys.map((x) => x.id), [ben.id]); assert.equal(r.v.people.get(ben.id).pub, ben.signer.pub); r = await review(ana, ["keys"]); assert.equal(r.v.people.get(ben.id).pub, again.signer.pub); assert.equal((await look(ana)).saved.state, "signed");
  await save(again, { "refs/heads/main": oid(2) }); assert.equal((await look(ana)).saved.state, "signed");
});
test("a stolen access code can't make or replace a signing key", async () => {
  const { token } = await ben.call("token.create", { scope: "write", days: 30, label: "x" }); const s = await K.newSigner();
  const r = await fetch(`${w.url}/api/orgs/code/private`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ action: "signer.set", signer: { pub: s.pub, tag: await K.tagPub(ring, "sign:x", s.pub), box: await K.sealSigner(ben.identity.pub, ring.vaultId, s) } }) }); assert.equal(r.status, 403);
  await assert.rejects(ben.call("signer.set", { signer: { pub: s.pub, tag: await K.tagPub(ring, "sign:x", s.pub), box: await K.sealSigner(ben.identity.pub, ring.vaultId, s) } }), (e) => e.code === "HAS_SIGNER");
});
test("someone leaves and the company key changes: old saves stay readable, new people can still join", async () => {
  await save(ben, { "refs/heads/main": oid(1) }); await w.deps.orgMembers.updateOne({ _id: ben.m._id }, { $set: { status: "removed" } }); const { ring: next } = await C.rotate(ana.call, ana.ring); ana.ring = next; const r = await review(ana); assert.ok(r.v.people.get(ben.id).left);
  const h = await look(ana); assert.deepEqual([h.saved.state, h.saved.left], ["signed", true]); const dan = await join("dan@acme.test", ana); await open(dan); const x = await review(ana); assert.ok(x.v.people.has(dan.id)); assert.ok((await open({ ...dan, pin: null, root: null })).v, "the marks were made again with the new key");
});
test("every manager's key is lost: the company recovery file puts the owner back", async () => {
  await save(ana, { "refs/heads/main": oid(1) }); const file = await C.openBackup(await C.makeBackup({ role: "recovery", identity: ana.recovery, ring }, PASS), PASS); const r = await C.recover(ana.call, file); await r.finish();
  const back = { ...ana, identity: r.identity, ring: r.ring, pin: null }; const s = await back.call("status"); back.signer = await T.mySigner(back.call, back.ring, s, back.identity, { make: true }); await T.recoverTrust(back.call, back.ring, s, r.recovery, back.signer, {});
  const { v } = await open(back); assert.equal(v.managers.get(ana.id), back.signer.pub); await save(back, { "refs/heads/main": oid(2) }); const h = await look(ben); assert.deepEqual([h.saved.state, h.saved.by], ["signed", ana.id]);
});
test("a backup file from before signing existed brings the signing key back on another computer", async () => {
  const b = await C.openBackup(await C.makeBackup({ role: "member", identity: ben.identity, ring }, PASS), PASS); const pc = { ...ben, identity: b.identity, ring: b.ring, pin: null, root: null, signer: null }; await open(pc); assert.equal(pc.signer.priv, ben.signer.priv);
});
test("an app from before signing keeps working, and its saves are shown as not signed", async () => {
  await save(ana, { "refs/heads/main": oid(1) }); const h = await look(ana); const { project } = await open(ben); const m = await K.openJson(project.ring, repoId, "manifest", h.gen, (await ben.call("head", { repoId })).manifest); assert.deepEqual([m.v, m.gen, m.refs["refs/heads/main"]], [1, h.gen, oid(1)]);
  await C.writeHead(ben.call, project.ring, repoId, { gen: h.gen, hash: h.hash }, { head: m.head, refs: { "refs/heads/main": oid(2) }, packs: [] }); assert.equal((await look(ana)).saved.state, "unsigned");
});
test("switched off: nothing is asked for and nothing breaks", async () => {
  process.env.INAYA_CODE_SIGNING = "off"; try { assert.equal((await ana.call("status")).signing, false); await assert.rejects(ana.call("trust.put", {}), /not switched on/); assert.equal((await look(ana)).gen, 0); await save(ana, { "refs/heads/main": oid(3) }); assert.equal((await look(ben)).saved.state, "signed"); } finally { process.env.INAYA_CODE_SIGNING = "on"; }
});
test("two windows at the same moment make one signing key and one list", async () => {
  const x = await world({ db }); worlds.push(x); const m = await x.person("eva@acme.test", "owner"); const v = await C.prepareVault(); const call = x.web(m); await C.switchOn(call, String(m._id), v); const s = await call("status");
  const one = async () => { const signer = await T.mySigner(call, v.ring, s, v.identity, { make: true }); return { signer, t: await T.startTrust(call, v.ring, s, signer) }; }; const [a, b] = await Promise.all([one(), one()]); assert.equal(a.signer.pub, b.signer.pub);
  const t = await call("trust.get"); assert.equal(t.chain.length, 1); assert.equal((await T.verifyTrust(v.ring, t, {})).managers.get(String(m._id)), a.signer.pub);
});
test("with real git and the command line: saves from the app are signed, and the check code is the same for both", async () => {
  const { execFile } = await import("node:child_process"); const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path"); const { fileURLToPath } = await import("node:url");
  const bin = fileURLToPath(new URL("../bin", import.meta.url)); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "inaya-trust-")); const shim = path.join(tmp, "git-remote-inaya"); fs.writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${bin}/git-remote-inaya.mjs" "$@"\n`); fs.chmodSync(shim, 0o755);
  const cfg = path.join(tmp, "gitconfig"); fs.writeFileSync(cfg, "[user]\n name = T\n email = t@example.com\n[init]\n defaultBranch = main\n[protocol \"inaya\"]\n allow = always\n");
  const pc = (n) => { const home = path.join(tmp, n); fs.mkdirSync(home); const env = { ...process.env, INAYA_CODE_HOME: home, GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_NOSYSTEM: "1", PATH: `${tmp}${path.delimiter}${process.env.PATH}` }; return { home, run: (cmd, args, { cwd = home, input } = {}) => new Promise((res, rej) => { const c = execFile(cmd, args, { cwd, env }, (e, o, er) => (e ? rej(new Error(o + er)) : res(o + er))); if (input) c.stdin.end(input); }) }; };
  const setUp = async (p, n) => { const c = pc(n); const { token } = await p.call("token.create", { scope: "write", days: 30, label: n }); const f = path.join(c.home, "k.inayakey"); fs.writeFileSync(f, await C.makeBackup({ role: "member", identity: p.identity, ring: p.ring, root: p.pin.root }, PASS)); await c.run(process.execPath, [`${bin}/inaya-code.mjs`, "connect", "--backup", f, "--server", w.url], { input: `${token}\n${PASS}\n` }); return c; };
  const [pa, pb] = [await setUp(ana, "ana"), await setUp(ben, "ben")]; await pb.run("git", ["clone", "inaya://acme-software-ltd/falcon", "f"]); const cwd = path.join(pb.home, "f"); fs.writeFileSync(path.join(cwd, "a.txt"), "hello"); await pb.run("git", ["add", "."], { cwd }); await pb.run("git", ["commit", "-qm", "one"], { cwd }); await pb.run("git", ["push", "origin", "HEAD:refs/heads/main"], { cwd });
  const [x, y] = [await pa.run(process.execPath, [`${bin}/inaya-code.mjs`, "check", "falcon"]), await pb.run(process.execPath, [`${bin}/inaya-code.mjs`, "check", "falcon"])]; assert.match(x, /Saved by ben@acme\.test, signature checked/); assert.equal(x.match(/code: (\S+)/)[1], y.match(/code: (\S+)/)[1]);
  const good = await vault(); const e = structuredClone(good); const p = JSON.parse(e.trust.people.body); p.list[0][1] = ben.signer.pub; e.trust.people.body = JSON.stringify(p); await put(e); await assert.rejects(pb.run("git", ["fetch"], { cwd }), /failed its check/); await put(good);
});
test("a recovery rehearsal opens everything, changes nothing, and tells a file that wouldn't help", async () => {
  await save(ana, { "refs/heads/main": oid(1) }); const before = structuredClone(await vault()); const own = await C.openBackup(await C.makeBackup({ role: "member", identity: ana.identity, ring }, PASS), PASS); const co = await C.openBackup(await C.makeBackup({ role: "recovery", identity: ana.recovery, ring }, PASS), PASS); const s = await ana.call("status");
  assert.deepEqual(await C.rehearse(ana.call, own, s), { role: "member", projects: 1, saved: 1 }); assert.deepEqual(await C.rehearse(ana.call, co, s), { role: "recovery", projects: 1, saved: 1 }); const now = await vault(); assert.deepEqual(Object.keys(now.tested).sort(), [ana.id, "company"].sort()); delete now.tested; assert.deepEqual(now, before);
  await C.rotate(ana.call, ring); const s2 = await ana.call("status"); assert.equal((await C.rehearse(ana.call, own, s2)).projects, 1, "a file from before the key change still works"); assert.equal((await C.rehearse(ana.call, co, s2)).projects, 1);
  await assert.rejects(C.rehearse(ana.call, { ...own, identity: ben.identity }, s2), /isn't the one registered/); await assert.rejects(C.rehearse(ana.call, { ...co, identity: ben.identity }, s2), /older setup or another company/); await assert.rejects(C.rehearse(ben.call, co, await ben.call("status")), (e) => e.status === 403);
});
