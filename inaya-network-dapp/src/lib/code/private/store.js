// src/lib/code/private/store.js -- where private mode's encrypted objects live. The server only signs short-lived links;
// the bytes go straight between the customer's device and the bucket. The bucket must be its own PRIVATE one
// (Filebase's S3 tier, s3.filebase.io), never an IPFS bucket: anything on IPFS can be fetched by anyone who has its address.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export function storeConfig(env = process.env) {
  // Filebase has one key pair per account, so without its own keys the saved Filebase ones are used. The bucket is always named here.
  const key = env.INAYA_CODE_S3_ACCESS_KEY || env.FILEBASE_ACCESS_KEY; const secret = env.INAYA_CODE_S3_SECRET_KEY || env.FILEBASE_SECRET_KEY;
  if (env.INAYA_CODE_S3_BUCKET && key && secret) return { kind: "s3", bucket: env.INAYA_CODE_S3_BUCKET, accessKeyId: key, secretAccessKey: secret, endpoint: env.INAYA_CODE_S3_ENDPOINT || "https://s3.filebase.io" };
  // A plain folder, for tests and for trying it locally. Never on the live site.
  if (env.INAYA_CODE_PRIVATE_DIR && env.VERCEL !== "1") return { kind: "folder", root: env.INAYA_CODE_PRIVATE_DIR, baseUrl: env.INAYA_CODE_PRIVATE_URL || "http://localhost:3000" };
  return null;
}
/** The dApp version keeps its encrypted files on IPFS: a Filebase IPFS bucket pins every object, and removing it unpins it.
 *  Anyone who has an address can fetch the file, so only encrypted data goes here and each project's key part never does. */
export function ipfsStoreConfig(env = process.env) {
  const key = env.INAYA_CODE_IPFS_ACCESS_KEY || env.FILEBASE_ACCESS_KEY; const secret = env.INAYA_CODE_IPFS_SECRET_KEY || env.FILEBASE_SECRET_KEY;
  if (env.INAYA_CODE_IPFS_BUCKET && key && secret) return { kind: "s3", bucket: env.INAYA_CODE_IPFS_BUCKET, accessKeyId: key, secretAccessKey: secret, endpoint: env.INAYA_CODE_IPFS_ENDPOINT || "https://s3.filebase.io" };
  const c = storeConfig(env); return c?.kind === "folder" ? c : null; // never the Business bucket
}
const cached = new Map();
export async function openStore(cfg = storeConfig()) {
  if (!cfg) return null;
  const id = JSON.stringify(cfg); if (!cached.has(id)) cached.set(id, cfg.kind === "s3" ? await s3Store(cfg) : folderStore(cfg.root, cfg.baseUrl));
  return cached.get(id);
}

export async function s3Store({ endpoint, bucket: Bucket, accessKeyId, secretAccessKey, region = "auto" }) {
  const { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } = await import("@aws-sdk/client-s3");
  const { getSignedUrl } = await import("@aws-sdk/s3-request-presigner");
  const s3 = new S3Client({ endpoint, region, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey }, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });
  return {
    signPut: (Key, ContentLength) => getSignedUrl(s3, new PutObjectCommand({ Bucket, Key, ContentType: "application/octet-stream", ContentLength }), { expiresIn: 3600, signableHeaders: new Set(["host", "content-length"]) }) /* the size is part of the signature */,
    signGet: (Key) => getSignedUrl(s3, new GetObjectCommand({ Bucket, Key }), { expiresIn: 3600 }),
    put: async (Key, Body) => { await s3.send(new PutObjectCommand({ Bucket, Key, Body })); },
    get: async (Key) => { try { return await (await s3.send(new GetObjectCommand({ Bucket, Key }))).Body.transformToString("utf-8"); } catch (e) { if (e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404) return null; throw e; } },
    list: async (Prefix) => {
      const out = []; let ContinuationToken;
      do { const p = await s3.send(new ListObjectsV2Command({ Bucket, Prefix, ContinuationToken })); out.push(...(p.Contents || []).map((o) => ({ key: o.Key, size: o.Size, at: +new Date(o.LastModified) }))); ContinuationToken = p.IsTruncated ? p.NextContinuationToken : undefined; } while (ContinuationToken);
      return out;
    },
    remove: async (keys) => { for (let i = 0; i < keys.length; i += 1000) await s3.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } })); },
  };
}

const linkKey = randomBytes(32); // links of the folder store die with the process
const linkSig = (method, key, exp, size = "") => createHmac("sha256", linkKey).update(`${method}|${key}|${exp}|${size}`).digest("hex");
export function folderStore(root, baseUrl) {
  const at = (k) => join(root, k);
  const link = (m, k, n = "") => { const exp = Date.now() + 3600_000; return `${baseUrl}/api/orgs/code/private/blob?m=${m}&k=${encodeURIComponent(k)}&e=${exp}&n=${n}&s=${linkSig(m, k, exp, n)}`; };
  const put = async (k, b) => { await mkdir(dirname(at(k)), { recursive: true }); const t = `${at(k)}.${randomBytes(4).toString("hex")}.tmp`; await writeFile(t, b); await rename(t, at(k)); };
  return {
    signPut: async (k, n) => link("PUT", k, n), signGet: async (k) => link("GET", k), put,
    get: async (k) => { try { return await readFile(at(k), "utf8"); } catch (e) { if (e.code === "ENOENT") return null; throw e; } },
    list: async (p) => {
      let names; try { names = await readdir(at(p), { recursive: true, withFileTypes: true }); } catch (e) { if (e.code === "ENOENT") return []; throw e; }
      return Promise.all(names.filter((d) => d.isFile() && !d.name.endsWith(".tmp")).map(async (d) => { const full = join(d.parentPath, d.name); const s = await stat(full); return { key: full.slice(root.length + 1).replace(/\\/g, "/"), size: s.size, at: s.mtimeMs }; }));
    },
    remove: async (keys) => { for (const k of keys) await rm(at(k), { force: true }); },
    /** Serves a signed link: (method, URLSearchParams, body) -> { status, body }. */
    async serve(method, q, body) {
      const key = q.get("k") || ""; const want = Buffer.from(linkSig(method, key, q.get("e"), q.get("n") || "")); const got = Buffer.from(q.get("s") || "");
      if (q.get("m") !== method || want.length !== got.length || !timingSafeEqual(want, got) || Date.now() > Number(q.get("e")) || !/^pcode\/[\w/.-]+$/.test(key) || key.includes("..")) return { status: 403 };
      if (method === "PUT") { if (q.get("n") && body.length !== Number(q.get("n"))) return { status: 403 }; await put(key, body); return { status: 200 }; }
      try { return { status: 200, body: await readFile(at(key)) }; } catch { return { status: 404 }; }
    },
  };
}
