// test/pqc-hybrid.test.mjs -- the post-quantum half (ML-KEM-768) of file requests, Secure Notes and Inaya Code: it is really used, really needed to
// open a box, cannot be stripped, and everything locked before it existed still opens (fixtures/pre-pqc-keys.json was made with the older code).
import test from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs";
import * as crypto from "node:crypto";
import { ml_kem768 } from "../src/lib/pqc/mlkem768.js";
import * as F from "../src/lib/filerequests/clientCrypto.js"; import * as N from "../src/lib/notes/client/crypto.js"; import * as K from "../src/lib/code/private/core.js";
const old = JSON.parse(readFileSync(new URL("./fixtures/pre-pqc-keys.json", import.meta.url))); const te = new TextEncoder(); const td = new TextDecoder();
const P = "correct horse battery"; const FAST = { iterations: 210_000 }; const flip = (s, i) => s.slice(0, i) + (s[i] === "A" ? "B" : "A") + s.slice(i + 1);

test("ML-KEM-768 has the FIPS 203 sizes, agrees with itself, and gives a different secret for a changed ciphertext or a wrong key", () => {
  const a = ml_kem768.keygen(new Uint8Array(64).fill(1)); const b = ml_kem768.keygen();
  assert.deepEqual([a.publicKey.length, a.secretKey.length], [1184, 2400]);
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(a.publicKey); assert.deepEqual([cipherText.length, sharedSecret.length], [1088, 32]);
  const hex = (x) => Buffer.from(x).toString("hex"); assert.equal(hex(ml_kem768.decapsulate(cipherText, a.secretKey)), hex(sharedSecret));
  assert.notEqual(hex(ml_kem768.decapsulate(cipherText, b.secretKey)), hex(sharedSecret)); const bad = cipherText.slice(); bad[9] ^= 1; assert.notEqual(hex(ml_kem768.decapsulate(bad, a.secretKey)), hex(sharedSecret));
  assert.equal(hex(ml_kem768.keygen(new Uint8Array(64).fill(1)).publicKey), hex(a.publicKey), "same seed, same key");
});

test("OpenSSL opens what we lock, and we open what OpenSSL locks", { skip: typeof crypto.encapsulate !== "function" && "needs Node 24.7 or newer" }, () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ml-kem-768"); const raw = new Uint8Array(publicKey.export({ type: "spki", format: "der" })).slice(-1184); const hex = (x) => Buffer.from(x).toString("hex");
  const a = ml_kem768.encapsulate(raw); assert.equal(hex(crypto.decapsulate(privateKey, a.cipherText)), hex(a.sharedSecret));
  const mine = ml_kem768.keygen(); const head = publicKey.export({ type: "spki", format: "der" }).subarray(0, -1184); const pub = crypto.createPublicKey({ key: Buffer.concat([head, mine.publicKey]), type: "spki", format: "der" });
  const b = crypto.encapsulate(pub); assert.equal(hex(ml_kem768.decapsulate(new Uint8Array(b.ciphertext), mine.secretKey)), hex(b.sharedKey));
});

test("file requests: new uploads use both halves, and neither half alone opens them", async () => {
  const k = await F.generateRequestKeys(P, FAST); assert.ok(F.isValidKem(k.publicKeyJwk.kem)); const priv = await F.unwrapPrivateKey(k.wrappedPrivateKey, P);
  const up = await F.encryptForRequest(k.publicKeyJwk, te.encode("hello"), { name: "a.txt" }, "r1"); const env = JSON.parse(up.keyEnvelope); assert.equal(env.v, 2); assert.ok(F.isValidBoxKey(env));
  assert.equal(td.decode((await F.decryptFromRequest(priv, up.keyEnvelope, up.ciphertext, "r1")).bytes), "hello");
  await assert.rejects(F.decryptFromRequest(priv.ec, up.keyEnvelope, up.ciphertext, "r1"), /post-quantum/, "the elliptic key alone is not enough");
  await assert.rejects(F.decryptFromRequest({ ...priv, kemSecret: ml_kem768.keygen().secretKey }, up.keyEnvelope, up.ciphertext, "r1"), undefined, "nor with another post-quantum key");
  const other = await F.unwrapPrivateKey((await F.generateRequestKeys(P, FAST)).wrappedPrivateKey, P);
  await assert.rejects(F.decryptFromRequest({ ...priv, ec: other.ec }, up.keyEnvelope, up.ciphertext, "r1"), undefined, "nor the post-quantum key alone");
  for (const change of [{ kem: flip(env.kem, 20) }, { v: 1 }, { v: 1, kem: undefined }]) await assert.rejects(F.decryptFromRequest(priv, JSON.stringify({ ...env, ...change }), up.ciphertext, "r1"), undefined, JSON.stringify(Object.keys(change)));
});

