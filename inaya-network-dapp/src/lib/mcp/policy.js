// src/lib/mcp/policy.js -- who may use the Inaya AI Gateway, checked on EVERY request (owner decisions 28 Nov 2026):
//   - Enterprise includes it; Business can buy the AI Gateway add-on ($99 / PKR 12,000). Companies with no package (legacy) are
//     treated as Enterprise, as everywhere else in Inaya.
//   - Release switch FEATURE_AI_GATEWAY (Inaya-only, off for customers until the owner approves release) and an emergency
//     off switch for everyone (env AI_GATEWAY_DISABLED=1).
//   - Enterprise-only extras: higher usage limits, the company AI policy controls, and approval-gated tools. The Business add-on
//     gets read + draft with fixed defaults (owners/admins connect; members only if an admin allows it).
//   - The company's licence must be active and the person an active member.
// Company policy is stored on the company record as `aiGateway` (no new collections).
import { getOrgCollections, toObjectId, getMembership, canManageOrg, normalizeEmail } from "../orgs.js";
import { planAllows, PLAN_GATE_PROJECTION } from "../planGates.js";
import { isFeatureEnabled } from "../featureFlags.js";
import { logOrgActivity } from "../org-activity-log.js";

export const LIMITS = { enterprise: { callsPerUserPerDay: 2000, callsPerMinute: 60 }, business: { callsPerUserPerDay: 500, callsPerMinute: 30 } };
export const DEFAULT_POLICY = { enabled: true, membersMayConnect: false, approvalTools: false, changeTools: false, disabledModules: [] };

export function tierOf(org) { return org?.plan === "business" ? "business" : "enterprise"; }
export function policyOf(org) {
  const p = { ...DEFAULT_POLICY, ...(org?.aiGateway || {}) };
  if (tierOf(org) === "business") return { ...DEFAULT_POLICY, enabled: p.enabled !== false, membersMayConnect: !!p.membersMayConnect }; // Business: defaults only
  return { enabled: p.enabled !== false, membersMayConnect: !!p.membersMayConnect, approvalTools: !!p.approvalTools, changeTools: !!p.changeTools, disabledModules: Array.isArray(p.disabledModules) ? p.disabledModules : [] };
}

/** { ok, reason } plus tier, limits, policy and whether approval tools are on. */
export async function gatewayEligibility(orgId, email) {
  if (process.env.AI_GATEWAY_DISABLED === "1") return { ok: false, reason: "The Inaya AI Gateway is temporarily switched off. Please try again later." };
  const { orgs } = await getOrgCollections();
  const org = await orgs.findOne({ _id: toObjectId(orgId) }, { projection: { name: 1, aiGateway: 1, ...PLAN_GATE_PROJECTION } });
  if (!org) return { ok: false, reason: "Company not found." };
  if (!planAllows(org, "aiGateway")) return { ok: false, reason: "The AI Gateway is included in Enterprise, and is an add-on for Business (Billing > Add-ons)." };
  if (!(await isFeatureEnabled("FEATURE_AI_GATEWAY", String(org._id)))) return { ok: false, reason: "The AI Gateway is not switched on for this company yet." };
  const { companyMayOperate } = await import("../licensing/gate.js");
  if (!(await companyMayOperate(org._id))) return { ok: false, reason: "This company's Business OS licence is not active." };
  const policy = policyOf(org); if (!policy.enabled) return { ok: false, reason: "Your company has switched off AI assistant connections." };
  const membership = await getMembership(String(org._id), email); if (!membership) return { ok: false, reason: "You are not an active member of this company." };
  if (!canManageOrg(membership) && !policy.membersMayConnect) return { ok: false, reason: "Only owners and admins can connect AI assistants for this company. Ask an admin to allow members." };
  const tier = tierOf(org);
  return { ok: true, org, orgName: org.name, membership, tier, limits: LIMITS[tier], policy, approvalTools: tier === "enterprise" && policy.approvalTools, changeTools: tier === "enterprise" && policy.changeTools };
}

/** Companies the signed-in person could connect, for the consent page. */
export async function connectableCompanies(email) {
  const { orgMembers, orgs } = await getOrgCollections();
  const ms = await orgMembers.find({ email: normalizeEmail(email), status: "active" }, { projection: { orgId: 1 } }).toArray();
  const out = [];
  for (const m of ms) { const o = await orgs.findOne({ _id: m.orgId }, { projection: { name: 1 } }); if (!o) continue; const e = await gatewayEligibility(String(m.orgId), email); out.push({ orgId: String(m.orgId), name: o.name, ok: e.ok, reason: e.ok ? null : e.reason, tier: e.tier || null, approvalTools: !!e.approvalTools, changeTools: !!e.changeTools }); }
  return out;
}

