// src/lib/s3-compat/routing.js -- storage routing per bucket (owner decision 8 Dec 2026).
//
// A bucket can keep its data in the company's OWN S3-compatible storage (AWS S3 in a chosen region, MinIO or Ceph on
// their premises, Wasabi, Filebase...) instead of Inaya's store. It uses a storage connection the company has already
// added and verified under NAS > Cloud targets (write/read/delete probe). The data is still encrypted and split into
// pieces with the company's own key before it leaves Inaya, so the storage provider only ever sees ciphertext.
// Rules:
//   * only owners/admins route a bucket; the target must belong to the company and have passed its connection test;
//   * if a storage policy named after the bucket (or "default") lists allowed regions, the target's region must be one;
//   * new objects go to the routed storage and never fall back elsewhere if it fails; objects written before keep
//     reading from where they were written (each object records where its pieces are);
//   * a target in use by a bucket can't be deleted without first routing the bucket elsewhere.
import { createHash } from "node:crypto";
import { ListObjectsV2Command, DeleteObjectsCommand, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getOrgCollections, toObjectId } from "../orgs.js";
import { canManageOrg } from "../orgGates.js";
import { logOrgActivity } from "../org-activity-log.js";

const cache = new Map(); // targetId -> { at, backend }

async function loadTarget(orgId, targetId) {
  const { nasCloudTargets } = await getOrgCollections();
  let t = null; try { t = await nasCloudTargets.findOne({ _id: toObjectId(targetId), orgId: toObjectId(orgId), deletedAt: null }); } catch { t = null; }
  return t;
}

/** { put, get, deletePrefix } over the company's own bucket, the same contract as Inaya's chunked store. */
export async function routedBackend(orgId, targetId) {
  const hit = cache.get(String(targetId)); if (hit && Date.now() - hit.at < 5 * 60000) return hit.backend;
  const t = await loadTarget(orgId, targetId);
  if (!t) throw Object.assign(new Error("The storage this data was routed to is no longer connected. Add it again under NAS > Cloud targets."), { status: 503 });
  const { s3Client, assertSafeEndpoint } = await import("../nas/cloudTargets.js");
  const { decryptNasSecret } = await import("../nas/credentials.js");
  await assertSafeEndpoint(t.endpoint);
  const client = s3Client(t, decryptNasSecret(t.secretCredential));
  const base = t.prefix ? t.prefix.replace(/^\/+|\/+$/g, "") + "/" : "";
  const backend = {
    put: async (Key, bytes, ContentType) => { await client.send(new PutObjectCommand({ Bucket: t.bucket, Key: base + Key, Body: bytes, ContentType })); return `sha256-${createHash("sha256").update(bytes).digest("hex")}`; },
    get: async (Key) => new Uint8Array(await (await client.send(new GetObjectCommand({ Bucket: t.bucket, Key: base + Key }))).Body.transformToByteArray()),
    deletePrefix: async (prefix) => {
      let token; let deleted = 0;
      do {
        const page = await client.send(new ListObjectsV2Command({ Bucket: t.bucket, Prefix: base + prefix, ContinuationToken: token }));
        const keys = (page.Contents || []).map((o) => ({ Key: o.Key }));
        if (keys.length) { await client.send(new DeleteObjectsCommand({ Bucket: t.bucket, Delete: { Objects: keys, Quiet: true } })); deleted += keys.length; }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return { deleted };
    },
  };
  cache.set(String(targetId), { at: Date.now(), backend });
  return backend;
}

/** Routes a bucket to a verified company storage target, or back to Inaya's store (targetId null). */
export async function setBucketRoute({ orgId, bucket, targetId, membership, actorEmail }) {
  if (!canManageOrg(membership)) return { error: "Only an owner or admin can choose where a bucket keeps its data.", status: 403 };
  const { projects, storagePolicies } = await getOrgCollections();
  const { ensureS3Bucket } = await import("./store.js");
  if (!/^[a-z0-9][a-z0-9.-]{1,62}$/.test(String(bucket || ""))) return { error: "Name a bucket.", status: 400 };
  const bucketDoc = await ensureS3Bucket({ orgId, bucket, actorEmail });
  let route = null;
  if (targetId) {
    const t = await loadTarget(orgId, targetId);
    if (!t) return { error: "That storage connection wasn't found.", status: 404 };
    if (!t.verified) return { error: "Test that storage connection first (NAS > Cloud targets > Test).", status: 409 };
    const pol = (await storagePolicies.find({ orgId: toObjectId(orgId), key: { $in: [bucket, "default"] } }).sort({ version: -1 }).toArray());
    const policy = pol.find((p) => p.key === bucket) || pol.find((p) => p.key === "default");
    if (policy?.allowedRegions?.length && !policy.allowedRegions.includes(t.region)) return { error: `Your storage policy "${policy.key}" allows only ${policy.allowedRegions.join(", ")}; this storage is in ${t.region}.`, status: 409 };
    route = { targetId: String(t._id), label: t.label, region: t.region, endpointHost: new URL(t.endpoint).host, bucket: t.bucket, setAt: new Date().toISOString(), setBy: actorEmail };
  }
  await projects.updateOne({ _id: bucketDoc._id }, route ? { $set: { storageRoute: route } } : { $unset: { storageRoute: "" } });
  cache.delete(String(targetId));
  await logOrgActivity({ orgId: toObjectId(orgId), recordType: "S3_BUCKET", recordId: bucketDoc._id, actorEmail, action: route ? "STORAGE_ROUTE_SET" : "STORAGE_ROUTE_CLEARED", previousState: bucketDoc.storageRoute?.label || "inaya", newState: route?.label || "inaya", metadata: { bucket, region: route?.region || null } });
  return { bucket, route: route ? { label: route.label, region: route.region, endpointHost: route.endpointHost } : null };
}

/** Verified S3-compatible storage the company has connected (NAS > Cloud targets), for the bucket routing picker. */
export async function listRouteTargets(orgId) {
  const { nasCloudTargets } = await getOrgCollections();
  const rows = await nasCloudTargets.find({ orgId: toObjectId(orgId), deletedAt: null, kind: { $in: ["s3-compatible", "gcs-interop"] } }).sort({ createdAt: -1 }).limit(100).toArray();
  return rows.map((t) => ({ id: String(t._id), label: t.label, region: t.region, endpointHost: (() => { try { return new URL(t.endpoint).host; } catch { return null; } })(), verified: !!t.verified }));
}

export const routeView = (bucketDoc) => (bucketDoc?.storageRoute ? { label: bucketDoc.storageRoute.label, region: bucketDoc.storageRoute.region, endpointHost: bucketDoc.storageRoute.endpointHost, targetId: bucketDoc.storageRoute.targetId } : null);
