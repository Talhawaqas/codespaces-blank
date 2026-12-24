// Removing big files nobody uses: two looks, 30 days apart, and never one that anything still needs.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import os from "node:os"; import path from "node:path";
import { world, sweepPrivate } from "./world.mjs"; import * as C from "../src/client.js"; import { aliasFor } from "../src/core.js";
import { lookForBigFiles } from "../../inaya-network-dapp/src/lib/code/private/bigfiles.js";
const w = await world(); after(() => w.close()); const DAY = 86400_000; let clock = Date.now(); world.now = clock; const pass = (d) => { clock += d * DAY; world.now = clock; };
const owner = await w.person("ana@acme.test", "owner"), ben = await w.person("ben@acme.test"); const web = w.web(owner); const v = await C.prepareVault(); await C.switchOn(web, String(owner._id), v);
{ const j = await C.openInvitation(w.web(ben), C.parseInvite((await C.invite(web, v.ring, String(ben._id))).code)); await j.finish(); }
const sha = (b) => createHash("sha256").update(b).digest("hex"); const src = (b) => ({ size: b.length, read: async (o, n) => new Uint8Array(b.subarray(o, o + n)) });
const dir = mkdtempSync(path.join(os.tmpdir(), "inaya-big-")); const env = { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@e.x", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@e.x", GIT_CONFIG_GLOBAL: "/dev/null" }; const git = (a, o = {}) => execFileSync("git", a, { cwd: dir, env, maxBuffer: 1e9, ...o });
git(["init", "-qb", "main"]); let n = 0;
/** A project whose branches are real git commits holding real LFS pointers. */
const project = async () => { const id = await C.createProject(web, v.ring, [], { name: `p${++n}` }); const p = (await C.openProjects(v.ring, (await web("status")).repos)).find((x) => x.id === id); p.big = async (b = randomBytes(5000)) => { const oid = sha(b); await C.putObject(web, p.ring, p.id, src(b), { oid }); return { b, oid }; }; return p; };
const commit = (files, parent) => { const tree = git(["mktree"], { input: Object.entries(files).map(([k, f]) => `100644 blob ${git(["hash-object", "-w", "--stdin"], { input: f.oid ? `version https://git-lfs.github.com/spec/v1\noid sha256:${f.oid}\nsize ${f.b.length}\n` : f }).toString().trim()}\t${k}\n`).join("") }).toString().trim(); return git(["commit-tree", tree, "-m", "x", ...(parent ? ["-p", parent] : [])]).toString().trim(); };
const save = async (p, refs) => { const tips = [...new Set(Object.values(refs))]; const pack = git(["pack-objects", "--revs", "--stdout", "-q", "--delta-base-offset"], { input: `${tips.join("\n")}\n` }); const o = await C.putObject(web, p.ring, p.id, src(pack)); await C.writeHead(web, p.ring, p.id, await C.readHead(web, p.ring, p.id), { head: "refs/heads/main", refs, packs: [o] }); };
const look = (p) => lookForBigFiles(web, p.ring, p.id); const send = (p, l, action) => web(action, { repoId: p.id, gen: l.gen, unused: l.unused.map((f) => f.alias) }); const there = async (p, f) => { try { const l = []; await C.getObject(web, p.ring, p.id, { oid: f.oid }, (b) => { l.push(Buffer.from(b)); }); return Buffer.concat(l).equals(f.b); } catch (e) { if (e.status === 404) return false; throw e; } };
const used = async () => (await web("status")).storage.usedBytes;

test("a file of a deleted branch goes after 30 days and two looks; everything in use stays", async () => {
  const p = await project(); const [a, b, old, tag] = [await p.big(), await p.big(), await p.big(), await p.big()]; const c0 = commit({ "old.mp4": old }); const c1 = commit({ "a.mp4": a, "README": "hello" }, c0); const c2 = commit({ "b.mp4": b }, c1); const t = commit({ "t.mp4": tag });
  await save(p, { "refs/heads/main": c1, "refs/heads/film": c2, "refs/tags/v1": t }); let l = await look(p); assert.deepEqual([l.files.length, l.unused.length, l.missing], [4, 0, 0]);
  pass(0.01); await save(p, { "refs/heads/main": c1, "refs/tags/v1": t }); l = await look(p); assert.equal(l.unused.length, 0, "an earlier version still has the branch"); await save(p, { "refs/heads/main": commit({ "a.mp4": a, "README": "hello again" }, c1), "refs/tags/v1": t }); pass(31); await sweepPrivate(w.deps); l = await look(p); assert.deepEqual(l.unused.map((f) => f.alias), [await aliasFor(p.ring, p.id, b.oid)]);
  assert.deepEqual(await send(p, l, "big.remove"), { files: 0, bytes: 0, idle: null }, "never without the first note"); await send(p, l, "big.mark"); assert.equal((await web("status")).repos.find((r) => r.id === p.id).idle.n, 1); pass(29); assert.equal((await send(p, await look(p), "big.remove")).files, 0); assert.ok((await look(p)).unused[0].idle);
  const before = await used(); pass(2); const r = await send(p, await look(p), "big.remove"); assert.equal(r.files, 1); assert.equal(r.idle, null); assert.equal(before - (await used()), r.bytes); assert.equal(await there(p, b), false); for (const f of [a, old, tag]) assert.ok(await there(p, f)); l = await look(p); assert.deepEqual([l.files.length, l.unused.length, l.missing], [3, 0, 0]); await sweepPrivate(w.deps); assert.ok(await there(p, old));
});
test("used again while it waits: it stays", async () => {
  const p = await project(); const [a, b] = [await p.big(), await p.big()]; const c1 = commit({ "a": a }); await save(p, { "refs/heads/main": c1 }); let l = await look(p); assert.equal(l.unused.length, 1); await send(p, l, "big.mark"); pass(10);
  const id = await web("obj.info", { repoId: p.id, alias: await aliasFor(p.ring, p.id, b.oid) }); assert.ok(id.id); assert.equal((await look(p)).unused[0].idle, null, "asking for it takes the note away"); await send(p, await look(p), "big.mark"); pass(31);
  await save(p, { "refs/heads/main": commit({ "a": a, "b": b }, c1) }); l = await look(p); assert.equal(l.unused.length, 0); assert.equal((await send(p, l, "big.remove")).files, 0); assert.ok(await there(p, b));
});
test("someone saves between the look and the removal: refused", async () => {
  const p = await project(); const b = await p.big(); const c1 = commit({ "a": "1" }); await save(p, { "refs/heads/main": c1 }); await send(p, await look(p), "big.mark"); pass(31); const l = await look(p); await save(p, { "refs/heads/main": commit({ b }, c1) }); await assert.rejects(send(p, l, "big.remove"), (e) => e.code === "CONFLICT"); assert.ok(await there(p, b));
});
test("someone starts using it at the very moment it is removed: the file is not lost for them", async () => {
  const p = await project(); const b = await p.big(); await save(p, { "refs/heads/main": commit({ "a": "1" }) }); await send(p, await look(p), "big.mark"); pass(31); const l = await look(p); const alias = await aliasFor(p.ring, p.id, b.oid); const s = w.deps.store; const real = s.remove; let seen;
  s.remove = async (keys) => { const r = await real.call(s, keys); if (keys.length === 1 && keys[0].endsWith(alias)) seen = await web("obj.info", { repoId: p.id, alias }).then(() => "there", (e) => e.status); return r; };
  let out; try { out = await send(p, l, "big.remove"); } finally { s.remove = real; }
  assert.equal(seen, 404, JSON.stringify([l.unused, out])); if (out.files) { await C.putObject(web, p.ring, p.id, src(b.b), { oid: b.oid }); } assert.ok(await there(p, b));
});
test("only the owner or an admin on the website, never with an access code", async () => {
  const p = await project(); await p.big(); await save(p, { "refs/heads/main": commit({ "a": "1" }) }); const l = await look(p); for (const a of ["big.list", "big.mark", "big.remove"]) await assert.rejects(w.web(ben)(a, { repoId: p.id, gen: l.gen, unused: [] }), (e) => e.status === 403, a);
  const { token } = await web("token.create", { scope: "write", days: 30, label: "x" }); const r = await fetch(`${w.url}/api`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ action: "big.mark", repoId: p.id, gen: l.gen, unused: [] }) }); assert.equal(r.status, 403);
});
test("not sure means not removed: a missing piece or a file that was never sent", async () => {
  const p = await project(); const lost = { b: randomBytes(10) }; lost.oid = sha(lost.b); await save(p, { "refs/heads/main": commit({ lost }) }); assert.equal((await look(p)).missing, 1); const c = commit({ "x": "1" }, commit({ "y": "2" })); const pack = git(["pack-objects", "--revs", "--stdout", "-q"], { input: `${c}\n^${c}^\n` });
  const o = await C.putObject(web, p.ring, p.id, src(pack)); await C.writeHead(web, p.ring, p.id, await C.readHead(web, p.ring, p.id), { head: "refs/heads/main", refs: { "refs/heads/main": c }, packs: [o] }); await assert.rejects(look(p), /missing/);
});
