// Frees provider storage when an S3-compat object's bytes are permanently gone.
//
// Deleting an object only ever set `deletedAt`, so the encrypted shards stayed pinned at the
// provider forever and slowly exhausted the plan (this is what filled the Filebase bucket). A
// purge removes the shards from every provider and, if a provider is unreachable, marks the
// document `purgePending` so `sweepPendingPurges()` (run by the s3-lifecycle cron) retries.
//
// Only call this for versions that can never be read again: an unversioned delete or overwrite,
// or a DELETE with an explicit versionId. A versioned bucket's plain DELETE is a delete marker
// and must keep its bytes.

import { purgeAssetReplicas } from "../backupEngine.js";
import { getOrgCollections } from "../orgs.js";

function refsOf(doc) {
  const provider = doc.pinProvider;
  return [doc.cidAlpha, doc.cidBeta].filter(Boolean).map((providerRef) => ({ provider, providerRef })).filter((r) => r.provider);
}

/** Best-effort: never throws, so a provider outage can't fail the user's DELETE/PUT. */
/** Fast restores and clones (storageSnapshots.js) point several objects at the same stored pieces: another object of
 *  the company that still references them (not purged itself) keeps them alive. */
async function stillReferenced(doc) {
  const { orgDocuments } = await getOrgCollections();
  const same = doc.storage?.prefix ? { "storage.prefix": doc.storage.prefix } : doc.cidAlpha ? { cidAlpha: doc.cidAlpha } : null;
  if (!same) return false;
  return !!(await orgDocuments.findOne({ orgId: doc.orgId, _id: { $ne: doc._id }, storagePurgedAt: { $exists: false }, ...same }, { projection: { _id: 1 } }));
}

export async function purgeObjectStorage(doc) {
  if (!doc?.fileHash || (!doc.cidAlpha && !doc.cidBeta)) return { skipped: true };
  if (await stillReferenced(doc)) {
    const { orgDocuments } = await getOrgCollections();
    await orgDocuments.updateOne({ _id: doc._id }, { $set: { storagePurgedAt: new Date().toISOString(), storageKeptShared: true }, $unset: { purgePending: "" } });
    return { purged: 0, failed: 0, keptShared: true };
  }
  // Chunked large files keep every piece and both manifests under one prefix: delete them all.
  if (doc.storage?.prefix) {
    try {
      const { deleteStoredPrefix } = await import("../chunkedStorage.js");
      const r = await deleteStoredPrefix(doc.storage.prefix, doc.storage);
      const { orgDocuments } = await getOrgCollections();
      await orgDocuments.updateOne({ _id: doc._id }, { $set: { storagePurgedAt: new Date().toISOString() }, $unset: { purgePending: "" } });
      return { purged: r.deleted, failed: 0 };
    } catch (err) {
      console.error("purge of a chunked document failed (will be retried by the sweep):", err.message);
      const { orgDocuments } = await getOrgCollections();
      await orgDocuments.updateOne({ _id: doc._id }, { $set: { purgePending: true } }).catch(() => {});
      return { failed: 1 };
    }
  }
  try {
    const result = await purgeAssetReplicas(doc.fileHash, { extraRefs: refsOf(doc) });
    const { orgDocuments } = await getOrgCollections();
    await orgDocuments.updateOne(
      { _id: doc._id },
      result.failed === 0 ? { $set: { storagePurgedAt: new Date().toISOString() }, $unset: { purgePending: "" } } : { $set: { purgePending: true } }
    );
    return result;
  } catch (err) {
    console.error("s3-compat purgeObjectStorage failed (will be retried by the sweep):", err.message);
    try {
      const { orgDocuments } = await getOrgCollections();
      await orgDocuments.updateOne({ _id: doc._id }, { $set: { purgePending: true } });
    } catch { /* the sweep also finds soft-deleted docs that never got storagePurgedAt */ }
    return { failed: 1 };
  }
}

/** Retries purges that failed earlier. Bounded per run. */
export async function sweepPendingPurges({ limit = 50 } = {}) {
  const { orgDocuments } = await getOrgCollections();
  const docs = await orgDocuments.find({ purgePending: true }).limit(limit).toArray();
  let purged = 0;
  let stillPending = 0;
  for (const doc of docs) {
    const result = await purgeObjectStorage(doc);
    if (result.failed) stillPending += 1; else purged += 1;
  }
  return { scanned: docs.length, purged, stillPending };
}

/** Test/ops helper: purge every S3-compat object an organization still holds at the providers. */
export async function purgeOrgObjects(orgId) {
  const { orgDocuments } = await getOrgCollections();
  const docs = await orgDocuments.find({ orgId, cidAlpha: { $exists: true }, storagePurgedAt: { $exists: false } }).toArray();
  let purged = 0;
  for (const doc of docs) {
    const result = await purgeObjectStorage(doc);
    if (!result.failed) purged += 1;
  }
  return { scanned: docs.length, purged };
}

/** Business OS documents deleted more than `graceDays` ago (owner decision 8 Dec 2026): their bytes are removed from the
 *  storage providers too, so a deleted file doesn't keep using space for ever. Skipped: S3 objects (purged at delete time;
 *  a versioned bucket's delete marker keeps its bytes on purpose), anything under legal hold or an unexpired retention
 *  date, and bytes still referenced by another live document. Bounded per run; failures are retried by sweepPendingPurges. */
export const DELETE_GRACE_DAYS = 30;
export async function sweepExpiredDeletes({ now = new Date(), graceDays = DELETE_GRACE_DAYS, limit = 50 } = {}) {
  const { orgDocuments } = await getOrgCollections();
  const cutoff = new Date(now.getTime() - graceDays * 86400000).toISOString();
  const docs = await orgDocuments.find({
    deletedAt: { $ne: null, $lte: cutoff }, versionId: { $exists: false }, storagePurgedAt: { $exists: false }, storageKeptShared: { $ne: true }, purgePending: { $ne: true },
    legalHold: { $ne: true }, $and: [{ $or: [{ cidAlpha: { $exists: true } }, { "storage.prefix": { $exists: true } }] }, { $or: [{ retentionUntil: { $exists: false } }, { retentionUntil: null }, { retentionUntil: { $lte: now.toISOString() } }] }],
  }).limit(limit).toArray();
  let purged = 0, shared = 0, failed = 0;
  for (const doc of docs) {
    const refs = [doc.fileHash && { fileHash: doc.fileHash }, doc.cidAlpha && { cidAlpha: doc.cidAlpha }].filter(Boolean);
    const inUse = refs.length && (await orgDocuments.countDocuments({ _id: { $ne: doc._id }, deletedAt: null, $or: refs }, { limit: 1 }));
    if (inUse) { await orgDocuments.updateOne({ _id: doc._id }, { $set: { storageKeptShared: true } }); shared += 1; continue; }
    const r = await purgeObjectStorage(doc); if (r.failed) failed += 1; else purged += 1;
  }
  return { scanned: docs.length, purged, shared, failed };
}
