// The whole of private mode with the real git and Git LFS: several people, several computers, a server that keeps
// everything it hears, and attempts by that server to cheat. Uses real MongoDB when TEST_MONGODB_URI is set.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { world, sweepPrivate, handlePrivate } from "./world.mjs";
import * as C from "../src/client.js";
import * as K from "../src/core.js";

const bin = fileURLToPath(new URL("../bin", import.meta.url)); const tmp = mkdtempSync(path.join(os.tmpdir(), "inaya-code-")); const win = process.platform === "win32"; const sep = win ? ";" : ":";
const shims = path.join(tmp, "path"); mkdirSync(shims); // what an npm install puts on the PATH
for (const n of ["git-remote-inaya", "inaya-code"]) { const f = path.join(shims, n); writeFileSync(f, `#!/bin/sh\nexec "${process.execPath.replace(/\\/g, "/")}" "${path.join(bin, `${n}.mjs`).replace(/\\/g, "/")}" "$@"\n`); chmodSync(f, 0o755); }
const gitcfg = path.join(tmp, "gitconfig"); writeFileSync(gitcfg, "[user]\n name = Test\n email = test@example.com\n[init]\n defaultBranch = main\n[core]\n autocrlf = false\n[protocol \"inaya\"]\n allow = always\n");
let db, mongo; if (process.env.TEST_MONGODB_URI) { const { createRequire } = await import("node:module"); const { MongoClient, ObjectId } = createRequire(new URL("../../inaya-network-dapp/package.json", import.meta.url))("mongodb"); mongo = await MongoClient.connect(process.env.TEST_MONGODB_URI); const d = mongo.db("inaya_test"); db = { orgs: d.collection("orgs"), orgMembers: d.collection("org_members"), apiKeys: d.collection("api_keys"), toObjectId: (x) => new ObjectId(String(x)) }; }
const w = await world({ db });
after(async () => { await w.close(); if (db) { await db.orgs.deleteOne({ _id: w.orgId }); await db.orgMembers.deleteMany({ orgId: w.orgId }); await db.apiKeys.deleteMany({ orgId: w.orgId }); await mongo.close(); } });

const PASS = "a long backup password 1"; const people = {};
class Computer { constructor(name) { this.home = path.join(tmp, name, "home"); this.dir = path.join(tmp, name, "work"); mkdirSync(this.dir, { recursive: true }); this.env = { ...process.env, INAYA_CODE_HOME: this.home, GIT_CONFIG_GLOBAL: gitcfg, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_LFS_SKIP_SMUDGE: undefined, PATH: `${shims}${sep}${process.env.PATH}` }; delete this.env.GIT_LFS_SKIP_SMUDGE; }
  run(cmd, args, { cwd = this.dir, input, fail } = {}) { return new Promise((res, rej) => { const c = execFile(cmd, args, { cwd, env: this.env, maxBuffer: 1e9 }, (e, out, err) => { const all = `${out}${err}`; if (fail) (e ? res(all) : rej(new Error(`should have failed: ${args.join(" ")}`))); else e ? rej(new Error(`${cmd} ${args.join(" ")}\n${all}`)) : res(all); }); c.stdin.on("error", () => {}); c.stdin.end(input || ""); }); }
  git(args, o) { return this.run("git", args, o); } cli(args, o) { return this.run(process.execPath, [path.join(bin, "inaya-code.mjs"), ...args], o); }
  p(n) { return path.join(this.dir, n); } }
async function connect(pc, who) { const { token } = await w.web(who.member)("token.create", { scope: who.scope || "write", days: 30, label: "test" }); who.token = token; const f = path.join(pc.dir, "k.inayakey"); writeFileSync(f, who.backup); return pc.cli(["connect", "--backup", f, "--server", w.url], { input: `${token}\n${PASS}\n` }); }
const SECRET = { file: "launch-codes.txt", text: `TOPSECRET-${randomBytes(8).toString("hex")}`, message: `private-message-${randomBytes(6).toString("hex")}`, branch: `hidden-branch-${randomBytes(4).toString("hex")}`, project: `project-falcon-${randomBytes(3).toString("hex")}`, about: `description-${randomBytes(5).toString("hex")}` };
const a = new Computer("ana"), b = new Computer("ben"), c = new Computer("cy"); let ring; const big = randomBytes(19 * 1024 * 1024 + 7); // three parts
const ids = [];

