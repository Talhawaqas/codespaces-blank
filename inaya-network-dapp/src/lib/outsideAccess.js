// src/lib/outsideAccess.js -- an accountant or auditor from another firm, invited until a date.
// They see the books and the reports and nothing else: their membership carries an accessScope (lib/accessScope.js, checked centrally),
// so no other screen or API answers them. The accountant can prepare entries; approving and paying stay with the company. The auditor
// only reads. On the last day the access stops by itself (getMembership) and the worker then closes the membership, signs them out
// and ends anything they created. They use one of the plan's user places while they are in.
import { getOrgCollections, toObjectId, normalizeEmail, isValidEmail, generateToken, hashToken, MAGIC_LINK_TTL_MS } from "./orgs.js";
import { canManageOrg } from "./orgGates.js";
import { getOrgPlan, getOrgUsage } from "./orgPlans.js";
import { sendMagicLinkEmail } from "./email.js";
import { logOrgActivity } from "./org-activity-log.js";

const fail = (error, status = 400) => ({ error, status });
export const OUTSIDE_KINDS = { accountant: { scope: "outside_accountant", label: "Accountant", set: { financeRole: "staff", financePreparer: true } }, auditor: { scope: "outside_auditor", label: "Auditor (reads only)", set: { financeRole: "staff", financePreparer: false } } };
export const OUTSIDE_DAYS = [7, 30, 90, 180, 365];
export const isOutside = (m) => typeof m?.accessScope === "string" && m.accessScope.startsWith("outside_");
/** Fields to clear when the same person later joins as ordinary staff. */
export const OUTSIDE_FIELDS = { accessScope: "", accessEndsAt: "", financeRole: "", financePreparer: "" };
const boss = (m) => (canManageOrg(m) ? null : fail("Only the owner or an admin can do this.", 403));
const until = (days) => new Date(Date.now() + days * 86400000).toISOString();

