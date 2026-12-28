// src/lib/documentVersions.js -- document version history (29 Dec 2026).
// A version is a row in org_documents linked by documentGroupId (the first upload's _id), numbered by `version`
// (see app/api/orgs/documents/[documentId]/versions/route.js). This adds:
//   - one "current" version per group: the newest by max(restoredAt, createdAt). The file list shows only that one.
//   - the list of every version, and restore: an old version becomes current again by stamping restoredAt on it.
//     Nothing is deleted or copied, so earlier versions stay available and the history stays complete.
// No new collection.
import { getOrgCollections, toObjectId } from "./orgs.js";

export const groupKey = (d) => String(d.documentGroupId || d._id);
const stamp = (d) => Math.max(Date.parse(d.restoredAt || 0) || 0, Date.parse(d.createdAt || 0) || 0);

/** The current version of each group, from a list of rows. Keeps the list's order. */
export function currentOnly(docs) {
  const best = new Map();
  for (const d of docs) {
    const k = groupKey(d); const b = best.get(k);
    if (!b || stamp(d) > stamp(b) || (stamp(d) === stamp(b) && (d.version || 1) > (b.version || 1))) best.set(k, d);
  }
  const counts = new Map();
  for (const d of docs) counts.set(groupKey(d), (counts.get(groupKey(d)) || 0) + 1);
  const keep = new Set([...best.values()].map((d) => String(d._id)));
  return docs.filter((d) => keep.has(String(d._id))).map((d) => ({ doc: d, versionCount: counts.get(groupKey(d)) }));
}

async function groupRows(orgId, doc) {
  const { orgDocuments } = await getOrgCollections();
  const g = doc.documentGroupId || doc._id;
  return orgDocuments.find({ orgId: toObjectId(orgId), deletedAt: null, $or: [{ _id: g }, { documentGroupId: g }] })
    .project({ filename: 1, version: 1, sizeBytes: 1, uploadedByEmail: 1, createdAt: 1, restoredAt: 1, restoredBy: 1, status: 1, documentGroupId: 1 })
    .sort({ version: -1, createdAt: -1 }).limit(200).toArray();
}

export async function listVersions({ orgId, doc }) {
  const rows = await groupRows(orgId, doc);
  const cur = currentOnly(rows)[0]?.doc;
  return {
    groupId: groupKey(doc),
    versions: rows.map((r) => ({ id: String(r._id), version: r.version || 1, filename: r.filename, sizeBytes: r.sizeBytes, uploadedByEmail: r.uploadedByEmail, createdAt: r.createdAt, restoredAt: r.restoredAt || null, restoredBy: r.restoredBy || null, current: !!cur && String(cur._id) === String(r._id) })),
  };
}

/** Make `doc` (an older version) the current one. */
export async function restoreVersion({ orgId, doc, actorEmail, now = new Date() }) {
  const rows = await groupRows(orgId, doc);
  const cur = currentOnly(rows)[0]?.doc;
  if (cur && String(cur._id) === String(doc._id)) return { error: "This version is already the current one.", status: 409 };
  const { orgDocuments } = await getOrgCollections();
  // Strictly later than every stamp in the group, so the choice is unambiguous even within the same millisecond.
  const at = new Date(Math.max(now.getTime(), ...rows.map((r) => stamp(r) + 1))).toISOString();
  await orgDocuments.updateOne({ _id: doc._id, orgId: toObjectId(orgId) }, { $set: { restoredAt: at, restoredBy: actorEmail } });
  return { restored: String(doc._id), version: doc.version || 1, previousCurrent: cur ? String(cur._id) : null, restoredAt: at };
}