test("the encryption code is the same as the website's", () => { for (const f of ["core.js", "client.js", "trust.js", "together.js", "statements.js", "pipeline.js", "ai.js", "mlkem768.js"]) assert.equal(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8").replace(/\r/g, ""), readFileSync(new URL(`../../inaya-network-dapp/src/lib/${f === "mlkem768.js" ? "pqc" : "code/private"}/${f}`, import.meta.url), "utf8").replace(/\r/g, "")); });

test("switching on: keys and both backup files are made on the device", async () => {
  const owner = await w.person("ana@acme.test", "owner"); const v = await C.prepareVault(); ring = v.ring;
  const backup = await C.makeBackup({ role: "member", identity: v.identity, ring, label: "Ana" }, PASS); const recovery = await C.makeBackup({ role: "recovery", identity: v.recovery, ring, label: "Company" }, "recovery password 22");
  assert.equal((await C.openBackup(backup, PASS)).identity.priv, v.identity.priv); await assert.rejects(C.openBackup(backup, "wrong password 1"), /password is wrong/); await assert.rejects(C.makeBackup({ role: "member", identity: v.identity, ring }, "short"), /10 characters/);
  await C.switchOn(w.web(owner), String(owner._id), v); people.ana = { member: owner, backup, recovery, identity: v.identity, recoveryId: v.recovery }; ids.push(v.identity.priv, v.recovery.priv);
  await assert.rejects(C.switchOn(w.web(owner), String(owner._id), await C.prepareVault()), /already switched on/);
  assert.match(await connect(a, people.ana), /Connected to Acme Software Ltd/); if (!win) assert.equal(statSync(path.join(a.home, "config.json")).mode & 0o777, 0o600);
});

test("create a project, push, and get it on the same person's second computer", async () => {
  await a.cli(["create", SECRET.project, SECRET.about]); const d = a.p("repo"); mkdirSync(d); await a.git(["init", "-q"], { cwd: d }); writeFileSync(path.join(d, SECRET.file), `${SECRET.text}\n`); mkdirSync(path.join(d, "src")); writeFileSync(path.join(d, "src", "app.js"), "let x = 1;\n".repeat(500));
  await a.git(["add", "."], { cwd: d }); await a.git(["commit", "-qm", SECRET.message], { cwd: d }); await a.git(["remote", "add", "origin", `inaya://acme-software-ltd/${SECRET.project}`], { cwd: d }); await a.git(["push", "-u", "origin", "main"], { cwd: d });
  await a.git(["checkout", "-qb", SECRET.branch], { cwd: d }); appendFileSync(path.join(d, "src", "app.js"), "done();\n"); await a.git(["commit", "-qam", "second"], { cwd: d }); await a.git(["tag", "-a", "v1", "-m", "tagged"], { cwd: d }); await a.git(["push", "origin", SECRET.branch, "v1"], { cwd: d }); await a.git(["checkout", "-q", "main"], { cwd: d });
  assert.match(await a.cli(["projects"]), new RegExp(SECRET.project)); await a.cli(["clone", SECRET.project, "copy"]);
  assert.equal(readFileSync(a.p(`copy/${SECRET.file}`), "utf8"), `${SECRET.text}\n`); assert.equal((await a.git(["rev-parse", `origin/${SECRET.branch}`, "v1"], { cwd: a.p("copy") })), await a.git(["rev-parse", SECRET.branch, "v1"], { cwd: d })); await a.git(["fsck", "--full", "--strict"], { cwd: a.p("copy") });
});

test("invite: the link's secret never reaches the server, works once, and only for that person", async () => {
  people.ben = { member: await w.person("ben@acme.test") }; people.cy = { member: await w.person("cy@acme.test") };
  const inv = await C.invite(w.web(people.ana.member), ring, String(people.ben.member._id)); const link = C.parseInvite(`Here is your code: ${inv.code} thanks`); ids.push(link.secret);
  await assert.rejects(C.openInvitation(w.web(people.cy.member), link), /for someone else/);
  const j = await C.openInvitation(w.web(people.ben.member), link); people.ben.backup = await C.makeBackup({ role: "member", identity: j.identity, ring: j.ring, label: "Ben" }, PASS); ids.push(j.identity.priv); people.ben.identity = j.identity; await j.finish();
  await assert.rejects(C.openInvitation(w.web(people.ben.member), link), /was used, has expired/); await assert.rejects(C.invite(w.web(people.ben.member), ring, String(people.cy.member._id)), /owner or an admin/);
  await connect(b, people.ben); await b.cli(["clone", SECRET.project, "repo"]); assert.ok(readFileSync(b.p(`repo/${SECRET.file}`), "utf8").includes(SECRET.text));
});

test("two people pushing: old work can't be overwritten by accident, both changes survive", async () => {
  const [da, dbn] = [a.p("repo"), b.p("repo")]; writeFileSync(path.join(da, "a.txt"), "from ana\n"); writeFileSync(path.join(dbn, "b.txt"), "from ben\n");
  for (const [pc, d] of [[a, da], [b, dbn]]) { await pc.git(["add", "."], { cwd: d }); await pc.git(["commit", "-qm", "work"], { cwd: d }); }
  await a.git(["push", "-q"], { cwd: da }); assert.match(await b.git(["push"], { cwd: dbn, fail: true }), /fetch first/); await b.git(["pull", "-q", "--rebase"], { cwd: dbn }); await b.git(["push", "-q"], { cwd: dbn }); await a.git(["pull", "-q"], { cwd: da }); assert.ok(existsSync(path.join(da, "b.txt")));
  await a.git(["checkout", "-qb", "ana-1"], { cwd: da }); await b.git(["checkout", "-qb", "ben-1"], { cwd: dbn }); for (const [pc, d, f] of [[a, da, "a2"], [b, dbn, "b2"]]) { writeFileSync(path.join(d, f), f); await pc.git(["add", "."], { cwd: d }); await pc.git(["commit", "-qm", f], { cwd: d }); }
  await Promise.all([a.git(["push", "origin", "ana-1"], { cwd: da }), b.git(["push", "origin", "ben-1"], { cwd: dbn })]); const refs = await a.git(["ls-remote", "origin"], { cwd: da }); assert.match(refs, /ana-1/); assert.match(refs, /ben-1/); // at the same moment
  await a.git(["push", "origin", ":ana-1"], { cwd: da }); assert.doesNotMatch(await a.git(["ls-remote", "origin"], { cwd: da }), /ana-1/); await a.git(["checkout", "-q", "main"], { cwd: da }); await b.git(["checkout", "-q", "main"], { cwd: dbn });
  await a.git(["commit", "-q", "--amend", "-m", "changed history"], { cwd: da }); assert.match(await a.git(["push"], { cwd: da, fail: true }), /non-fast-forward/); await a.git(["pull", "-q", "--rebase"], { cwd: da }).catch(() => a.git(["rebase", "--abort"], { cwd: da })); await a.git(["reset", "-q", "--hard", "origin/main"], { cwd: da });
});

test("big files (Git LFS): encrypted, resumable after errors, checked, and stored once", async () => {
  const d = a.p("repo"); await a.git(["lfs", "install", "--local", "--force"], { cwd: d }); await a.git(["lfs", "track", "*.bin"], { cwd: d }); writeFileSync(path.join(d, "model.bin"), big); await a.git(["add", "."], { cwd: d }); await a.git(["commit", "-qm", "big"], { cwd: d });
  let n = 0; w.hook({ blob: (q) => (q.method === "PUT" && ++n % 3 === 0 && n < 7 ? "fail" : null) }); await a.git(["push"], { cwd: d }); w.hook({});
  writeFileSync(b.p("gc"), readFileSync(gitcfg, "utf8") + '[filter "lfs"]\n clean = git-lfs clean -- %f\n smudge = git-lfs smudge -- %f\n process = git-lfs filter-process\n required = true\n'); b.env.GIT_CONFIG_GLOBAL = b.p("gc"); // what `git lfs install` does
  await b.cli(["clone", SECRET.project, "withbig"]); assert.ok(readFileSync(b.p("withbig/model.bin")).equals(big)); const used = (await w.web(people.ana.member)("status")).storage.usedBytes; await a.git(["lfs", "push", "--all", "origin"], { cwd: d }); assert.equal((await w.web(people.ana.member)("status")).storage.usedBytes, used);
});

test("the server saw no file, name, branch, message, commit id, big-file fingerprint, key, password or invite secret", async () => {
  const all = await w.everything(); assert.ok(all.length > 40e6); const commits = (await a.git(["log", "--all", "--format=%H%n%T"], { cwd: a.p("repo") })).trim().split("\n"); const lfs = createHash("sha256").update(big).digest("hex");
  const secrets = { ...SECRET, lfs, bigStart: big.subarray(0, 24), bigLater: big.subarray(9e6, 9e6 + 24), pack: "PACK\0\0\0\x02", password: PASS, ring: ring.keys[0], ...Object.fromEntries([...commits, ...ids].map((x, i) => [`id${i}`, x])) };
  for (const [k, v] of Object.entries(secrets)) { assert.equal(all.indexOf(v), -1, `found ${k}`); if (typeof v === "string") { assert.equal(all.indexOf(Buffer.from(v).toString("base64").slice(0, -4)), -1, `found ${k} as base64`); assert.equal(all.indexOf(Buffer.from(v).toString("hex")), -1, `found ${k} as hex`); } }
  for (const k of [ring.keys[0], ...ids].flatMap((x) => x.split("."))) assert.equal(all.indexOf(K.unb64(k)), -1, "raw key bytes"); for (const x of [...commits, lfs]) assert.equal(all.indexOf(Buffer.from(x, "hex")), -1, "raw id bytes");
  const codes = (await w.deps.apiKeys.find({ orgId: w.orgId }).toArray()); assert.ok(codes.every((k) => !JSON.stringify(k).includes("inc_") && /^code:[0-9a-f]{64}$/.test(k.tokenHash) && !k.keyHash)); // the API-key lookup asks for 64 hex characters without "code:", so an access code never passes as an API key
});

test("a request that carries a key is refused", async () => { for (const x of [{ ring }, { me: { priv: "x" } }, { note: people.ana.backup }]) await assert.rejects(w.web(people.ana.member)("status", x), /private key material/); });

test("a dishonest server: old versions, swapped data, cut data and its own keys are all noticed", async () => {
  const d = a.p("repo"); const org = await w.deps.orgs.findOne({ _id: w.orgId }); const r = org.code.vault.repos[0]; const put = (o) => w.deps.orgs.updateOne({ _id: w.orgId, "code.vault.repos.id": r.id }, { $set: Object.fromEntries(Object.entries(o).map(([k, v]) => [`code.vault.repos.$.${k}`, v])) });
  await put({ gen: r.gen - 1, head: r.prev }); assert.match(await a.git(["fetch"], { cwd: d, fail: true }), /older version/); await put({ gen: r.gen, head: r.prev }); assert.match(await a.git(["fetch"], { cwd: d, fail: true }), /couldn't be opened|doesn't match/); await put({ gen: r.gen, head: r.head, prev: r.prev }); await a.git(["fetch"], { cwd: d });
  const head = JSON.parse(readFileSync(path.join(w.dir, r.head))); const obj = path.join(w.dir, `pcode/${org.code.vault.vaultId}/${r.id}/o/${head.objects[0]}/0`); const good = readFileSync(obj); const bad = Buffer.from(good); bad[good.length >> 1] ^= 1;
  for (const [x, i] of [[bad, 1], [good.subarray(0, -20), 2], [readFileSync(obj.replace(head.objects[0], head.objects[1])), 3]]) { writeFileSync(obj, x); assert.match(await a.git(["clone", `inaya://acme-software-ltd/${SECRET.project}`, `x${i}`], { fail: true }), /changed or is incomplete/); } writeFileSync(obj, good);
  // A key made by the server: refused by a member's device, and never sealed to by an admin's.
  const evil = await K.newIdentity(); const own = K.newKeyring(); own.vaultId = ring.vaultId; const st = await w.web(people.ana.member)("status"); await assert.rejects(C.unlock({ ...st, me: { pub: people.ana.identity.pub, sealed: await K.sealRing(own, people.ana.identity.pub) } }, { identity: people.ana.identity, ring }), /doesn't match the one you already have/);
  const cheat = async (action, body) => { if (action !== "rotate.get") return {}; const o = await w.web(people.ana.member)(action, body); return { ...o, members: o.members.map((m) => (m.memberId === String(people.ben.member._id) ? { ...m, pub: evil.pub } : m)) }; };
  assert.deepEqual((await C.rotate(cheat, ring)).skipped, [String(people.ben.member._id)]); await assert.rejects(C.rotate(async (x, y) => (x === "rotate.get" ? { ...(await cheat(x, y)), recovery: { pub: evil.pub, tag: "0.x" } } : {}), ring), /recovery key failed/);
});

test("someone leaves: access stops at once, the company key changes, everyone else carries on", async () => {
  await C.invite(w.web(people.ana.member), ring, String(people.cy.member._id)).then(async (i) => { const j = await C.openInvitation(w.web(people.cy.member), C.parseInvite(i.code)); people.cy.backup = await C.makeBackup({ role: "member", identity: j.identity, ring: j.ring }, PASS); people.cy.ring = j.ring; people.cy.identity = j.identity; await j.finish(); }); await connect(c, people.cy); await c.cli(["clone", SECRET.project, "repo"]);
  await w.deps.orgMembers.updateOne({ _id: people.cy.member._id }, { $set: { status: "removed" } }); assert.match(await c.git(["pull"], { cwd: c.p("repo"), fail: true }), /expired or was removed/); assert.equal((await w.web(people.ana.member)("status")).leavers, 1);
  const waiting = await C.invite(w.web(people.ana.member), ring, String(people.ben.member._id)); const n = await C.rotate(w.web(people.ana.member), ring); assert.deepEqual(n.skipped, []); ring = n.ring; await assert.rejects(C.openInvitation(w.web(people.ben.member), C.parseInvite(waiting.code)), /was used, has expired/); assert.equal((await w.web(people.ana.member)("status")).leavers, 0);
  const d = b.p("repo"); await b.git(["pull", "-q", "--rebase"], { cwd: d }); writeFileSync(path.join(d, "after.txt"), "after cy left\n"); await b.git(["add", "."], { cwd: d }); await b.git(["commit", "-qm", "after"], { cwd: d }); await b.git(["push", "-q"], { cwd: d }); await a.git(["pull", "-q", "--rebase"], { cwd: a.p("repo") }); assert.ok(existsSync(a.p("repo/after.txt")));
  // Even with the server's full copy, the old key opens nothing saved after the change.
  const o = await w.deps.orgs.findOne({ _id: w.orgId }); const r = o.code.vault.repos[0]; const h = JSON.parse(readFileSync(path.join(w.dir, r.head))); await assert.rejects(K.openJson(await K.projectRing(people.cy.ring, r.id, r.share), r.id, "manifest", r.gen, h.manifest), /changed its key/); await assert.rejects(K.openJson(await K.projectRing({ ...people.cy.ring, keys: [people.cy.ring.keys[0], people.cy.ring.keys[0]] }, r.id, r.share), r.id, "manifest", r.gen, h.manifest), /couldn't be opened/);
  assert.equal(await K.checkTag(ring, "x", people.cy.identity.pub, await K.tagPub(people.cy.ring, "x", people.cy.identity.pub)), false);
});

test("lost keys: the recovery file brings the company back; a personal backup from before still works", async () => {
  await assert.rejects(C.recover(w.web(people.ana.member), await C.openBackup(people.ana.backup, PASS)), /company recovery file/); const r = await C.recover(w.web(people.ana.member), await C.openBackup(people.ana.recovery, "recovery password 22")); assert.deepEqual(r.ring, ring);
  const e = new Computer("ana-new"); const old = await C.unlock(await w.web(people.ana.member)("status"), await C.openBackup(people.ana.backup, PASS)); assert.equal(old.keys.length, 2); // made before the key change
  people.ana.backup = await C.makeBackup({ role: "member", identity: r.identity, ring: r.ring }, PASS); people.ana.identity = r.identity; await r.finish(); await connect(e, people.ana); await e.cli(["clone", SECRET.project, "repo"]); assert.ok(readFileSync(e.p(`repo/${SECRET.file}`), "utf8").includes(SECRET.text)); assert.match(await a.git(["fetch"], { cwd: a.p("repo"), fail: true }), /isn't the one registered for you/); await connect(a, people.ana); await a.git(["fetch"], { cwd: a.p("repo") });
});

test("limits: read-only codes, archived projects, full storage, expired codes", async () => {
  const d = b.p("repo"); writeFileSync(path.join(d, "z"), "z"); await b.git(["add", "."], { cwd: d }); await b.git(["commit", "-qm", "z"], { cwd: d }); people.ben.scope = "read"; await connect(b, people.ben); await b.git(["fetch"], { cwd: d }); assert.match(await b.git(["push"], { cwd: d, fail: true }), /can only read/); people.ben.scope = "write"; await connect(b, people.ben);
  const id = (await w.web(people.ana.member)("status")).repos[0].id; await assert.rejects(w.web(people.ben.member)("repo.archive", { repoId: id }), /owner or an admin/); await w.web(people.ana.member)("repo.archive", { repoId: id }); assert.match(await b.git(["push"], { cwd: d, fail: true }), /archived/); await b.git(["fetch"], { cwd: d }); await w.web(people.ana.member)("repo.archive", { repoId: id, archived: false });
  await w.deps.orgs.updateOne({ _id: w.orgId }, { $set: { "code.plan": { id: "100gb", limitBytes: 1000, paidUntil: "2999-01-01T00:00:00.000Z" } } }); assert.match(await b.git(["push"], { cwd: d, fail: true }), /storage is full/); await b.git(["fetch"], { cwd: d }); await w.deps.orgs.updateOne({ _id: w.orgId }, { $set: { "code.plan": { id: "100gb", limitBytes: 1e9, paidUntil: "2999-01-01T00:00:00.000Z" } } }); await b.git(["push", "-q"], { cwd: d });
  world.now = Date.now() + 31 * 86400_000; assert.match(await b.git(["fetch"], { cwd: d, fail: true }), /expired/); world.now = 0;
});

test("an answer lost on the way doesn't lose or double anything", async () => { const d = b.p("repo"); writeFileSync(path.join(d, "y"), "y"); await b.git(["add", "."], { cwd: d }); await b.git(["commit", "-qm", "y"], { cwd: d }); let once = true; w.hook({ after: (q, o) => (q.action === "commit" && once ? ((once = false), "drop") : o) }); await b.git(["push"], { cwd: d }); w.hook({}); await a.git(["fetch"], { cwd: a.p("repo") }); assert.equal(await a.git(["rev-parse", "origin/main"], { cwd: a.p("repo") }), await b.git(["rev-parse", "main"], { cwd: d })); });

test("many small pushes are joined, the version before joining is kept, and the count of used space stays right", async () => {
  const d = b.p("repo"); for (let i = 0; i < 44; i++) { writeFileSync(path.join(d, "n"), String(i)); await b.git(["add", "."], { cwd: d }); await b.git(["commit", "-qm", `n${i}`], { cwd: d }); await b.git(["push", "-q"], { cwd: d }); }
  const v = (await w.deps.orgs.findOne({ _id: w.orgId })).code.vault; const r = v.repos[0]; const h = JSON.parse(readFileSync(path.join(w.dir, r.head))); assert.ok(h.objects.length < 20, `${h.objects.length} parts`); assert.equal(w.files().filter((f) => /[\\/]m[\\/]/.test(f)).length, new Set([r.head, r.prev, ...r.kept.map((k) => k.key)]).size); assert.ok(r.kept.some((k) => k.loses)); assert.ok(r.kept.length <= 60);
  const sum = () => w.files().filter((f) => /[\\/]o[\\/][0-9a-f]{32}[\\/]\d+$/.test(f)).reduce((n, f) => n + statSync(f).size, 0); await b.cli(["clone", SECRET.project, "last"]); await b.git(["fsck", "--full"], { cwd: b.p("last") }); assert.equal(readFileSync(b.p("last/n"), "utf8"), "43"); assert.ok(readFileSync(b.p("last/model.bin")).equals(big));
  const { utimesSync } = await import("node:fs"); for (const f of w.files()) utimesSync(f, 1, 1); await sweepPrivate(w.deps); const after = (await w.deps.orgs.findOne({ _id: w.orgId })).code.vault; assert.equal(after.usedBytes + after.keptBytes, sum()); assert.ok(after.keptBytes > 0); await b.cli(["clone", SECRET.project, "last2"]); assert.ok(readFileSync(b.p("last2/model.bin")).equals(big));
});

test("an upload link takes exactly the announced size, not a byte more", async () => {
  const web = w.web(people.ana.member); const repoId = (await web("status")).repos[0].id; const send = async (id, body) => (await fetch((await web("obj.put", { repoId, id, from: 0, count: 1 })).links[0], { method: "PUT", body })).status;
  const { id } = await web("obj.start", { repoId, size: 100, parts: 1 }); assert.equal(await send(id, new Uint8Array(101)), 403); assert.equal(await send(id, new Uint8Array(100)), 200); await assert.rejects(web("obj.start", { repoId, size: 100, parts: 9 }), /not valid/);
});

test("deleting a project destroys its key: a stolen copy of every file plus the company key opens nothing", async () => {
  const web = w.web(people.ana.member); const before = (await w.deps.orgs.findOne({ _id: w.orgId })).code.vault; const r = before.repos[0]; const mine = (s) => w.files().filter((f) => f.includes(s)); const stolen = new Map(mine(r.id).map((f) => [f, readFileSync(f)])); assert.ok(stolen.size > 5);
  const project = (await C.openProjects(ring, (await web("status")).repos)).find((p) => p.id === r.id); const record = JSON.parse(stolen.get([...stolen.keys()].find((f) => f.replace(/\\/g, "/").endsWith(r.head)))).manifest;
  assert.ok((await K.openJson(project.ring, r.id, "manifest", r.gen, record)).packs.length); // while the project exists, the copy opens with both halves
  await assert.rejects(C.deleteProject(web, project, "something else"), /exactly/); await assert.rejects(C.deleteProject(w.web(people.ben.member), project, project.name), /owner or an admin/); await assert.rejects(web("repo.delete", { repoId: r.id }), /Confirm/);
  // The storage refuses at first. The key is gone at once all the same, nobody can use the project, and the clean-up finishes the job.
  const real = w.deps.store.remove; w.deps.store.remove = async () => { throw new Error("storage is down"); }; const err = console.error; console.error = () => {}; let d; try { d = await C.deleteProject(web, project, ` ${project.name} `); } finally { w.deps.store.remove = real; console.error = err; }
  assert.deepEqual(d, { deleted: true, cleaned: false }); assert.ok(mine(r.id).length); assert.match(await b.git(["fetch"], { cwd: b.p("repo"), fail: true }), /no project called/); assert.match(await a.git(["push"], { cwd: a.p("repo"), fail: true }), /no project called/); await assert.rejects(web("head", { repoId: r.id }), /not found/); await assert.rejects(web("repo.create", { repoId: r.id, share: K.newShare(), meta: project.meta }), /Try again/);
  assert.equal(JSON.stringify(await w.deps.orgs.findOne({ _id: w.orgId })).includes(r.share), false, "the project's key part is still in the database"); assert.equal(JSON.stringify([...stolen.values()].map(String)).includes(r.share), false, "the key part must never sit next to the files");
  await sweepPrivate(w.deps); assert.equal(mine(r.id).length, 0); let v = (await w.deps.orgs.findOne({ _id: w.orgId })).code.vault; assert.equal(v.trash.length, 1, "watched for a late upload"); assert.equal(v.usedBytes, 0);
  const late = path.join(w.dir, "pcode", v.vaultId, r.id, "o", "f".repeat(32), "0"); mkdirSync(path.dirname(late), { recursive: true }); writeFileSync(late, "late"); world.now = Date.now() + 3 * 3600_000; await sweepPrivate(w.deps); world.now = 0; assert.equal(mine(r.id).length, 0); v = (await w.deps.orgs.findOne({ _id: w.orgId })).code.vault; assert.deepEqual(v.trash, []); assert.equal(v.usedBytes, 0);
  await assert.rejects(K.openJson(ring, r.id, "manifest", r.gen, record), /couldn't be opened/); await assert.rejects(K.openJson(await K.projectRing(ring, r.id, K.newShare()), r.id, "manifest", r.gen, record), /couldn't be opened/);
  const id = await C.createProject(web, ring, [], { name: project.name }); assert.notEqual(id, r.id); await b.cli(["clone", project.name, "again"]); // the name can be used again
});

test("another company sees nothing", async () => { const o = await w.deps.orgs.insertOne({ name: "Other" }); try { const st = await handlePrivate({ orgId: String(o.insertedId), membership: { _id: "m", role: "owner" }, email: "x@y" }, { action: "status" }, w.deps); assert.equal(st.enabled, false); await assert.rejects(handlePrivate({ orgId: String(o.insertedId), membership: { _id: "m", role: "owner" }, email: "x@y" }, { action: "head", repoId: "0".repeat(32) }, w.deps), /Switch on/); } finally { if (db) await db.orgs.deleteOne({ _id: o.insertedId }); } });