export async function listOutside({ orgId, membership }) {
  const no = boss(membership); if (no) return no; const { orgMembers } = await getOrgCollections();
  const rows = await orgMembers.find({ orgId: toObjectId(orgId), accessScope: { $in: Object.values(OUTSIDE_KINDS).map((k) => k.scope) } }, { projection: { email: 1, status: 1, accessScope: 1, accessEndsAt: 1, invitedAt: 1 } }).sort({ invitedAt: -1 }).limit(100).toArray();
  return { people: rows.map((r) => ({ email: r.email, kind: r.accessScope === "outside_auditor" ? "auditor" : "accountant", endsAt: r.accessEndsAt || null, state: r.status === "invited" ? "invited" : r.status === "active" && new Date(r.accessEndsAt).getTime() > Date.now() ? "active" : "ended" })), days: OUTSIDE_DAYS };
}
export async function inviteOutside({ orgId, membership, actorEmail, email: raw, kind, days, origin, sender = sendMagicLinkEmail }) {
  const no = boss(membership); if (no) return no; const email = normalizeEmail(typeof raw === "string" ? raw : ""); if (!email || !isValidEmail(email)) return fail("Enter a valid email address.");
  if (!Object.hasOwn(OUTSIDE_KINDS, String(kind))) return fail("Choose accountant or auditor."); const k = OUTSIDE_KINDS[kind]; if (!OUTSIDE_DAYS.includes(days)) return fail("Choose one of the listed numbers of days.");
  const { orgs, orgMembers, magicLinks } = await getOrgCollections(); const o = toObjectId(orgId); const org = await orgs.findOne({ _id: o });
  const old = await orgMembers.findOne({ orgId: o, email }); if (old?.status === "active" && !(isOutside(old) && new Date(old.accessEndsAt).getTime() <= Date.now())) return fail("This person is already in your company.", 409);
  if (old?.role === "owner") return fail("This person was an owner. Invite them under Team.", 409);
  const plan = getOrgPlan(org); if (plan.maxUsers !== Infinity && (await getOrgUsage(orgId)).activeUsers >= plan.maxUsers) return fail(`Your ${plan.name} plan allows up to ${plan.maxUsers} users. Free a place or upgrade to invite an outside ${kind}.`, 403);
  const now = new Date().toISOString(); const accessEndsAt = until(days);
  const clear = { identityFrozenAt: "", identityFrozenReason: "", identityFrozenBy: "", identityPreviousStatus: "", hrRole: "", commerceRole: "", opsRole: "", qualityRole: "", adminRoles: "", managedDepartmentIds: "", supportRole: "", storageRole: "", complianceRole: "", escrowRole: "" };
  const saved = await orgMembers.findOneAndUpdate({ orgId: o, email }, { $set: { orgId: o, email, role: "member", departmentIds: [], status: "invited", invitedAt: now, accessScope: k.scope, accessEndsAt, ...k.set }, $unset: clear }, { upsert: true, returnDocument: "after" });
  const token = generateToken(); await magicLinks.insertOne({ tokenHash: hashToken(token), email, orgId: o, purpose: "invite", expiresAt: new Date(Date.now() + MAGIC_LINK_TTL_MS).toISOString(), usedAt: null, createdAt: now });
  const mail = await sender({ to: email, url: `${origin}/api/orgs/login/consume?token=${token}`, purpose: "invite", orgName: org?.name || "your client" });
  await logOrgActivity({ orgId, recordType: "MEMBER", recordId: saved._id, actorEmail, action: "OUTSIDE_ACCESS_GIVEN", metadata: { member: email, kind, until: accessEndsAt } });
  return { invited: true, endsAt: accessEndsAt, emailSent: !!mail?.sent };
}
async function outsider(orgId, email) { const { orgMembers } = await getOrgCollections(); const m = await orgMembers.findOne({ orgId: toObjectId(orgId), email: normalizeEmail(typeof email === "string" ? email : "") }); return isOutside(m) ? m : null; }
export async function extendOutside({ orgId, membership, actorEmail, email, days }) {
  const no = boss(membership); if (no) return no; if (!OUTSIDE_DAYS.includes(days)) return fail("Choose one of the listed numbers of days."); const m = await outsider(orgId, email); if (!m || !["active", "invited"].includes(m.status)) return fail("Invite this person again.", 404);
  const { orgMembers } = await getOrgCollections(); const accessEndsAt = until(days); await orgMembers.updateOne({ _id: m._id }, { $set: { accessEndsAt } });
  await logOrgActivity({ orgId, recordType: "MEMBER", recordId: m._id, actorEmail, action: "OUTSIDE_ACCESS_EXTENDED", metadata: { member: m.email, until: accessEndsAt } }); return { endsAt: accessEndsAt };
}
export async function endOutside({ orgId, membership, actorEmail, email }) { const no = boss(membership); if (no) return no; const m = await outsider(orgId, email); return m ? close(m, actorEmail, "Ended by the company") : fail("This person has no outside access.", 404); }
async function close(m, actor, reason) {
  const { orgMembers, magicLinks } = await getOrgCollections(); const at = new Date().toISOString(); const past = new Date(m.accessEndsAt).getTime() <= Date.now() ? m.accessEndsAt : at;
  await orgMembers.updateOne({ _id: m._id }, { $set: { accessEndsAt: past } }); await magicLinks.updateMany({ orgId: m.orgId, email: m.email, purpose: "invite", usedAt: null }, { $set: { usedAt: at } });
  if (m.status === "active") { const { revokeAccess } = await import("./identity/revocation.js"); const r = await revokeAccess({ orgId: String(m.orgId), email: m.email, trigger: "access_ended", reason, actor }); if (r.error) return r; } else await orgMembers.updateOne({ _id: m._id, status: "invited" }, { $set: { status: "removed" } });
  await logOrgActivity({ orgId: m.orgId, recordType: "MEMBER", recordId: m._id, actorEmail: actor, action: "OUTSIDE_ACCESS_ENDED", metadata: { member: m.email, reason } }); return { ended: true };
}
/** Every five minutes: closes what has reached its last day. */
export async function closeEndedAccess({ now = Date.now(), orgIds = null } = {}) {
  const { orgMembers } = await getOrgCollections(); const rows = await orgMembers.find({ accessEndsAt: { $lte: new Date(now).toISOString() }, status: { $in: ["active", "invited"] }, ...(orgIds ? { orgId: { $in: orgIds.map(toObjectId) } } : {}) }).limit(200).toArray();
  let closed = 0, failed = 0; for (const m of rows) { try { const r = await close(m, "identity-worker", "The last day was reached"); if (r.error) failed++; else closed++; } catch (e) { failed++; console.error("closing outside access failed:", e.message); } } return { closed, failed };
}
