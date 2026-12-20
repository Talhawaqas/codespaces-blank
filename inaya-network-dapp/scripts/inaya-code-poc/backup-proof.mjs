// Inaya Code, Phase 0 proof only (not product code): encrypts a Git engine dump with the Inaya Storage
// Protocol's chunked format (src/lib/chunkedStorage.js -> chunkedFile.js: PBKDF2 -> AES-256-GCM per piece,
// each encrypted piece split into alpha/beta halves), writes an authenticated manifest, verifies, restores.
//
// The "bucket" is a local directory standing in for Filebase (the chunked format's documented test backend
// hook), because this proof runs without production storage credentials. Running the same calls against the
// real bucket is an open Phase 0 item, done in the deployed environment.
//
// Usage: node backup-proof.mjs backup  <dump.zip> <bucketDir> <manifest.json> <tenantId> <engine@version>
//        node backup-proof.mjs restore <manifest.json> <bucketDir> <out.zip> <tenantId>
//        node backup-proof.mjs negative <manifest.json> <bucketDir>
// Keys come from INAYA_CODE_POC_PASSKEY and INAYA_CODE_POC_MANIFEST_KEY (hex), never from arguments or logs.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, cpSync } from "node:fs";
import { join, dirname } from "node:path";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { storeBytesChunked, readBytesChunked, setChunkedObjectBackendForTests, STORAGE_FORMAT } from "../../src/lib/chunkedStorage.js";

const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const need = (k) => { const v = process.env[k]; if (!v || !/^[0-9a-f]{64}$/.test(v)) throw new Error(`${k} must be 32 bytes hex`); return v; };
process.env.INTEGRATION_ENCRYPTION_KEY ||= randomBytes(32).toString("hex"); // upload-token HMAC only (PoC)

function dirBackend(root) {
  return {
    put: async (key, bytes) => { const p = join(root, key); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, Buffer.from(bytes)); return cidOf(bytes); },
    get: async (key) => new Uint8Array(readFileSync(join(root, key))),
    deletePrefix: async (prefix) => rmSync(join(root, prefix), { recursive: true, force: true }),
  };
}
const canon = (m) => JSON.stringify(m, Object.keys(m).sort());
const sign = (m) => createHmac("sha256", Buffer.from(need("INAYA_CODE_POC_MANIFEST_KEY"), "hex")).update(canon(m)).digest("hex");
const cidOf = (bytes) => "poc-" + sha256(Buffer.from(bytes)).slice(0, 46); // stand-in for the IPFS CID Filebase returns
function checkStoredManifests(root, m) {
  for (const [role, cid] of [["alpha", m.cidAlpha], ["beta", m.cidBeta]]) {
    if (cidOf(readFileSync(join(root, m.storage.prefix + role + ".json"))) !== cid) throw new Error(`stored ${role} manifest does not match its recorded CID`);
  }
}
function loadManifest(path, tenantId) {
  const { manifest, mac } = JSON.parse(readFileSync(path, "utf8"));
  if (!timingSafeEqual(Buffer.from(sign(manifest), "hex"), Buffer.from(mac, "hex"))) throw new Error("manifest signature invalid");
  if (tenantId && manifest.tenantId !== tenantId) throw new Error("manifest belongs to another tenant");
  return manifest;
}