test("file requests made before still open, and an uploader can still use an older key", async () => {
  const priv = await F.unwrapPrivateKey(old.request.wrappedPrivateKey, old.passphrase);
  const r = await F.decryptFromRequest(priv, old.request.envelope, new Uint8Array(Buffer.from(old.request.ciphertext, "base64")), "req-old"); assert.equal(td.decode(r.bytes), "made before post-quantum"); assert.equal(r.meta.name, "old.txt");
  const up = await F.encryptForRequest(old.request.publicKeyJwk, te.encode("x"), {}, "req-old"); assert.equal(JSON.parse(up.keyEnvelope).v, 1); assert.equal(td.decode((await F.decryptFromRequest(priv, up.keyEnvelope, up.ciphertext, "req-old")).bytes), "x");
});

test("notes: a new vault is hybrid; an older vault keeps its notes and gains the new half", async () => {
  const mine = await N.createVaultKeys(P, FAST); assert.ok(mine.vault.publicKeyJwk.kem && mine.vault.encKemSeed); const raw = new Uint8Array(32).fill(9);
  const env = await N.sealNoteKey(mine.vault.publicKeyJwk, raw, "n1", 1, "A@x.test"); assert.equal(env.v, 2); const again = await N.openVault(mine.vault, P);
  assert.deepEqual(await N.exportNoteKey(await N.openNoteKey(again.privateKey, env, "n1", 1, "a@x.test")), raw); await assert.rejects(N.openNoteKey(again.privateKey, env, "n2", 1, "a@x.test"));
  const s = await N.openVault(old.notes.vault, old.passphrase); const up = await N.addKem(s); const seven = new Uint8Array(32).fill(7);
  assert.deepEqual(await N.exportNoteKey(await N.openNoteKey(up.session.privateKey, old.notes.envelope, "note1", 1, "a@x.test")), seven, "an old note opens after the upgrade");
  const vault = { ...old.notes.vault, publicKeyJwk: { ...old.notes.vault.publicKeyJwk, kem: up.kem }, encKemSeed: up.encKemSeed }; const s2 = await N.openVault(vault, old.passphrase);
  const e2 = await N.sealNoteKey(vault.publicKeyJwk, raw, "n3", 1, "a@x.test"); assert.equal(e2.v, 2); assert.deepEqual(await N.exportNoteKey(await N.openNoteKey(s2.privateKey, e2, "n3", 1, "a@x.test")), raw);
  const swapped = await N.openVault({ ...vault, publicKeyJwk: { ...vault.publicKeyJwk, kem: mine.vault.publicKeyJwk.kem } }, old.passphrase); assert.equal(swapped.publicKeyJwk.kem, up.kem, "our own public half comes from our own seed, not from the server");
  assert.notEqual(await N.fingerprint(vault.publicKeyJwk), await N.fingerprint(old.notes.vault.publicKeyJwk), "removing the half changes the fingerprint people compare");
});

test("Inaya Code: new keys are hybrid, both halves are needed, the weaker box is refused, and older keys still work", async () => {
  const id = await K.newIdentity(); assert.ok(K.isHybrid(id.pub)); assert.equal(id.pub.length, 1666); const box = await K.sealFor(id.pub, { a: 1 }, "t"); assert.equal(box.split(".")[0].length, 1538);
  assert.deepEqual(await K.openFor(id, box, "t"), { a: 1 }); await assert.rejects(K.openFor(id, box, "u")); await assert.rejects(K.openFor(id, flip(box, 500), "t"), undefined, "changed post-quantum part");
  const two = await K.newIdentity(); const [ec, seed] = id.priv.split("."); const [ec2, seed2] = two.priv.split(".");
  await assert.rejects(K.openFor({ ...id, priv: ec }, box, "t")); await assert.rejects(K.openFor({ ...id, priv: `${ec}.${seed2}` }, box, "t")); await assert.rejects(K.openFor({ ...id, priv: `${ec2}.${seed}` }, box, "t"));
  const weak = await K.sealFor(K.b64(K.unb64(id.pub).slice(0, 65)), { a: 1 }, "t"); await assert.rejects(K.openFor(id, weak, "t"), undefined, "a server can't make someone use the older kind");
  await assert.rejects(K.sealFor(id.pub.slice(0, 900), {}, "t"), /damaged/);
  const o = old.code; assert.equal(K.isHybrid(o.identity.pub), false); assert.deepEqual(await K.openRing(o.identity, o.ring.vaultId, o.sealed, o.ring), o.ring); assert.equal((await K.openSigner(o.identity, o.ring.vaultId, o.signer)).pub, o.signer.pub);
  assert.deepEqual(await K.openFor(o.identity, await K.sealFor(o.identity.pub, { b: 2 }, "t"), "t"), { b: 2 });
  const back = await K.openBackup(await K.makeBackup({ role: "member", identity: id, ring: o.ring, label: "x" }, P), P); assert.deepEqual(back.identity, id, "the backup file carries both halves");
});
