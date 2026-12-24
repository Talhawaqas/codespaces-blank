// src/lib/teamMembers.js -- removing a person from a company and changing their role, on every package (24 Dec 2026).
// Until now only the Identity Lifecycle screen could take somebody's access away; the Team page could only invite.
// Removing uses that same tested revocation: the membership is closed first, then sign-ins, API and storage keys, project places
// and document permissions, and it can be run again safely. Records the person made stay with the company.
//   - owners and admins may remove a member or cancel an invitation; only an owner may touch an admin or an owner
//   - nobody removes themselves or changes their own role, and a company always keeps an owner
import { getOrgCollections, toObjectId, normalizeEmail } from "./orgs.js";
import { canManageOrg } from "./orgGates.js";
import { logOrgActivity } from "./org-activity-log.js";
import { revokeAccess } from "./identity/revocation.js";

const no = (error, status = 403) => ({ error, status });
async function find({ orgId, membership, actorEmail, email: raw }) {
  if (!canManageOrg(membership)) return no("Only the owner or an admin can do that.");
  const email = normalizeEmail(raw); if (!email) return no("Choose a person.", 400);
  if (email === normalizeEmail(actorEmail)) return no("You can't change your own place in the company. Ask another owner or admin.", 409);
  const { orgMembers } = await getOrgCollections(); const m = await orgMembers.findOne({ orgId: toObjectId(orgId), email });
  if (!m) return no("That person isn't on your team.", 404);
  if (m.role !== "member" && membership.role !== "owner") return no("Only the owner can change or remove an admin or another owner.");
  return { m, email, orgMembers };
}

export async function removeMember(a) {
  const f = await find(a); if (f.error) return f; const { m, email, orgMembers } = f;
  if (["invited", "pending"].includes(m.status)) {
    const r = await orgMembers.deleteOne({ _id: m._id, status: m.status }); if (!r.deletedCount) return no("They've just joined. Reload the page and try again.", 409);
    const { magicLinks } = await getOrgCollections(); await magicLinks.updateMany({ orgId: toObjectId(a.orgId), email, usedAt: null }, { $set: { usedAt: new Date().toISOString() } });
    await logOrgActivity({ orgId: a.orgId, recordType: "ORG_MEMBER", recordId: m._id, actorEmail: a.actorEmail, action: "INVITATION_CANCELLED", previousState: m.status, newState: null, metadata: { email } });
    return { removed: true, email };
  }
  const r = await revokeAccess({ orgId: a.orgId, email, trigger: "manual", reason: "Removed on the Team page", actor: a.actorEmail, policy: { revokeSharesCreatedByUser: false } });
  if (r.error) return r;
  if (r.revocation.state === "REVOCATION_FAILED") return no("Could not remove them. Please try again.", 503);
  await logOrgActivity({ orgId: a.orgId, recordType: "ORG_MEMBER", recordId: m._id, actorEmail: a.actorEmail, action: "MEMBER_REMOVED", previousState: m.status, newState: "revoked", metadata: { email, role: m.role } });
  return { removed: true, email, complete: r.revocation.state === "REVOCATION_COMPLETE" };
}

export async function changeRole({ role, ...a }) {
  if (!["admin", "member"].includes(role)) return no("Choose Admin or Member.", 400);
  const f = await find(a); if (f.error) return f; const { m, email, orgMembers } = f;
  if (m.role === "owner") return no("An owner's role can't be changed here.", 409);
  const r = await orgMembers.updateOne({ _id: m._id, role: m.role }, { $set: { role } }); if (!r.matchedCount) return no("Somebody changed this at the same time. Reload the page.", 409);
  await logOrgActivity({ orgId: a.orgId, recordType: "ORG_MEMBER", recordId: m._id, actorEmail: a.actorEmail, action: "MEMBER_ROLE_CHANGED", previousState: m.role, newState: role, metadata: { email } });
  return { ok: true, email, role };
}
