// What the desktop app's buttons do, with real git, on Windows, macOS and Linux.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { world } from "./world.mjs";
import * as C from "../src/client.js";
const tmp = mkdtempSync(path.join(os.tmpdir(), "inaya code app ")); // a space on purpose
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, "gc"); process.env.GIT_CONFIG_NOSYSTEM = "1"; writeFileSync(process.env.GIT_CONFIG_GLOBAL, "[core]\n autocrlf = false\n"); process.env.INAYA_CODE_SHELL_HOME = tmp;
const ops = await import("../desktop/ops.mjs"); const as = (n) => { process.env.INAYA_CODE_HOME = path.join(tmp, n, "settings"); ops.installLaunchers({ version: "1" }); }; const w = await world(); after(() => w.close()); const PASS = "backup password 9";
async function join(member, keys, n) { as(n); const f = path.join(tmp, `${n}.inayakey`); writeFileSync(f, await C.makeBackup({ role: "member", ...keys }, PASS)); const { token } = await w.web(member)("token.create", { scope: "write", days: 7 }); return ops.connectHere({ token, password: PASS, file: f, server: w.url }); }
const big = randomBytes(21 * 1024 * 1024);
const SECRET = "both people agreed on this exact line 7f3a91";
test("buttons: connect, add a folder, get it elsewhere, send, get latest, two people in one line", async () => {
  assert.equal((await ops.tools()).git, true); const ana = await w.person("ana@acme.test", "owner"), ben = await w.person("ben@acme.test"); const v = await C.prepareVault(); await C.switchOn(w.web(ana), String(ana._id), v); const { slug } = await join(ana, v, "ana");
  const code = path.join(tmp, "My shop"); mkdirSync(code); writeFileSync(path.join(code, "index.js"), "one\ntwo\nthree\n"); writeFileSync(path.join(code, "film.bin"), big); await ops.addFolder({ slug, folder: code, name: "My-shop" }); const lfs = (await ops.tools()).lfs;
  await assert.rejects(ops.addFolder({ slug, folder: code, name: "again" }), /already in Inaya Code/); let o = await ops.overview(slug); assert.equal(o.projects[0].here[0].folder, code); assert.equal(o.projects[0].here[0].changed, 0);
  const inv = await C.invite(w.web(ana), v.ring, String(ben._id)); const j = await C.openInvitation(w.web(ben), C.parseInvite(inv.code)); await j.finish(); await join(ben, j, "ben"); const { folder } = await ops.getProject({ slug, name: "My-shop", into: tmp }); assert.notEqual(folder, code); assert.ok(readFileSync(path.join(folder, "film.bin")).equals(big)); if (lfs) assert.match(execFileSync("git", ["show", "HEAD:film.bin"], { cwd: folder }).toString(), /git-lfs/);
  writeFileSync(path.join(folder, "index.js"), "one\nBEN\nthree\n"); await ops.send({ slug, folder, message: "ben's change" }); as("ana"); writeFileSync(path.join(code, "other.txt"), "x"); assert.equal((await ops.latest({ slug, folder: code })).conflicts, 0); assert.match(readFileSync(path.join(code, "index.js"), "utf8"), /BEN/); assert.ok(existsSync(path.join(code, "other.txt")));
  writeFileSync(path.join(code, "index.js"), "one\nANA\nthree\n"); await ops.send({ slug, folder: code, message: "" }); as("ben"); writeFileSync(path.join(folder, "index.js"), "one\nBEN2\nthree\n"); await assert.rejects(ops.send({ slug, folder }), /Someone else sent changes first/); assert.equal((await ops.latest({ slug, folder })).conflicts, 1); await assert.rejects(ops.send({ slug, folder }), /two people/);
  writeFileSync(path.join(folder, "index.js"), `one\n${SECRET}\nthree\n`); execFileSync("git", ["add", "."], { cwd: folder }); await ops.send({ slug, folder }); as("ana"); await ops.latest({ slug, folder: code }); assert.match(readFileSync(path.join(code, "index.js"), "utf8"), new RegExp(SECRET));
  // A long line, because any 4 letters turn up by chance now and then in this many megabytes of encrypted data.
  const all = await w.everything(); assert.equal(all.indexOf(SECRET), -1);
  assert.equal(all.indexOf(Buffer.from("PACK\0\0\0\x02", "latin1")), -1, "a git pack reached the server unencrypted");
});
test("a folder that already uses git keeps its history and its first address", async () => { as("ana"); const slug = ops.list()[0].slug; const f = path.join(tmp, "old"); mkdirSync(f); const g = async (...a) => (await promisify(execFile)("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: f, env: { ...process.env, PATH: `${path.join(process.env.INAYA_CODE_HOME, "bin")}${path.delimiter}${process.env.PATH}` } })).stdout; await g("init", "-qb", "main"); for (const x of ["1", "2"]) { writeFileSync(path.join(f, "f"), x); await g("add", "."); await g("commit", "-qm", x); } await g("branch", "side"); await g("tag", "v1"); await g("remote", "add", "origin", "https://example.com/x.git"); await ops.addFolder({ slug, folder: f, name: "old" }); assert.match((await g("ls-remote", "inaya")).replace(/\n/g, " ") , /refs\/heads\/main.*refs\/heads\/side.*refs\/tags\/v1/); assert.match(await g("remote", "-v"), /origin\s+https:\/\/example/); });
test("terminal button adds one line, once", { skip: process.platform === "win32" }, async () => { await ops.terminal(); await ops.terminal(); const f = path.join(tmp, process.platform === "darwin" ? ".zprofile" : ".profile"); assert.equal(readFileSync(f, "utf8").split("# Inaya Code").length, 2); });
test("disconnect removes the keys", () => { as("ana"); const slug = ops.list()[0].slug; ops.forget(slug); assert.equal(ops.list().length, 0); assert.doesNotMatch(readFileSync(path.join(process.env.INAYA_CODE_HOME, "config.json"), "utf8"), /priv|inc_/); });
