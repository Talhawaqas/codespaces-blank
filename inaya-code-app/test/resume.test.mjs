// An upload that breaks off continues where it stopped, and only ever with exactly the same content.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import os from "node:os"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { world } from "./world.mjs"; import * as C from "../src/client.js";
const w = await world(); after(() => w.close()); const PART = C_part(); function C_part() { return 8 * 1024 * 1024; }
const owner = await w.person("ana@acme.test", "owner"); const web = w.web(owner); const v = await C.prepareVault(); await C.switchOn(web, String(owner._id), v); await C.createProject(web, v.ring, [], { name: "falcon" });
const p = (await C.openProjects(v.ring, (await web("status")).repos))[0]; const sha = (b) => createHash("sha256").update(b).digest("hex"); const src = (b) => ({ size: b.length, read: async (o, n) => new Uint8Array(b.subarray(o, o + n)) });
const memory = (sum) => { const m = { state: null, sum, load: async () => m.state && structuredClone(m.state), save: async (x) => { m.state = structuredClone(x); }, clear: async () => { m.state = null; } }; return m; };
const net = () => { const n = { puts: 0, limit: Infinity, fetch: async (u, o) => { if (o?.method === "PUT") { if (n.puts >= n.limit) throw Object.assign(new Error("offline"), { fatal: true }); n.puts++; } return fetch(u, o); } }; return n; };
const read = async (id) => { const l = []; await C.getObject(web, p.ring, p.id, { id }, (b) => { l.push(Buffer.from(b)); }); return Buffer.concat(l); };

