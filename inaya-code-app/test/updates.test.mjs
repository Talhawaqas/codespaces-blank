// Updates: only a list we signed, never an older one, and only a file that is exactly the published one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process"; import os from "node:os"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { check, download, fileFor, newer, openList, signList } from "../src/updates.js";
const pair = () => { const k = generateKeyPairSync("ed25519"); return { priv: k.privateKey, pub: k.publicKey.export({ format: "jwk" }).x }; }; const ours = pair(), thief = pair(); const app = randomBytes(300_000); const f = (name, b = app) => ({ name, size: b.length, sha256: createHash("sha256").update(b).digest("hex") });
const list = (o = {}) => ({ version: "0.2.0", n: 5, date: "2026-12-25", files: [f("Inaya Code Setup 0.2.0.exe"), f("Inaya Code-0.2.0-arm64.dmg"), f("Inaya Code-0.2.0.dmg"), f("Inaya Code-0.2.0.AppImage"), f("inaya-code_0.2.0_amd64.deb")], ...o }); const serve = (text) => async () => new Response(text); const base = { current: "0.1.0", keys: [ours.pub], platform: "win32", arch: "x64" };
const tmp = () => mkdtempSync(path.join(os.tmpdir(), "inaya-up-"));

test("a signed list offers the right file for each computer", async () => {
  const r = await check({ ...base, get: serve(signList(list(), ours.priv)) }); assert.deepEqual([r.update.version, r.update.file.name, r.state], ["0.2.0", "Inaya Code Setup 0.2.0.exe", { n: 5 }]); assert.equal(fileFor(list(), "darwin", "arm64").name, "Inaya Code-0.2.0-arm64.dmg"); assert.equal(fileFor(list(), "darwin", "x64").name, "Inaya Code-0.2.0.dmg"); assert.match(fileFor(list(), "linux", "x64").name, /deb$|AppImage$/);
  assert.equal((await check({ ...base, current: "0.2.0", get: serve(signList(list(), ours.priv)) })).update, null); assert.equal((await check({ ...base, current: "0.10.0", get: serve(signList(list(), ours.priv)) })).update, null); assert.ok(newer("0.10.0", "0.9.9")); assert.equal((await check({ ...base, keys: [], get: () => { throw new Error("must not ask"); } })).off, true);
});
test("a stranger's list, a changed list and an older list are refused", async () => {
  await assert.rejects(check({ ...base, get: serve(signList(list({ version: "9.0.0" }), thief.priv)) }), /isn't signed by Inaya/); const t = JSON.parse(signList(list(), ours.priv)); t.body = t.body.replace("0.2.0", "0.3.0"); await assert.rejects(check({ ...base, get: serve(JSON.stringify(t)) }), /isn't signed/);
  await assert.rejects(check({ ...base, state: { n: 6 }, get: serve(signList(list(), ours.priv)) }), /older than one/); await assert.rejects(check({ ...base, get: serve("<html>") }), /damaged/); assert.throws(() => openList(signList(list({ files: [{ name: "../../evil.exe", size: 1, sha256: "a".repeat(64) }] }), ours.priv), [ours.pub]), /damaged/);
  assert.ok((await check({ ...base, keys: [thief.pub, ours.pub], get: serve(signList(list(), ours.priv)) })).update, "while a key is being replaced both work");
});
test("a file that isn't exactly the published one is deleted", async () => {
  const d = tmp(); const file = f("Inaya Code Setup 0.2.0.exe"); let asked; const p = await download({ file, folder: d, get: async (u) => { asked = u; return new Response(app); } }); assert.ok(readFileSync(p).equals(app)); assert.match(asked, /Inaya\.Code\.Setup\.0\.2\.0\.exe$/);
  const bad = Buffer.from(app); bad[9] ^= 1; for (const b of [bad, Buffer.concat([app, app]), app.subarray(0, 100)]) { const e = tmp(); await assert.rejects(download({ file, folder: e, get: async () => new Response(b) }), /isn't the one Inaya published/); assert.deepEqual(readdirSync(e), []); }
});
test("the release step writes fingerprints, and never signs with a key the app doesn't know", () => {
  const d = tmp(); writeFileSync(path.join(d, "Inaya Code Setup 0.2.0.exe"), app); const s = fileURLToPath(new URL("../scripts/release-files.mjs", import.meta.url)); const env = { ...process.env, INAYA_CODE_UPDATE_KEY: "" }; execFileSync(process.execPath, [s, d, "0.2.0", "5"], { env }); assert.equal(readFileSync(path.join(d, "SHA256SUMS.txt"), "utf8"), `${f("x").sha256}  Inaya Code Setup 0.2.0.exe\n`); assert.ok(!existsSync(path.join(d, "updates.json")));
  assert.throws(() => execFileSync(process.execPath, [s, d, "0.2.0", "5"], { env: { ...env, INAYA_CODE_UPDATE_KEY: thief.priv.export({ type: "pkcs8", format: "pem" }) }, stdio: "pipe" }), /isn't one the app accepts/);
});
