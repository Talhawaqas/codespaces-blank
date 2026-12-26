// A very large project, a lost computer, a lost password and lost keys, with the real git and the website's real service.
// LARGE_FILES, LARGE_COMMITS and LARGE_MB make it bigger or smaller.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { world } from "./world.mjs";
import * as C from "../src/client.js";

const FILES = Number(process.env.LARGE_FILES) || 12000, COMMITS = Number(process.env.LARGE_COMMITS) || 1500, MB = Number(process.env.LARGE_MB) || 60;
const bin = fileURLToPath(new URL("../bin", import.meta.url)); const tmp = mkdtempSync(path.join(os.tmpdir(), "inaya-large-")); const sep = process.platform === "win32" ? ";" : ":";
const shims = path.join(tmp, "path"); mkdirSync(shims); for (const n of ["git-remote-inaya", "inaya-code"]) { const f = path.join(shims, n); writeFileSync(f, `#!/bin/sh\nexec "${process.execPath.replace(/\\/g, "/")}" "${path.join(bin, `${n}.mjs`).replace(/\\/g, "/")}" "$@"\n`); chmodSync(f, 0o755); }
const gitcfg = path.join(tmp, "gitconfig"); writeFileSync(gitcfg, "[user]\n name = Test\n email = test@example.com\n[init]\n defaultBranch = main\n[core]\n autocrlf = false\n[protocol \"inaya\"]\n allow = always\n[gc]\n auto = 0\n");
const w = await world(); after(async () => { await w.close(); for (const d of [tmp, w.dir]) rmSync(d, { recursive: true, force: true }); }); const PASS = "a long backup password 1", RPASS = "recovery password 22";
class Computer { constructor(name) { this.home = path.join(tmp, name, "home"); this.dir = path.join(tmp, name, "work"); mkdirSync(this.dir, { recursive: true }); this.env = { ...process.env, INAYA_CODE_HOME: this.home, GIT_CONFIG_GLOBAL: gitcfg, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", PATH: `${shims}${sep}${process.env.PATH}` }; }
  run(cmd, args, { cwd = this.dir, input, fail } = {}) { return new Promise((res, rej) => { const c = execFile(cmd, args, { cwd, env: this.env, maxBuffer: 1e9 }, (e, out, err) => { const all = `${out}${err}`; if (fail) (e ? res(all) : rej(new Error(`should have failed: ${args.join(" ")}`))); else e ? rej(new Error(`${cmd} ${args.join(" ")}\n${all.slice(-3000)}`)) : res(all); }); c.stdin.on("error", () => {}); c.stdin.end(input || ""); }); }
  git(args, o) { return this.run("git", args, o); } cli(args, o) { return this.run(process.execPath, [path.join(bin, "inaya-code.mjs"), ...args], o); } p(n) { return path.join(this.dir, n); } }
async function connect(pc, who, { backup = who.backup, pass = PASS, fail } = {}) { const { token } = await w.web(who.member)("token.create", { scope: "write", days: 30, label: "test" }); who.token = token; const f = path.join(pc.dir, `k${Date.now()}.inayakey`); writeFileSync(f, backup); return pc.cli(["connect", "--backup", f, "--server", w.url], { input: `${token}\n${pass}\n`, fail }); }
const join_ = async (admin, ring, who, pass = PASS) => { const j = await C.openInvitation(w.web(who.member), C.parseInvite((await C.invite(w.web(admin.member), ring, String(who.member._id))).code)); who.backup = await C.makeBackup({ role: "member", identity: j.identity, ring: j.ring, label: "x" }, pass); await j.finish(); };
const ana = new Computer("ana"), ben = new Computer("ben"); const P = {}; let ring; const took = {}; const timed = async (n, f) => { const t = Date.now(); const r = await f(); took[n] = Math.round((Date.now() - t) / 100) / 10; return r; };
const heads = async (pc, d) => (await pc.git(["rev-parse", "main"], { cwd: d })).trim(); const treeOf = async (pc, d, ref = "HEAD") => (await pc.git(["rev-parse", `${ref}^{tree}`], { cwd: d })).trim();

test("a very large project: sent, received elsewhere, identical, and small changes stay quick", { timeout: 600000 }, async () => {
  const owner = await w.person("ana@acme.test", "owner"); const v = await C.prepareVault(); ring = v.ring; P.ana = { member: owner, backup: await C.makeBackup({ role: "member", identity: v.identity, ring, label: "Ana" }, PASS), recovery: await C.makeBackup({ role: "recovery", identity: v.recovery, ring, label: "Company" }, RPASS) }; await C.switchOn(w.web(owner), String(owner._id), v);
  await w.deps.orgs.updateOne({ _id: w.orgId }, { $set: { "code.plan": { id: "1tb", limitBytes: 1e12, paidUntil: "2999-01-01T00:00:00.000Z" } } }); await connect(ana, P.ana); await ana.cli(["create", "monolith"]);
  const d = ana.p("monolith"); mkdirSync(d); await ana.git(["init", "-q"], { cwd: d }); const imp = spawn("git", ["fast-import", "--quiet"], { cwd: d, env: ana.env }); const put = (b) => imp.stdin.write(b) || new Promise((r) => imp.stdin.once("drain", r)); const data = async (b) => { await put(`data ${b.length}\n`); await put(b); await put("\n"); };
  const names = Array.from({ length: FILES }, (_, i) => `pkg-${i % 80}/src/${i % 23}/Fichier été 文件 ${i}.ts`); const each = Math.floor((MB * 1e6 * 0.7) / FILES);
  await put("commit refs/heads/main\ncommitter T <t@example.com> 1700000000 +0000\n"); await data(Buffer.from("start")); for (const n of names) { await put(`M 100644 inline "${n}"\n`); await data(randomBytes(each)); } await put('M 100644 inline "assets/video.bin"\n'); await data(randomBytes(Math.floor(MB * 1e6 * 0.3))); await put("\n");
  for (let i = 1; i < COMMITS; i++) { await put(`commit refs/heads/main\nmark :${i}\ncommitter T <t@example.com> ${1700000000 + i * 60} +0000\n`); await data(Buffer.from(`change ${i}`)); await put(`M 100644 inline "${names[(i * 37) % FILES]}"\n`); await data(Buffer.from(`version ${i}\n`.repeat(20))); if (i % 10 === 0) await put(`\nreset refs/heads/feature/${i}\nfrom :${i}\n`); await put("\n"); }
  imp.stdin.end(); assert.equal(await new Promise((r) => imp.on("close", r)), 0); await ana.git(["reset", "-q", "--hard"], { cwd: d }); await ana.git(["remote", "add", "origin", "inaya://acme-software-ltd/monolith"], { cwd: d });
  await timed("first send", () => ana.git(["push", "-q", "origin", "--all"], { cwd: d })); P.ben = { member: await w.person("ben@acme.test") }; await join_(P.ana, ring, P.ben); await connect(ben, P.ben); await timed("first receive", () => ben.cli(["clone", "monolith", "m"]));
  const m = ben.p("m"); assert.equal(await heads(ben, m), await heads(ana, d)); assert.equal(await treeOf(ben, m), await treeOf(ana, d)); assert.equal((await ben.git(["status", "--porcelain"], { cwd: m })).trim(), ""); assert.equal((await ben.git(["rev-list", "--count", "main"], { cwd: m })).trim(), String(COMMITS));
  assert.equal((await ben.git(["branch", "-r"], { cwd: m })).split("\n").filter((l) => /feature\//.test(l)).length, Math.floor((COMMITS - 1) / 10)); await ben.git(["fsck", "--connectivity-only"], { cwd: m });
  writeFileSync(path.join(m, "one.txt"), "one line\n"); await ben.git(["add", "one.txt"], { cwd: m }); await ben.git(["commit", "-qm", "one"], { cwd: m }); await timed("small send", () => ben.git(["push", "-q"], { cwd: m })); await timed("small receive", () => ana.git(["pull", "-q", "--ff-only", "origin", "main"], { cwd: d })); assert.equal(await heads(ben, m), await heads(ana, d));
  assert.ok(took["small send"] < 20 && took["small receive"] < 20, JSON.stringify(took)); const raw = await w.everything(); for (const s of ["pkg-", "Fichier", "change 7", "monolith", "feature/"]) assert.ok(!raw.includes(Buffer.from(s)), `the server saw ${s}`);
});

test("the computer is switched off in the middle of sending: nothing is broken and sending again works", { timeout: 300000 }, async () => {
  const d = ana.p("monolith"); const before = await heads(ana, d); let parts = 0;
  for (const stopAt of [1, 3]) { parts = 0; let cut = false; /* a new big file each time: parts that arrived before the cut are used again, and too few would be left to cut a second time */ writeFileSync(path.join(d, `heavy${stopAt}.bin`), randomBytes(40e6)); await ana.git(["add", "."], { cwd: d }); await ana.git(["commit", "-qm", "heavy"], { cwd: d }); await new Promise((done) => { const c = spawn("git", ["push", "-q", "origin", "main"], { cwd: d, env: ana.env, detached: true }); w.hook({ blob: (q) => { if (q.method === "PUT" && ++parts === stopAt) { try { process.kill(-c.pid, "SIGKILL"); cut = true; } catch { /* already gone */ } } } }); c.on("close", done); }); w.hook({}); assert.ok(cut, "the send was really cut off"); await ben.git(["fetch", "-q"], { cwd: ben.p("m") }); assert.equal((await ben.git(["rev-parse", "origin/main"], { cwd: ben.p("m") })).trim(), before, "half a delivery is never shown"); }
  await ana.git(["push", "-q", "origin", "main"], { cwd: d }); await ben.git(["pull", "-q", "--ff-only"], { cwd: ben.p("m") }); assert.equal(await treeOf(ben, ben.p("m")), await treeOf(ana, d));
});

test("many people sending to the large project at the same moment: every change is kept", { timeout: 300000 }, async () => {
  const crew = await Promise.all(["c1", "c2", "c3"].map(async (n) => { const who = P[n] = { member: await w.person(`${n}@acme.test`) }; return { n, who, pc: new Computer(n) }; })); for (const c of crew) { await join_(P.ana, ring, c.who); await connect(c.pc, c.who); } await Promise.all(crew.map((c) => c.pc.git(["clone", "-q", "--single-branch", "inaya://acme-software-ltd/monolith", "m"])));
  await Promise.all(crew.map(async (c) => { const cwd = c.pc.p("m"); for (let i = 0; i < 3; i++) { writeFileSync(path.join(cwd, `${c.n}-${i}.txt`), `${c.n} ${i}\n`); await c.pc.git(["add", "."], { cwd }); await c.pc.git(["commit", "-qm", `${c.n} ${i}`], { cwd }); for (let t = 0; ; t++) { try { await c.pc.git(["push", "-q", "origin", "main"], { cwd }); break; } catch (e) { if (t > 25) throw e; await c.pc.git(["pull", "-q", "--rebase", "origin", "main"], { cwd }); } } } }));
  await ben.git(["pull", "-q", "--ff-only"], { cwd: ben.p("m") }); for (const c of crew) for (let i = 0; i < 3; i++) assert.equal(readFileSync(ben.p(`m/${c.n}-${i}.txt`), "utf8"), `${c.n} ${i}\n`);
});

test("a computer is lost: its access ends at once, a new one opens everything with the backup file", { timeout: 300000 }, async () => {
  const d = ben.p("m"); const { tokens } = await w.web(P.ben.member)("token.list"); assert.ok(tokens.length >= 1, "the access code of the lost computer is listed"); for (const t of tokens) await w.web(P.ben.member)("token.revoke", { tokenId: t.tokenId });
  assert.match(await ben.git(["fetch"], { cwd: d, fail: true }), /expired or was removed/); assert.match(await ben.git(["push"], { cwd: d, fail: true }), /expired or was removed/);
  const fresh = new Computer("ben-new"); await connect(fresh, P.ben); await fresh.git(["clone", "-q", "--single-branch", "inaya://acme-software-ltd/monolith", "m"]); await ana.git(["pull", "-q", "--ff-only", "origin", "main"], { cwd: ana.p("monolith") }); assert.equal(await treeOf(fresh, fresh.p("m")), await treeOf(ana, ana.p("monolith"))); assert.match(await ben.git(["fetch"], { cwd: d, fail: true }), /expired or was removed/);
});

test("a wrong password or a damaged backup file opens nothing and says so plainly", async () => {
  const pc = new Computer("wrong"); for (const pass of ["wrong password 123", `${PASS} `, PASS.toUpperCase()]) await assert.rejects(C.openBackup(P.ben.backup, pass), /password is wrong/);
  const out = await connect(pc, P.ben, { pass: "wrong password 123", fail: true }); assert.match(out, /password is wrong/); assert.doesNotMatch(out, /\bat .*\.js:\d+/, "no program text for the customer"); assert.ok(!existsSync(path.join(pc.home, "config.json")) || !readFileSync(path.join(pc.home, "config.json"), "utf8").includes("priv"));
  const t = P.ben.backup; for (const bad of ["", "hello", t.slice(0, -40), t.slice(0, 200), t.replace(/[A-Za-z0-9_-]{30,}/, (x) => x.slice(0, 9) + (x[9] === "A" ? "B" : "A") + x.slice(10)), "{}", "null", JSON.stringify([1])]) await assert.rejects(C.openBackup(bad, PASS), (e) => { assert.doesNotMatch(e.message, /undefined|JSON|Unexpected|null|Cannot|OperationError|decrypt/i, `not a message for a customer: ${e.message}`); return e.message.length > 10; }, bad.slice(0, 20));
});

test("a person forgets the password: a new invitation gives access back; the old file opens nothing new", { timeout: 300000 }, async () => {
  const old = P.c1.backup; await join_(P.ana, ring, P.c1, "a completely new password 9"); const pc = new Computer("c1-new"); await connect(pc, P.c1, { pass: "a completely new password 9" }); await pc.git(["clone", "-q", "--single-branch", "inaya://acme-software-ltd/monolith", "m"]); assert.equal(await treeOf(pc, pc.p("m")), await treeOf(ana, ana.p("monolith")));
  const again = new Computer("c1-old"); const out = await connect(again, P.c1, { backup: old }).then(() => again.git(["ls-remote", "inaya://acme-software-ltd/monolith"], { fail: true }), (e) => e.message); assert.match(out, /isn't the one registered for you|new backup|doesn't belong/i);
});

test("the owner loses the computer, the backup and the password: the company recovery file brings everything back", { timeout: 300000 }, async () => {
  const want = await treeOf(ana, ana.p("monolith")); await assert.rejects(C.openBackup(P.ana.recovery, PASS), /password is wrong/); const r = await C.recover(w.web(P.ana.member), await C.openBackup(P.ana.recovery, RPASS)); P.ana.backup = await C.makeBackup({ role: "member", identity: r.identity, ring: r.ring }, "owner starts again 77"); await r.finish();
  const pc = new Computer("ana-new"); await connect(pc, P.ana, { pass: "owner starts again 77" }); await pc.git(["clone", "-q", "--single-branch", "inaya://acme-software-ltd/monolith", "m"]); assert.equal(await treeOf(pc, pc.p("m")), want); assert.match(await ana.git(["fetch"], { cwd: ana.p("monolith"), fail: true }), /isn't the one registered for you/);
  ring = r.ring; const n = await C.rotate(w.web(P.ana.member), ring); ring = n.ring; await pc.git(["fetch", "-q"], { cwd: pc.p("m") }).catch(async () => { P.ana.backup = await C.makeBackup({ role: "member", identity: r.identity, ring }, "owner starts again 77"); await connect(pc, P.ana, { pass: "owner starts again 77" }); await pc.git(["fetch", "-q"], { cwd: pc.p("m") }); });
  console.log("large", JSON.stringify({ files: FILES, commits: COMMITS, MB, seconds: took, stored: Math.round(w.files().reduce((k, f) => k + readFileSync(f).length, 0) / 1e6) }));
});