const [cmd, ...a] = process.argv.slice(2);
if (cmd === "backup") {
  const [dump, bucket, out, tenantId, engine] = a; setChunkedObjectBackendForTests(dirBackend(bucket));
  const bytes = readFileSync(dump); const t0 = Date.now();
  const r = await storeBytesChunked({ orgId: tenantId, email: "inaya-code-backup@system", bytes, contentType: "application/zip", passkey: need("INAYA_CODE_POC_PASSKEY") });
  const manifest = { kind: "inaya-code-backup", version: 1, backupId: randomBytes(12).toString("hex"), tenantId, engine, createdAt: new Date().toISOString(), plainSha256: sha256(bytes), plainBytes: bytes.length, cidAlpha: r.cidAlpha, cidBeta: r.cidBeta, storage: r.storage };
  writeFileSync(out, JSON.stringify({ manifest, mac: sign(manifest) }, null, 2));
  const stored = readdirSync(join(bucket, r.storage.prefix), { recursive: true }).length;
  // integrity check straight after upload: read back through the protocol and compare
  const back = await readBytesChunked({ storage: r.storage }, need("INAYA_CODE_POC_PASSKEY"));
  console.log(JSON.stringify({ step: "backup", ok: sha256(back) === manifest.plainSha256, format: STORAGE_FORMAT, pieces: r.storage.pieces, objects: stored, mb: +(bytes.length / 1e6).toFixed(1), ms: Date.now() - t0 }));
} else if (cmd === "restore") {
  const [mf, bucket, out, tenantId] = a; setChunkedObjectBackendForTests(dirBackend(bucket));
  const m = loadManifest(mf, tenantId); const t0 = Date.now(); checkStoredManifests(bucket, m);
  const bytes = await readBytesChunked({ storage: m.storage }, need("INAYA_CODE_POC_PASSKEY"));
  if (sha256(bytes) !== m.plainSha256) throw new Error("restored bytes do not match the manifest hash");
  writeFileSync(out, bytes);
  console.log(JSON.stringify({ step: "restore", ok: true, mb: +(bytes.length / 1e6).toFixed(1), ms: Date.now() - t0 }));
} else if (cmd === "negative") {
  const [mf, bucket] = a; const res = {};
  const tryIt = async (name, fn) => { try { await fn(); res[name] = "NOT BLOCKED"; } catch (e) { res[name] = "blocked: " + String(e.message).slice(0, 70); } };
  await tryIt("otherTenant", async () => loadManifest(mf, "orgB-poc"));
  await tryIt("tamperedManifest", async () => { const j = JSON.parse(readFileSync(mf, "utf8")); j.manifest.tenantId = "orgB-poc"; writeFileSync(mf + ".t", JSON.stringify(j)); loadManifest(mf + ".t", "orgB-poc"); });
  const m = loadManifest(mf);
  await tryIt("wrongKey", async () => { setChunkedObjectBackendForTests(dirBackend(bucket)); await readBytesChunked({ storage: m.storage }, randomBytes(32).toString("hex")); });
  const tamper = async (name, rel) => {
    const copy = bucket + "-t-" + name; rmSync(copy, { recursive: true, force: true }); cpSync(bucket, copy, { recursive: true });
    const p = join(copy, m.storage.prefix, rel); const b = readFileSync(p); b[b.length >> 1] ^= 0x01; writeFileSync(p, b);
    await tryIt(name, async () => { setChunkedObjectBackendForTests(dirBackend(copy)); checkStoredManifests(copy, m); await readBytesChunked({ storage: m.storage }, need("INAYA_CODE_POC_PASSKEY")); });
    rmSync(copy, { recursive: true, force: true });
  };
  await tamper("tamperedPiece", "a/0");
  await tamper("tamperedStoredManifest", "alpha.json");
  await tryIt("missingPiece", async () => { const copy = bucket + "-t-miss"; rmSync(copy, { recursive: true, force: true }); cpSync(bucket, copy, { recursive: true }); rmSync(join(copy, m.storage.prefix, "b/1")); setChunkedObjectBackendForTests(dirBackend(copy)); try { await readBytesChunked({ storage: m.storage }, need("INAYA_CODE_POC_PASSKEY")); } finally { rmSync(copy, { recursive: true, force: true }); } });
  const plainHead = readFileSync(process.env.INAYA_CODE_POC_DUMP).subarray(0, 64);
  const halves = readdirSync(join(bucket, m.storage.prefix, "a")).map((x) => readFileSync(join(bucket, m.storage.prefix, "a", x)));
  res.singleShardHoldsPlaintext = halves.some((h) => h.includes(plainHead) || h.includes(Buffer.from("refs/heads"))) ? "YES (bad)" : "no";
  console.log(JSON.stringify({ step: "negative", ...res }));
} else { console.error("usage: backup|restore|negative"); process.exit(2); }