test("only the missing parts are sent again and the result is whole", async () => {
  const b = randomBytes(5 * PART + 99); const r = memory(sha(b)); const n = net(); n.limit = 3; await assert.rejects(C.putObject(web, p.ring, p.id, src(b), { resume: r, fetchImpl: n.fetch })); assert.ok(r.state && !JSON.stringify(r.state).includes(p.ring.keys[0]));
  await new Promise((x) => setTimeout(x, 200)); const first = n.puts; n.limit = Infinity; n.puts = 0; let told; const o = await C.putObject(web, p.ring, p.id, src(b), { resume: r, fetchImpl: n.fetch, onResume: (a, all) => { told = [a, all]; } }); assert.equal(first, 3); assert.equal(n.puts, 3); assert.deepEqual(told, [3, 6]); assert.equal(r.state, null); assert.ok((await read(o.id)).equals(b));
});
test("different content never continues an old upload, and a part that is too short is sent again", async () => {
  const b = randomBytes(3 * PART); const r = memory(sha(b)); const n = net(); n.limit = 2; await assert.rejects(C.putObject(web, p.ring, p.id, src(b), { resume: r, fetchImpl: n.fetch })); await new Promise((x) => setTimeout(x, 200)); const old = structuredClone(r.state);
  const other = Buffer.from(b); other[5] ^= 1; const r2 = memory(sha(other)); r2.state = structuredClone(old); n.limit = Infinity; n.puts = 0; const o = await C.putObject(web, p.ring, p.id, src(other), { resume: r2, fetchImpl: n.fetch }); assert.notEqual(o.id, old.id); assert.equal(n.puts, 3); assert.ok((await read(o.id)).equals(other));
  const f = w.files().find((x) => x.includes(old.id) && /[\\/]\d+$/.test(x)); writeFileSync(f, readFileSync(f).subarray(0, 1000)); n.puts = 0; const o2 = await C.putObject(web, p.ring, p.id, src(b), { resume: r, fetchImpl: n.fetch }); assert.equal(o2.id, old.id); assert.equal(n.puts, 2); assert.ok((await read(o2.id)).equals(b));
});
test("removed on the server meanwhile, or the company key changed: it starts again by itself", async () => {
  const b = randomBytes(2 * PART); const r = memory(sha(b)); r.state = { id: "ab".repeat(16), repoId: p.id, salt: C.PrivateError && randomBytes(32).toString("base64url"), sum: r.sum, size: b.length, epoch: 0 }; const o = await C.putObject(web, p.ring, p.id, src(b), { resume: r }); assert.ok((await read(o.id)).equals(b));
  r.state = { id: o.id, repoId: p.id, salt: randomBytes(32).toString("base64url"), sum: r.sum, size: b.length, epoch: 7 }; const n = net(); const o2 = await C.putObject(web, p.ring, p.id, src(b), { resume: r, fetchImpl: n.fetch }); assert.notEqual(o2.id, o.id); assert.equal(n.puts, 2);
});
test("somebody else can't look at or continue my upload", async () => {
  const ben = await w.person("ben@acme.test"); const { id } = await web("obj.start", { repoId: p.id, size: 1000, parts: 1 }); await assert.rejects(w.web(ben)("obj.parts", { repoId: p.id, id }), /someone else/);
});
test("with real git and Git LFS: the connection breaks during a push, the next push continues", { timeout: 120000 }, async () => {
  const bin = fileURLToPath(new URL("../bin", import.meta.url)); const tmp = mkdtempSync(path.join(os.tmpdir(), "inaya-resume-")); after(() => rmSync(tmp, { recursive: true, force: true })); for (const n of ["git-remote-inaya"]) { const f = path.join(tmp, n); writeFileSync(f, `#!/bin/sh\nexec "${process.execPath}" "${bin}/${n}.mjs" "$@"\n`); chmodSync(f, 0o755); }
  const cfg = path.join(tmp, "gc"); writeFileSync(cfg, "[user]\n name = T\n email = t@example.com\n[init]\n defaultBranch = main\n[protocol \"inaya\"]\n allow = always\n[filter \"lfs\"]\n clean = git-lfs clean -- %f\n smudge = git-lfs smudge -- %f\n process = git-lfs filter-process\n required = true\n"); const home = path.join(tmp, "home"); mkdirSync(home); const env = { ...process.env, INAYA_CODE_HOME: home, GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_NOSYSTEM: "1", PATH: `${tmp}${path.delimiter}${process.env.PATH}` };
  const run = (cmd, args, { cwd = tmp, input, fail } = {}) => new Promise((res, rej) => { const c = execFile(cmd, args, { cwd, env, maxBuffer: 1e9 }, (e, o, er) => (!!e === !!fail ? res(o + er) : rej(new Error(`${args.join(" ")}\n${o}${er}`)))); if (input) c.stdin.end(input); });
  const { token } = await web("token.create", { scope: "write", days: 30, label: "pc" }); const key = path.join(tmp, "k.inayakey"); writeFileSync(key, await C.makeBackup({ role: "member", identity: v.identity, ring: v.ring }, "a long password 1")); await run(process.execPath, [`${bin}/inaya-code.mjs`, "connect", "--backup", key, "--server", w.url], { input: `${token}\na long password 1\n` });
  await run("git", ["clone", "-q", "inaya://acme-software-ltd/falcon", "f"]); const cwd = path.join(tmp, "f"); await run("git", ["lfs", "install", "--local"], { cwd }); await run("git", ["lfs", "track", "*.mp4"], { cwd });
  for (const [name, bytes, parts] of [["heavy.bin", 5 * PART, 6], ["film.mp4", 4 * PART, 4]]) {
    writeFileSync(path.join(cwd, name), randomBytes(bytes)); await run("git", ["add", "."], { cwd }); await run("git", ["commit", "-qm", name], { cwd }); let ok = 0; w.hook({ blob: (q) => (q.method === "PUT" && ++ok > 3 ? "fail" : null) }); await run("git", ["push", "origin", "main"], { cwd, fail: true });
    let again = 0; w.hook({ blob: (q) => { if (q.method === "PUT") again++; } }); const said = await run("git", ["push", "origin", "main"], { cwd }); w.hook({}); if (name === "heavy.bin") assert.match(said, /continuing an upload that was interrupted: 50%/); assert.ok(again <= parts - 3 + 1, `${name}: ${again} parts sent again`); // + the small commit after a big file
    assert.deepEqual(readdirSync(path.join(cwd, ".git/inaya")).filter((f) => f.startsWith("unsent")), [], "nothing is left behind"); assert.deepEqual(readdirSync(path.join(cwd, ".git/inaya/tmp")), []);
  }
  await run("git", ["clone", "-q", "inaya://acme-software-ltd/falcon", "g"]); for (const f of ["heavy.bin", "film.mp4"]) assert.ok(readFileSync(path.join(cwd, f)).equals(readFileSync(path.join(tmp, "g", f)))); assert.ok(existsSync(path.join(tmp, "g")));
});