// ---------------------------------------------------------------- admin (Admin > Integrations > AI Assistants)
async function grants() { const { connectToDatabase } = await import("../mongodb.js"); const { db } = await connectToDatabase(); return db.collection("api_keys"); }
const view = (g) => ({ id: String(g._id), person: g.email, client: g.clientName, scopes: g.scopes, createdAt: g.createdAt, lastUsedAt: g.lastUsedAt, status: g.revokedAt ? "revoked" : Date.now() - Date.parse(g.refreshedAt) > 90 * 86400000 ? "expired" : "active", revokedAt: g.revokedAt || null, revokedBy: g.revokedBy || null });
export async function gatewayAdmin({ orgId, membership }) {
  const { orgs } = await getOrgCollections(); const org = await orgs.findOne({ _id: toObjectId(orgId) }, { projection: { name: 1, aiGateway: 1, ...PLAN_GATE_PROJECTION } });
  const entitled = planAllows(org || {}, "aiGateway"); const switchedOn = await isFeatureEnabled("FEATURE_AI_GATEWAY", orgId);
  const admin = canManageOrg(membership); const g = await grants();
  const q = { kind: "mcp_grant", orgId: toObjectId(orgId), ...(admin ? {} : { email: normalizeEmail(membership.email) }) };
  const rows = await g.find(q).sort({ createdAt: -1 }).limit(200).toArray();
  const { activity } = await import("./audit.js");
  const { listChanges } = await import("./changes.js");
  return { entitled, switchedOn, tier: tierOf(org), admin, policy: policyOf(org), limits: LIMITS[tierOf(org)], connections: rows.map(view), recent: await activity({ orgId, email: admin ? null : membership.email }), changes: await listChanges({ orgId, membership }) };
}
export async function setPolicy({ orgId, membership, actorEmail, input = {} }) {
  if (!canManageOrg(membership)) return { error: "Only an owner or admin can change the AI assistant policy.", status: 403 };
  const { orgs } = await getOrgCollections(); const org = await orgs.findOne({ _id: toObjectId(orgId) }, { projection: { ...PLAN_GATE_PROJECTION, aiGateway: 1 } });
  const cur = policyOf(org); const next = { ...cur };
  if (typeof input.enabled === "boolean") next.enabled = input.enabled;
  if (typeof input.membersMayConnect === "boolean") next.membersMayConnect = input.membersMayConnect;
  if (tierOf(org) === "enterprise") {
    if (typeof input.approvalTools === "boolean") next.approvalTools = input.approvalTools;
    if (typeof input.changeTools === "boolean") next.changeTools = input.changeTools;
    if (Array.isArray(input.disabledModules)) next.disabledModules = [...new Set(input.disabledModules.map((x) => String(x).slice(0, 40)))].slice(0, 100);
  } else if (input.approvalTools !== undefined || input.changeTools !== undefined || input.disabledModules !== undefined) return { error: "Approval tools and module controls are part of Enterprise.", status: 403 };
  await orgs.updateOne({ _id: toObjectId(orgId) }, { $set: { aiGateway: next } });
  await logOrgActivity({ orgId: toObjectId(orgId), recordType: "AI_GATEWAY", recordId: toObjectId(orgId), actorEmail, action: "AI_GATEWAY_POLICY_UPDATED", previousState: null, newState: null, metadata: next }).catch(() => {});
  if (!next.enabled) await revokeAll({ orgId, by: `${actorEmail} (switched off)` });
  return { policy: next };
}
export async function adminRevoke({ orgId, membership, actorEmail, grantId }) {
  const g = await (await grants()).findOne({ _id: toObjectId(grantId), kind: "mcp_grant", orgId: toObjectId(orgId) });
  if (!g) return { error: "Connection not found.", status: 404 };
  if (!canManageOrg(membership) && normalizeEmail(membership.email) !== g.email) return { error: "You can only disconnect your own AI assistants.", status: 403 };
  const { revokeGrant } = await import("./oauth.js"); await revokeGrant({ grantId, by: actorEmail }); return { ok: true };
}
export async function revokeAll({ orgId, email = null, by }) {
  const g = await grants(); const ids = (await g.find({ kind: "mcp_grant", orgId: toObjectId(orgId), revokedAt: null, ...(email ? { email: normalizeEmail(email) } : {}) }, { projection: { _id: 1 } }).toArray()).map((x) => x._id);
  const { revokeGrant } = await import("./oauth.js"); for (const id of ids) await revokeGrant({ grantId: id, by }); return { revoked: ids.length };
}
