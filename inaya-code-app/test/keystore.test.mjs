// The keys on a computer are locked with a key that the system keeps. On Linux the test brings its own `secret-tool`;
// on Windows and Mac the real key store of the build machine is used.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os"; import path from "node:path"; import { pathToFileURL, fileURLToPath } from "node:url";
const tmp = mkdtempSync(path.join(os.tmpdir(), "inaya-keys-")); const bin = path.join(tmp, "bin"); mkdirSync(bin); const linux = process.platform === "linux"; const mod = pathToFileURL(fileURLToPath(new URL("../src/keystore.js", import.meta.url))).href;
if (linux) { writeFileSync(path.join(bin, "secret-tool"), `#!/bin/sh\nf="${tmp}/ring-$(printf %s "$*" | sed 's/.*place //')"\n[ -e "${tmp}/locked" ] && exit 1\nif [ "$1" = store ]; then cat > "$f"; else [ -e "$f" ] && cat "$f"; fi\n`); chmodSync(path.join(bin, "secret-tool"), 0o755); }
const run = (home, code, env = {}) => new Promise((res, rej) => { const e = { ...process.env, PATH: linux ? `${bin}${path.delimiter}${process.env.PATH}` : process.env.PATH, ...env }; for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k]; execFile(process.execPath, ["--input-type=module", "-e", `const k = await import(${JSON.stringify(mod)}); const home = ${JSON.stringify(home)}; const out = (x) => console.log(JSON.stringify(x)); ${code}`], { env: { ...e, INAYA_CODE_KEYSTORE: env.INAYA_CODE_KEYSTORE || "" } }, (err, o, se) => (err ? rej(new Error(se)) : res(JSON.parse(o)))); });
const place = (n) => { const h = path.join(tmp, n); mkdirSync(h); return h; };

test("locked by the system: nothing secret in the file, opens in another program, tied to its company", async () => {
  const h = place("a"); const box = await run(h, `out(k.lock(home, "vault1", { token: "inc_secret", ring: { a: 1 } }))`); assert.equal(box.kept, "system"); assert.doesNotMatch(JSON.stringify(box), /inc_secret/);
  assert.deepEqual(await run(h, `out(k.unlock(home, "vault1", ${JSON.stringify(box)}))`), { token: "inc_secret", ring: { a: 1 } }); await assert.rejects(run(h, `out(k.unlock(home, "vault2", ${JSON.stringify(box)}))`), /can't be opened/); await assert.rejects(run(place("b"), `out(k.unlock(home, "vault1", ${JSON.stringify(box)}))`), /key store/);
  for (const f of readdirSync(h)) assert.doesNotMatch(readFileSync(path.join(h, f), "utf8"), /inc_secret/);
});
test("several programs at the same moment make one key", async () => {
  const h = place("c"); const all = await Promise.all(Array.from({ length: 6 }, (_, i) => run(h, `out(k.lock(home, "v", { i: ${i} }))`))); const made = all.map((b, i) => [b, i]).filter(([b]) => b); assert.ok(made.length >= 1);
  for (const [b, i] of made) assert.deepEqual(await run(h, `out(k.unlock(home, "v", ${JSON.stringify(b)}))`), { i }); assert.ok(await run(h, `out(k.canLock(home))`)); assert.ok(!readdirSync(h).includes("device.lock"));
});
test("a passphrase for servers, and a plain file when there is nothing else", async () => {
  const h = place("d"); const env = { INAYA_CODE_KEY_PASSPHRASE: "correct horse" }; const box = await run(h, `out(k.lock(home, "v", { t: 1 }))`, env); assert.equal(box.kept, "passphrase"); assert.deepEqual(await run(h, `out(k.unlock(home, "v", ${JSON.stringify(box)}))`, env), { t: 1 });
  await assert.rejects(run(h, `out(k.unlock(home, "v", ${JSON.stringify(box)}))`, { INAYA_CODE_KEY_PASSPHRASE: "wrong" }), /is wrong/); await assert.rejects(run(h, `out(k.unlock(home, "v", ${JSON.stringify(box)}))`), /Set INAYA_CODE_KEY_PASSPHRASE/); assert.equal(await run(h, `out(k.lock(home, "v", {}))`, { INAYA_CODE_KEYSTORE: "file" }), null);
});
test("the keyring is locked: a plain reason, and nothing is overwritten", { skip: !linux }, async () => {
  const h = place("e"); const box = await run(h, `out(k.lock(home, "v", { t: 1 }))`); writeFileSync(path.join(tmp, "locked"), ""); await assert.rejects(run(h, `out(k.unlock(home, "v", ${JSON.stringify(box)}))`), /key store didn't answer/); assert.equal(await run(h, `out(k.lock(home, "v", { t: 2 }))`), null);
  rmSync(path.join(tmp, "locked")); assert.deepEqual(await run(h, `out(k.unlock(home, "v", ${JSON.stringify(box)}))`), { t: 1 });
});
test("connected before the key store was used: locked at the next use; the old app's file still opens; a closed keyring never replaces the key", { skip: !linux }, async () => {
  process.env.INAYA_CODE_KEYSTORE = "file"; const oldPath = process.env.PATH; process.env.PATH = `${bin}${path.delimiter}${oldPath}`; const h = place("f"); process.env.INAYA_CODE_HOME = h; const { world } = await import("./world.mjs"); const C = await import("../src/client.js"); const S = await import("../src/store.js"); const w = await world();
  try {
    const m = await w.person("ana@acme.test", "owner"); const web = w.web(m); const v = await C.prepareVault(); await C.switchOn(web, String(m._id), v); const token = async () => (await web("token.create", { scope: "write", days: 30, label: "x" })).token; const backupText = await C.makeBackup({ role: "member", identity: v.identity, ring: v.ring }, "a long password 1"); const file = () => readFileSync(path.join(h, "config.json"), "utf8");
    const { slug } = await S.connect({ server: w.url, token: await token(), backupText, password: "a long password 1" }); assert.match(file(), /inc_/); assert.equal(S.companies()[0].kept, "file"); delete process.env.INAYA_CODE_KEYSTORE; await S.session(slug); assert.doesNotMatch(file(), /inc_|"identity"|"ring"/); assert.equal(S.companies()[0].kept, "system"); assert.equal((await S.session(slug)).status.email, "ana@acme.test");
    const ring = readdirSync(tmp).filter((x) => x.startsWith("ring-")); const before = ring.map((x) => readFileSync(path.join(tmp, x), "utf8")); writeFileSync(path.join(tmp, "locked"), ""); assert.deepEqual(await run(h, `out([k.canLock(home, false), k.lock(home, "v", {}, false)])`), [false, null]); rmSync(path.join(tmp, "locked")); assert.deepEqual(ring.map((x) => readFileSync(path.join(tmp, x), "utf8")), before);
    S.disconnect(slug); assert.equal(S.companies().length, 0);
  } finally { await w.close(); process.env.PATH = oldPath; }
});
