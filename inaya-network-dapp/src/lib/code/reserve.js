// src/lib/code/reserve.js -- Inaya Code reserve storage (founder request, 24 Dec 2026).
//
// The permanent, encrypted home of a company's code: repository snapshots and big files (Git LFS). The code server keeps
// only a working copy (gateway.js). Same format as documents (chunkedFile.js): AES-256-GCM per piece, each encrypted piece
// split into two halves, so no stored object holds readable code. Files are streamed: memory stays at a few pieces.
//
// Layout in the bucket:  code/<company>/<kind>/<name>.json          signed record (what is stored, its hash, where)
//                        code/<company>/<kind>/<name>/<upload>/...   the encrypted halves and their two lists
// Each company has its own key, derived from one master key, so one company's key can never open another's code.
// Losing the master key means losing the stored code: keep a copy away from the server (docs/inaya-code/reserve-storage.md).
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { createWriteStream, openAsBlob } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { dirname, join } from "node:path";
import { PIECE_SIZE, uploadChunkedFile, openChunkedFile } from "../chunkedFile.js";

export const SLUG_RE = /^[a-z0-9]{1,40}$/;
export const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const KINDS = ["repos", "lfs", "engine"];
const canon = (o) => JSON.stringify(o, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));

export class ReserveError extends Error {}

export function createReserve({ backend, masterKey }) {
  if (!/^[0-9a-f]{64}$/i.test(String(masterKey || ""))) throw new ReserveError("INAYA_CODE_STORAGE_KEY must be 64 hex characters.");
  const derive = (info) => Buffer.from(hkdfSync("sha256", Buffer.from(masterKey, "hex"), Buffer.alloc(0), Buffer.from(info), 32)).toString("hex");
  const passkey = (slug) => derive(`inaya-code/v1/data/${slug}`);
  const macKey = derive("inaya-code/v1/record");
  const base = (slug, kind, name) => {
    if (!SLUG_RE.test(slug) || !KINDS.includes(kind) || !NAME_RE.test(name)) throw new ReserveError("Invalid storage name.");
    return `code/${slug}/${kind}/${name}`;
  };
  const mac = (record) => createHmac("sha256", Buffer.from(macKey, "hex")).update(canon(record)).digest("hex");

  /** The signed record of what is stored, or null. A changed or misplaced record is an error, never "not found". */
  async function record(slug, kind, name) {
    const raw = await backend.get(`${base(slug, kind, name)}.json`);
    if (!raw) return null;
    let j; try { j = JSON.parse(Buffer.from(raw).toString("utf8")); } catch { throw new ReserveError("A storage record is damaged."); }
    const want = Buffer.from(mac(j.record || {})); const got = Buffer.from(String(j.mac || ""));
    if (want.length !== got.length || !timingSafeEqual(want, got)) throw new ReserveError("A storage record failed its signature check.");
    if (j.record.slug !== slug || j.record.kind !== kind || j.record.name !== name) throw new ReserveError("A storage record belongs to something else.");
    return j.record;
  }

  /** Decrypts a stored file piece by piece; throws unless size and SHA-256 match the record. */
  async function read(rec, onPiece) {
    const list = async (role, hash) => {
      const b = await backend.get(`${rec.prefix}${role}.json`);
      if (!b || createHash("sha256").update(b).digest("hex") !== hash) throw new ReserveError("Stored data is missing or was changed.");
      return JSON.parse(Buffer.from(b).toString("utf8"));
    };
    const [alpha, beta] = await Promise.all([list("alpha", rec.alphaHash), list("beta", rec.betaHash)]);
    if ([...alpha.pieces, ...beta.pieces].some((p) => !String(p.key).startsWith(rec.prefix))) throw new ReserveError("Stored data is damaged.");
    const h = createHash("sha256"); let size = 0;
    await openChunkedFile(alpha, beta, passkey(rec.slug), {
      getBytes: async (p) => { const b = await backend.get(p.key); if (!b) throw new ReserveError("Stored data is missing."); return b; },
      onPiece: async (plain) => { h.update(plain); size += plain.length; if (onPiece) await onPiece(plain); },
    });
    if (size !== rec.size || h.digest("hex") !== rec.sha256) throw new ReserveError("Stored data does not match its record.");
  }

  /** Stores a file, reads it back to prove it opens, and only then points the record at it. */
  async function putFile({ slug, kind, name, path, size, sha256, extra = {}, keep = 1 }) {
    const root = base(slug, kind, name);
    const before = await record(slug, kind, name);
    const uploadId = randomBytes(12).toString("hex"); const prefix = `${root}/${uploadId}/`;
    const lists = {}; const writes = []; const link = (key) => ({ key, url: key });
    try {
      await uploadChunkedFile(await openAsBlob(path), passkey(slug), {
        start: async () => ({ uploadId, token: "", pieceSize: PIECE_SIZE }),
        sign: async (_t, from, n) => Array.from({ length: n }, (_, k) => ({ index: from + k, alpha: link(`${prefix}a/${from + k}`), beta: link(`${prefix}b/${from + k}`) })),
        signManifests: async () => ({ alpha: link(`${prefix}alpha.json`), beta: link(`${prefix}beta.json`) }),
        put: async (key, bytes) => {
          if (key.endsWith(".json")) lists[key.slice(prefix.length, -5)] = createHash("sha256").update(bytes).digest("hex");
          const w = backend.put(key, bytes); writes.push(w.catch(() => {})); return w;
        },
      });
      const rec = {
        v: 1, slug, kind, name, size, sha256, prefix, alphaHash: lists.alpha, betaHash: lists.beta, savedAt: new Date().toISOString(), ...extra,
        older: before && keep > 1 ? [{ ...before, older: undefined }, ...(before.older || [])].slice(0, keep - 1).map(({ older, ...r }) => r) : [],
      };
      await read(rec);
      await backend.put(`${root}.json`, Buffer.from(JSON.stringify({ record: rec, mac: mac(rec) })));
      const kept = new Set([prefix, ...rec.older.map((r) => r.prefix)]);
      for (const old of before ? [before, ...(before.older || [])] : []) if (!kept.has(old.prefix)) await backend.deletePrefix(old.prefix).catch(() => {});
      return rec;
    } catch (e) { await Promise.all(writes); await backend.deletePrefix(prefix).catch(() => {}); throw e; } // after late writes, so nothing is left behind
  }

  async function getToFile(rec, dest) {
    await mkdir(dirname(dest), { recursive: true });
    const out = createWriteStream(dest);
    try {
      await read(rec, async (b) => { if (!out.write(b)) await once(out, "drain"); });
      out.end(); await once(out, "finish");
    } catch (e) { out.destroy(); await rm(dest, { force: true }); throw e; }
  }

  /** Every signed record, for usage totals and for rebuilding a lost server. */
  async function records(slug = "") {
    const out = [];
    for (const key of await backend.list(slug ? `code/${slug}/` : "code/")) {
      const m = key.match(/^code\/([^/]+)\/([^/]+)\/([^/]+)\.json$/);
      if (m) { const r = await record(m[1], m[2], m[3]); if (r) out.push(r); }
    }
    return out;
  }
  return { record, read, putFile, getToFile, records };
}

