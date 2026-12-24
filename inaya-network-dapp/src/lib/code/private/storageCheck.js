// src/lib/code/private/storageCheck.js -- founder's "Set up and test storage" (Admin > Billing). Lets the website's pages
// use a bucket (CORS), then does with a throwaway file what customers' devices do, and what must be refused. It never
// lists, reads or changes customers' files: everything happens under pcode/check-<random>/ and is removed again.
import { randomBytes } from "node:crypto";
import { codeSite } from "./host.js";
import { ipfsStoreConfig, s3Store, storeConfig } from "./store.js";

export async function checkStorage(kind, { env = process.env, origins = ["https://www.inayanetwork.com", "https://inayanetwork.com", ...(codeSite() ? [codeSite()] : [])] } = {}) {
  const ipfs = kind === "dapp"; const cfg = ipfs ? ipfsStoreConfig(env) : storeConfig(env); const steps = [];
  if (cfg?.kind !== "s3") return { kind, ok: false, steps: [{ name: "The storage space is set up on the server", ok: false, note: "Its name is not saved yet." }] };
  const step = async (name, fn) => { try { const note = await fn(); steps.push({ name, ok: true, ...(note && { note }) }); return true; } catch (e) { steps.push({ name, ok: false, note: String(e.message || e.name).slice(0, 200) }); return false; } };
  const must = (ok, why) => { if (!ok) throw new Error(why); };
  const { S3Client, CreateBucketCommand, DeleteBucketCommand, HeadBucketCommand, HeadObjectCommand, PutBucketCorsCommand } = await import("@aws-sdk/client-s3");
  const client = (endpoint, region) => new S3Client({ endpoint, region, forcePathStyle: true, credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey }, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" }); const s3 = client(cfg.endpoint, "auto");
  const store = await s3Store(cfg); const prefix = `pcode/check-${randomBytes(8).toString("hex")}/`; const key = `${prefix}0`; const body = randomBytes(1000); const get = async (url) => fetch(url, { signal: AbortSignal.timeout(20_000) });
  const put = async (bytes) => fetch(await store.signPut(key, 1000), { method: "PUT", body: bytes, headers: { "Content-Type": "application/octet-stream" }, signal: AbortSignal.timeout(20_000) });
  // Made here when it isn't there yet. Filebase makes private spaces at one address and IPFS spaces at the other; a later step checks which kind it is.
  let made = null;
  if (!(await step("The space exists", async () => {
    try { await s3.send(new HeadBucketCommand({ Bucket: cfg.bucket })); return; } catch (e) { if (e.$metadata?.httpStatusCode !== 404) throw new Error(e.$metadata?.httpStatusCode === 403 ? "Filebase refused us. The name may belong to someone else" : e.message); }
    const maker = ipfs ? client(env.INAYA_CODE_IPFS_CREATE_ENDPOINT || "https://s3.filebase.com", "us-east-1") : s3; await maker.send(new CreateBucketCommand({ Bucket: cfg.bucket })); made = maker; return "Made just now.";
  }))) return { kind, ok: false, steps };
  let kindOk = true;
  try {
    await step("The website may use it", () => s3.send(new PutBucketCorsCommand({ Bucket: cfg.bucket, CORSConfiguration: { CORSRules: [{ AllowedMethods: ["GET", "PUT", "HEAD"], AllowedOrigins: origins, AllowedHeaders: ["*"], ExposeHeaders: ["ETag"], MaxAgeSeconds: 3000 }] } })).then(() => {}));
    await step("A browser is allowed to save and read", async () => { for (const [m, url] of [["PUT", await store.signPut(key, 1000)], ["GET", await store.signGet(key)]]) { const r = await fetch(url, { method: "OPTIONS", headers: { Origin: origins[0], "Access-Control-Request-Method": m, "Access-Control-Request-Headers": "content-type" }, signal: AbortSignal.timeout(20_000) }); must(["*", origins[0]].includes(r.headers.get("access-control-allow-origin")), `${m} from the website is not allowed`); } });
    await step("A bigger file than announced is refused", async () => { const r = await put(randomBytes(1001)); must(!r.ok, "It was accepted, so the storage limit could be passed"); });
    if (!(await step("Saving works", async () => { const r = await put(body); must(r.ok, `Answer ${r.status}`); }))) return { kind, ok: false, steps };
    await step("Reading gives back the same file", async () => { const r = await get(await store.signGet(key)); must(r.ok && Buffer.from(await r.arrayBuffer()).equals(body), "The file came back different"); });
    await step("Nobody can read it without a link from us", async () => { const u = new URL(await store.signGet(key)); u.search = ""; must(!(await get(u)).ok, "It can be read without a signature"); });
    kindOk = await step(ipfs ? "It is an IPFS space" : "It is a private space, not IPFS", async () => { const cid = (await s3.send(new HeadObjectCommand({ Bucket: cfg.bucket, Key: key }))).Metadata?.cid; must(!!cid === ipfs, ipfs ? "This space is not on IPFS" : "This space is on IPFS. The Business version needs a private one"); });
  } finally {
    await step("Deleting leaves nothing behind", async () => { await store.remove([key]); must(!(await store.list(prefix)).length, "The file is still there"); must(!(await get(await store.signGet(key))).ok, "The file can still be read"); });
    // Just made and the wrong kind: remove it, so the name is free to be made the right way. Only an empty space can be removed.
    if (made && !kindOk) await step("The wrong space was removed again", () => made.send(new DeleteBucketCommand({ Bucket: cfg.bucket })).then(() => {}));
  }
  return { kind, ok: steps.every((s) => s.ok), steps };
}

/** Every five minutes from the identity worker, for the spaces that have a name: sets them up and tests them until everything is
 *  right, then once a week. The result is kept in _meta (Admin > Billing shows it), and the founder gets an email when it changes. */
export async function keepStorageReady({ env = process.env, meta, tell, check = checkStorage, now = new Date() } = {}) {
  const out = {};
  for (const kind of ["business", "dapp"]) {
    const bucket = (kind === "dapp" ? ipfsStoreConfig(env) : storeConfig(env))?.bucket; if (!bucket) continue;
    const _id = `code_storage_${kind}`; const old = await meta.findOne({ _id }); const age = +now - +new Date(old?.at || 0); const fails = old?.bucket === bucket && !old.ok ? old.fails || 1 : 0;
    if (old?.bucket === bucket && age < (old.ok ? 7 * 86400_000 : Math.min(fails * 5, 360) * 60_000 - 30_000)) { out[kind] = "checked"; continue; }
    const claimed = await meta.updateOne(old ? { _id, at: old.at } : { _id, at: { $exists: false } }, { $set: { at: now.toISOString() } }, { upsert: !old }).catch((e) => { if (e.code === 11000) return { matchedCount: 0 }; throw e; }); if (!claimed.matchedCount && !claimed.upsertedCount) continue; // another run has it
    const r = await check(kind, { env }); await meta.updateOne({ _id }, { $set: { bucket, ok: r.ok, steps: r.steps, fails: r.ok ? 0 : fails + 1 } });
    out[kind] = r.ok ? "ready" : "not ready"; console.log(`inaya-code storage ${kind}: ${r.ok ? "ready" : "NOT READY"} | ${r.steps.map((s) => `${s.ok ? "ok" : "FAILED"} ${s.name}${s.note ? ` (${s.note})` : ""}`).join(" | ")}`);
    if (!old || old.bucket !== bucket || old.ok !== r.ok) await tell?.({ kind, bucket, ...r });
  }
  return out;
}
export async function savedChecks(meta) { return Promise.all(["business", "dapp"].map(async (kind) => { const r = await meta.findOne({ _id: `code_storage_${kind}` }); return r?.steps ? { kind, ok: r.ok, steps: r.steps, at: r.at } : null; })).then((l) => l.filter(Boolean)); }
export async function storageJob() {
  if (!storeConfig() && !ipfsStoreConfig()) return { skipped: "no spaces named" }; const { getOrgCollections } = await import("../../orgs.js"); const { db } = await getOrgCollections();
  return keepStorageReady({ meta: db.collection("_meta"), tell: async (r) => { const { sendEmail } = await import("../../email.js"); await sendEmail({ to: "contact@inayanetwork.com", subject: `[Inaya Code] ${r.kind === "dapp" ? "dApp (IPFS)" : "Business (private)"} storage is ${r.ok ? "ready" : "NOT ready"}`, text: `${r.steps.map((s) => `${s.ok ? "OK" : "PROBLEM"}  ${s.name}${s.note ? `: ${s.note}` : ""}`).join("\n")}\n\nIt is tested again every week. You can test it yourself in Admin > Billing.` }).catch((e) => console.error("inaya-code storage mail failed:", e.message)); } });
}
