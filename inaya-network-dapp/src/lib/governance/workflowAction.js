// src/lib/governance/workflowAction.js
//
// The `action.file_governance` workflow node (Competitive Expansion SOW, WF-FILE actions). Runs as the workflow's owner, so every operation
// goes through the same permission checks a person would hit. Operations are deliberately small and reversible:
//   classify       run the published classification rules on a document (suggest or apply, per rule)
//   set_metadata   set metadata fields
//   revoke_shares  revoke every active share link of a document (needs Manage)
//   lock / unlock  take or release the document's edit lock as the workflow owner (needs Edit); the lease is short and expires on its own
//   set_retention  set the document's retention class (standard, extended, permanent, short)
//   tag            add and/or remove tags on a document (needs Edit)                                   (Dec 2026)
//   move           move a document, with all its versions, to another project ("folder") (needs Manage on the
//                  document and access to the target project's department)                            (Dec 2026)
// Nothing here deletes or quarantines data; a move changes where the file is filed, not the file itself.

import { ObjectId } from "mongodb";
import { getOrgCollections, toObjectId } from "../orgs.js";
import { requireDocumentAccess } from "../document-permissions.js";
import { classifyDocument } from "./classification.js";
import { setDocumentMetadata } from "./metadata.js";
import { logOrgActivity } from "../org-activity-log.js";

export const FILE_OPERATIONS = ["classify", "set_metadata", "revoke_shares", "lock", "unlock", "set_retention", "tag", "move"];
export const cleanTags = (v) => [...new Set((Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : []).map((t) => String(t).trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9._-]/g, "").slice(0, 40)).filter(Boolean))].slice(0, 30);
const bad = (m, code = "BAD_INPUT") => Object.assign(new Error(m), { retryable: false, code });
export const RETENTION_CLASSES = ["standard", "extended", "permanent", "short"];