/** A folder as the bucket: tests, and trying the server before real storage is connected. */
export function folderBackend(root) {
  const at = (k) => join(root, k);
  return {
    put: async (k, b) => { await mkdir(dirname(at(k)), { recursive: true }); const t = `${at(k)}.${randomBytes(4).toString("hex")}.part`; await writeFile(t, b); await rename(t, at(k)); return createHash("sha256").update(b).digest("hex"); },
    get: async (k) => { try { return new Uint8Array(await readFile(at(k))); } catch (e) { if (e.code === "ENOENT") return null; throw e; } },
    list: async (p) => { try { return (await readdir(at(p), { recursive: true })).map((f) => p + f); } catch (e) { if (e.code === "ENOENT") return []; throw e; } },
    deletePrefix: async (p) => rm(at(p), { recursive: true, force: true }),
  };
}

/** Any S3-compatible bucket (Filebase today). */
export async function s3Backend({ endpoint, region = "auto", bucket, accessKeyId, secretAccessKey }) {
  const { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } = await import("@aws-sdk/client-s3");
  const s3 = new S3Client({ endpoint, region, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey }, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });
  const list = async (Prefix) => {
    const keys = []; let ContinuationToken;
    do { const p = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix, ContinuationToken })); keys.push(...(p.Contents || []).map((o) => o.Key)); ContinuationToken = p.IsTruncated ? p.NextContinuationToken : undefined; } while (ContinuationToken);
    return keys;
  };
  return {
    put: async (Key, Body) => (await s3.send(new PutObjectCommand({ Bucket: bucket, Key, Body }))).ETag || "stored",
    get: async (Key) => { try { return new Uint8Array(await (await s3.send(new GetObjectCommand({ Bucket: bucket, Key }))).Body.transformToByteArray()); } catch (e) { if (e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404) return null; throw e; } },
    list,
    deletePrefix: async (p) => {
      if (!/^code\/[^/]+\/[^/]+\/[^/]+\/[0-9a-f]{24}\/$/.test(p)) throw new ReserveError("Refusing to delete outside one upload.");
      const keys = await list(p);
      for (let i = 0; i < keys.length; i += 1000) await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }));
    },
  };
}