export async function runFileGovernanceAction({ orgId, membership, email, cfg }) {
  const documentId = String(cfg.documentId || "");
  if (!/^[0-9a-f]{24}$/.test(documentId)) throw Object.assign(new Error("documentId is not valid."), { retryable: false, code: "BAD_INPUT" });
  if (cfg.operation === "classify") { const r = await classifyDocument({ orgId, documentId, membership, email, source: "workflow" }); return { operation: "classify", documentId, proposed: r.proposed, applied: r.applied, suggested: r.suggested, blockedBy: r.blockedBy || null }; }
  if (cfg.operation === "set_metadata") { const r = await setDocumentMetadata({ orgId, documentId, membership, email, values: cfg.values || {} }); return { operation: "set_metadata", documentId, changed: r.changed }; }
  if (cfg.operation === "set_retention") {
    if (!RETENTION_CLASSES.includes(cfg.retentionClass)) throw Object.assign(new Error(`retentionClass must be one of ${RETENTION_CLASSES.join(", ")}.`), { retryable: false, code: "BAD_INPUT" });
    const r = await setDocumentMetadata({ orgId, documentId, membership, email, values: { retention_class: cfg.retentionClass } }); return { operation: "set_retention", documentId, retentionClass: cfg.retentionClass, changed: r.changed };
  }
  if (cfg.operation === "lock" || cfg.operation === "unlock") {
    const access = await requireDocumentAccess({ orgId, documentId, membership, email, minLevel: "EDIT" }); if (access.error) throw Object.assign(new Error(access.error), { retryable: false, code: "FORBIDDEN" });
    const L = await import("../filelocks.js");
    if (cfg.operation === "lock") { const lock = await L.acquireLock({ orgId, documentId, actorEmail: email, leaseMinutes: Math.min(Math.max(Number(cfg.leaseMinutes) || 30, 1), 240), reason: "workflow" }); return { operation: "lock", documentId, locked: true, expiresAt: lock?.lock?.expiresAt || lock?.expiresAt || null }; }
    await L.releaseLock({ orgId, documentId, actorEmail: email, membership }); return { operation: "unlock", documentId, locked: false };
  }
  if (cfg.operation === "tag") {
    const add = cleanTags(cfg.addTags), remove = cleanTags(cfg.removeTags);
    if (!add.length && !remove.length) throw bad("Give tags to add or remove.");
    const access = await requireDocumentAccess({ orgId, documentId, membership, email, minLevel: "EDIT" }); if (access.error) throw bad(access.error, "FORBIDDEN");
    const { orgDocuments } = await getOrgCollections();
    const doc = await orgDocuments.findOne({ _id: new ObjectId(documentId), orgId: toObjectId(orgId) }, { projection: { tags: 1 } });
    const before = doc?.tags || []; const after = [...new Set([...before.filter((t) => !remove.includes(t)), ...add])].slice(0, 30);
    if (JSON.stringify(before) === JSON.stringify(after)) return { operation: "tag", documentId, tags: after, changed: false };
    await orgDocuments.updateOne({ _id: new ObjectId(documentId), orgId: toObjectId(orgId) }, { $set: { tags: after, updatedAt: new Date().toISOString() } });
    await logOrgActivity({ orgId, recordType: "DOCUMENT", recordId: new ObjectId(documentId), actorEmail: email, action: "TAGGED_BY_WORKFLOW", previousState: null, newState: null, metadata: { added: add, removed: remove } }).catch(() => {});
    return { operation: "tag", documentId, tags: after, changed: true };
  }
  if (cfg.operation === "move") {
    if (!/^[0-9a-f]{24}$/.test(String(cfg.projectId || ""))) throw bad("projectId (the target project) is not valid.");
    const access = await requireDocumentAccess({ orgId, documentId, membership, email, minLevel: "MANAGE" }); if (access.error) throw bad(access.error, "FORBIDDEN");
    const { orgDocuments, projects } = await getOrgCollections(); const org = toObjectId(orgId);
    const target = await projects.findOne({ _id: new ObjectId(String(cfg.projectId)), orgId: org });
    if (!target || target.deletedAt) throw bad("The target project wasn't found.", "NOT_FOUND");
    const { canAccessDepartment } = await import("../orgs.js");
    if (!canAccessDepartment(membership, String(target.departmentId))) throw bad("The workflow owner can't file documents in the target project's department.", "FORBIDDEN");
    const doc = await orgDocuments.findOne({ _id: new ObjectId(documentId), orgId: org }, { projection: { documentGroupId: 1, projectId: 1, departmentId: 1 } });
    if (String(doc.projectId) === String(target._id)) return { operation: "move", documentId, projectId: String(target._id), moved: 0 };
    const group = doc.documentGroupId || doc._id;
    const r = await orgDocuments.updateMany({ orgId: org, $or: [{ _id: doc._id }, { documentGroupId: group }] }, { $set: { projectId: target._id, departmentId: target.departmentId, updatedAt: new Date().toISOString() } });
    await logOrgActivity({ orgId, recordType: "DOCUMENT", recordId: doc._id, actorEmail: email, action: "MOVED_BY_WORKFLOW", previousState: String(doc.projectId), newState: String(target._id), metadata: { versions: r.modifiedCount, fromDepartment: String(doc.departmentId), toDepartment: String(target.departmentId), project: target.name || null } }).catch(() => {});
    return { operation: "move", documentId, projectId: String(target._id), moved: r.modifiedCount };
  }
  if (cfg.operation === "revoke_shares") {
    const access = await requireDocumentAccess({ orgId, documentId, membership, email, minLevel: "MANAGE" }); if (access.error) throw Object.assign(new Error(access.error), { retryable: false, code: "FORBIDDEN" });
    const { documentShares } = await getOrgCollections(); const at = new Date().toISOString();
    const r = await documentShares.updateMany({ orgId: toObjectId(orgId), documentId: new ObjectId(documentId), revokedAt: null }, { $set: { revokedAt: at, revokedBy: `workflow:${email}` } });
    await logOrgActivity({ orgId, recordType: "DOCUMENT", recordId: new ObjectId(documentId), actorEmail: email, action: "SHARES_REVOKED_BY_WORKFLOW", previousState: null, newState: null, metadata: { count: r.modifiedCount } }).catch(() => {});
    return { operation: "revoke_shares", documentId, revoked: r.modifiedCount };
  }
  throw Object.assign(new Error(`operation must be one of ${FILE_OPERATIONS.join(", ")}.`), { retryable: false, code: "BAD_INPUT" });
}
