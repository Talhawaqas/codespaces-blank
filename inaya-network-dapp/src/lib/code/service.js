// src/lib/code/service.js
//
// Inaya Code SOW, Phase 1: the control plane between the Business OS and the git engine (engine.js).
//
// No new MongoDB collections (Atlas is at its collection limit):
//   * the tenant lives on the organization document:  orgs.code = { slug, teamId, enabledAt, enabledBy, users: [...] }
//     where users = [{ memberId, username, provisionedAt }] maps Inaya members to opaque engine usernames;
//   * git access tokens live in the existing api_keys collection with kind "code". Only metadata is stored: no token,
//     no token hash (so a git token can never be presented as a Business OS API key), plus the engine's token id so the
//     sweep can delete it. The raw token is shown to its owner exactly once.
//
// Expiry and revocation are enforced by Inaya (the engine's tokens do not expire, Phase 0 limitation L2): sweepCode()
// runs inside the identity worker every 5 minutes and deletes engine tokens that expired or were revoked here (including
// by identity revocation, which revokes every api_keys row of the person), and removes people who left the company from
// the engine team and suspends them.
//
// Every function takes an optional `deps` ({ collections, engine, now, log }) so tests can run without Atlas.

import { engineConfig, createEngine, tenantSlug, memberUsername, validRepoName, EngineError } from "./engine.js";

export const CODE_TOKEN_SCOPES = ["read", "write"];
export const CODE_TOKEN_EXPIRY_DAYS = [7, 30, 90];
export const CODE_TOKEN_DEFAULT_DAYS = 30;
export const CODE_TOKENS_PER_MEMBER = 10;
export const CODE_MAX_REPOS = Number(process.env.INAYA_CODE_MAX_REPOS) || 50;

const isManager = (m) => m && (m.role === "owner" || m.role === "admin");
const fail = (status, error, code) => ({ error, status, ...(code ? { code } : {}) });

async function defaultDeps() {
  const { getOrgCollections, toObjectId } = await import("../orgs.js");
  const { orgs, orgMembers, apiKeys } = await getOrgCollections();
  const cfg = engineConfig();
  const { logOrgActivity } = await import("../org-activity-log.js");
  return {
    collections: { orgs, orgMembers, apiKeys }, toObjectId, cfg, engine: cfg ? createEngine(cfg) : null,
    now: () => new Date(), log: (e) => logOrgActivity(e).catch((err) => console.error("inaya-code audit failed:", err.message)),
  };
}
async function resolve(deps) { return deps || defaultDeps(); }

async function loadTenant(d, orgId) {
  const org = await d.collections.orgs.findOne({ _id: d.toObjectId(orgId) }, { projection: { code: 1 } });
  return org?.code?.slug ? org.code : null;
}

/** What the Inaya Code screen shows. Never calls the engine when the company has not switched Inaya Code on. */
export async function getCodeStatus({ orgId, membership }, deps) {
  const d = await resolve(deps);
  if (!d.cfg) return { configured: false };
  const tenant = await loadTenant(d, orgId);
  if (!tenant) return { configured: true, enabled: false, canManage: isManager(membership) };
  const me = (tenant.users || []).find((u) => String(u.memberId) === String(membership._id));
  const [repos, stored] = await Promise.all([d.engine.listRepos(tenant.slug), d.engine.storage?.(tenant.slug) ?? null]);
  const kept = new Map((stored?.repos || []).map((r) => [r.name, r]));
  return {
    configured: true, enabled: true, canManage: isManager(membership), enabledAt: tenant.enabledAt,
    gitUsername: me?.username || null, maxRepos: CODE_MAX_REPOS,
    storage: stored ? { usedBytes: stored.usedBytes, limitBytes: stored.limitBytes, bigFileBytes: stored.bigFileBytes } : null,
    repos: repos.map((r) => ({ ...r, cloneUrl: d.engine.cloneUrl(tenant.slug, r.name), resting: !!kept.get(r.name.toLowerCase())?.resting, savedAt: kept.get(r.name.toLowerCase())?.savedAt || null })),
  };
}

/** Owner/admin: create the company's engine tenant (idempotent). */
export async function enableCode({ orgId, membership, actorEmail }, deps) {
  const d = await resolve(deps);
  if (!d.cfg) return fail(503, "Inaya Code is not available yet.", "CODE_NOT_CONFIGURED");
  if (!isManager(membership)) return fail(403, "Only the owner or an admin can switch on Inaya Code.");
  const existing = await loadTenant(d, orgId);
  if (existing) return { enabled: true, already: true };
  const slug = tenantSlug(String(orgId), d.cfg.slugKey);
  const { teamId } = await d.engine.ensureTenant(slug);
  const code = { slug, teamId, enabledAt: d.now().toISOString(), enabledBy: actorEmail, users: [] };
  await d.collections.orgs.updateOne({ _id: d.toObjectId(orgId), "code.slug": { $exists: false } }, { $set: { code } });
  await d.log({ orgId, recordType: "inaya_code", recordId: orgId, actorEmail, action: "code.enabled", newState: "enabled", metadata: {} });
  return { enabled: true };
}

/** Makes sure this member has an engine account in the company's team; returns the engine username. */
async function provisionMember(d, orgId, tenant, membership) {
  const existing = (tenant.users || []).find((u) => String(u.memberId) === String(membership._id));
  const username = existing?.username || memberUsername(String(orgId), String(membership._id), d.cfg.slugKey);
  await d.engine.ensureUser(username);
  await d.engine.addTeamMember(tenant.teamId, username);
  if (!existing) {
    await d.collections.orgs.updateOne(
      { _id: d.toObjectId(orgId), "code.users.memberId": { $ne: String(membership._id) } },
      { $push: { "code.users": { memberId: String(membership._id), username, provisionedAt: d.now().toISOString() } } }
    );
  }
  return username;
}

export async function createRepo({ orgId, membership, actorEmail, name, description }, deps) {
  const d = await resolve(deps);
  if (!d.cfg) return fail(503, "Inaya Code is not available yet.", "CODE_NOT_CONFIGURED");
  if (!isManager(membership)) return fail(403, "Only the owner or an admin can create a repository.");
  if (!validRepoName(name)) return fail(400, "Use 1-63 letters, digits, dots, dashes or underscores, starting with a letter or digit.");
  const tenant = await loadTenant(d, orgId);
  if (!tenant) return fail(409, "Switch on Inaya Code first.", "CODE_NOT_ENABLED");
  const repos = await d.engine.listRepos(tenant.slug);
  if (repos.length >= CODE_MAX_REPOS) return fail(409, `Your company has reached the limit of ${CODE_MAX_REPOS} repositories.`, "CODE_REPO_LIMIT");
  if (repos.some((r) => r.name.toLowerCase() === String(name).toLowerCase())) return fail(409, "A repository with that name already exists.");
  try { await d.engine.createRepo(tenant.slug, { name, description }); }
  catch (e) { if (e instanceof EngineError && (e.status === 409 || e.status === 422)) return fail(409, "A repository with that name already exists."); throw e; }
  await d.log({ orgId, recordType: "inaya_code", recordId: orgId, actorEmail, action: "code.repo.created", newState: name, metadata: { repo: name } });
  return { name, cloneUrl: d.engine.cloneUrl(tenant.slug, name) };
}

/** Archive (read-only) or restore. Deleting a repository is deliberately not offered in Phase 1. */
export async function setRepoArchived({ orgId, membership, actorEmail, name, archived }, deps) {
  const d = await resolve(deps);
  if (!d.cfg) return fail(503, "Inaya Code is not available yet.", "CODE_NOT_CONFIGURED");
  if (!isManager(membership)) return fail(403, "Only the owner or an admin can archive a repository.");
  const tenant = await loadTenant(d, orgId);
  if (!tenant) return fail(409, "Switch on Inaya Code first.", "CODE_NOT_ENABLED");
  const repos = await d.engine.listRepos(tenant.slug);
  if (!repos.some((r) => r.name === name)) return fail(404, "Repository not found.");
  await d.engine.setArchived(tenant.slug, name, archived);
  await d.log({ orgId, recordType: "inaya_code", recordId: orgId, actorEmail, action: archived ? "code.repo.archived" : "code.repo.restored", newState: name, metadata: { repo: name } });
  return { name, archived: !!archived };
}

const tokenView = (k) => ({ tokenId: k._id.toString(), label: k.label, scope: k.scope, createdByEmail: k.createdByEmail, createdAt: k.createdAt, expiresAt: k.expiresAt, revokedAt: k.revokedAt || null, gitUsername: k.engineUser });

export async function listCodeTokens({ orgId, membership, all = false }, deps) {
  const d = await resolve(deps);
  const q = { orgId: d.toObjectId(orgId), kind: "code" };
  if (!(all && isManager(membership))) q.memberId = String(membership._id);
  const rows = await d.collections.apiKeys.find(q).sort({ createdAt: -1 }).limit(200).toArray();
  return { tokens: rows.map(tokenView) };
}

/** Creates a git token for the signed-in member. Step-up (when the member has MFA) is checked by the route. */
export async function createCodeToken({ orgId, membership, actorEmail, label, scope = "write", expiresInDays = CODE_TOKEN_DEFAULT_DAYS }, deps) {
  const d = await resolve(deps);
  if (!d.cfg) return fail(503, "Inaya Code is not available yet.", "CODE_NOT_CONFIGURED");
  if (!CODE_TOKEN_SCOPES.includes(scope)) return fail(400, `scope must be one of: ${CODE_TOKEN_SCOPES.join(", ")}.`);
  const days = Number(expiresInDays);
  if (!CODE_TOKEN_EXPIRY_DAYS.includes(days)) return fail(400, `expiresInDays must be one of: ${CODE_TOKEN_EXPIRY_DAYS.join(", ")}.`);
  const tenant = await loadTenant(d, orgId);
  if (!tenant) return fail(409, "Inaya Code is not switched on for your company.", "CODE_NOT_ENABLED");
  const now = d.now();
  const active = await d.collections.apiKeys.countDocuments({ orgId: d.toObjectId(orgId), kind: "code", memberId: String(membership._id), revokedAt: null, expiresAt: { $gt: now.toISOString() } });
  if (active >= CODE_TOKENS_PER_MEMBER) return fail(409, `You already have ${CODE_TOKENS_PER_MEMBER} active git tokens. Revoke one first.`, "CODE_TOKEN_LIMIT");
  const username = await provisionMember(d, orgId, tenant, membership);
  const cleanLabel = String(label || "Git token").replace(/[^\w .-]/g, "").slice(0, 60) || "Git token";
  const engineName = `inaya-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const { engineTokenId, token } = await d.engine.createToken(username, { name: engineName, scope });
  const doc = {
    orgId: d.toObjectId(orgId), kind: "code", tokenHash: `code-engine:${engineTokenId}:${username}`, /* never an API key; the field has a unique index */ label: cleanLabel, scope, createdByEmail: actorEmail, memberId: String(membership._id),
    engineUser: username, engineTokenId, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + days * 86400000).toISOString(),
    revokedAt: null, engineRevokedAt: null,
  };
  const { insertedId } = await d.collections.apiKeys.insertOne(doc);
  await d.log({ orgId, recordType: "inaya_code_token", recordId: insertedId, actorEmail, action: "code.token.created", newState: "active", metadata: { scope, expiresInDays: days } });
  // `token` is returned ONLY here and never stored.
  return { tokenId: insertedId.toString(), token, gitUsername: username, scope, expiresAt: doc.expiresAt, label: cleanLabel };
}

export async function revokeCodeToken({ orgId, membership, actorEmail, tokenId }, deps) {
  const d = await resolve(deps);
  let _id; try { _id = d.toObjectId(tokenId); } catch { return fail(400, "Invalid token id."); }
  const q = { _id, orgId: d.toObjectId(orgId), kind: "code", revokedAt: null };
  if (!isManager(membership)) q.memberId = String(membership._id);
  const now = d.now().toISOString();
  const k = await d.collections.apiKeys.findOneAndUpdate(q, { $set: { revokedAt: now, revokedReason: "revoked by user" } }, { returnDocument: "after" });
  if (!k) return fail(404, "Token not found, or already revoked.");
  // Delete it in the engine straight away; if the engine is unreachable the sweep retries.
  if (d.engine) {
    try { await d.engine.deleteToken(k.engineUser, k.engineTokenId); await d.collections.apiKeys.updateOne({ _id }, { $set: { engineRevokedAt: now } }); }
    catch (e) { console.error("inaya-code: immediate token delete failed, the sweep will retry:", e.message); }
  }
  await d.log({ orgId, recordType: "inaya_code_token", recordId: _id, actorEmail, action: "code.token.revoked", previousState: "active", newState: "revoked", metadata: {} });
  return { revoked: true };
}

/** Background pass (identity worker): enforce expiry/revocation in the engine and remove people who left. */
export async function sweepCode(deps, { batch = 200 } = {}) {
  const d = await resolve(deps);
  if (!d.cfg) return { skipped: "not configured" };
  const now = d.now().toISOString();
  const out = { tokensDeleted: 0, tokensFailed: 0, membersRemoved: 0 };
  const due = await d.collections.apiKeys.find({ kind: "code", private: { $ne: true }, engineRevokedAt: null, $or: [{ revokedAt: { $ne: null } }, { expiresAt: { $lte: now } }] }).limit(batch).toArray();
  for (const k of due) {
    try {
      await d.engine.deleteToken(k.engineUser, k.engineTokenId);
      await d.collections.apiKeys.updateOne({ _id: k._id }, { $set: { engineRevokedAt: now, ...(k.revokedAt ? {} : { revokedAt: now, revokedReason: "expired" }) } });
      out.tokensDeleted++;
    } catch (e) { out.tokensFailed++; console.error("inaya-code sweep: token delete failed:", e.message); }
  }
  const tenants = await d.collections.orgs.find({ "code.slug": { $exists: true } }, { projection: { code: 1 } }).limit(500).toArray();
  for (const org of tenants) {
    const users = org.code.users || [];
    if (!users.length) continue;
    const ids = users.map((u) => { try { return d.toObjectId(u.memberId); } catch { return null; } }).filter(Boolean);
    const live = await d.collections.orgMembers.find({ _id: { $in: ids }, orgId: org._id }, { projection: { _id: 1, identityFrozenAt: 1, status: 1 } }).toArray();
    const keep = new Set(live.filter((m) => !m.identityFrozenAt && (!m.status || m.status === "active")).map((m) => String(m._id)));
    for (const u of users.filter((x) => !keep.has(String(x.memberId)))) {
      try {
        // Tokens first (deleting needs a login), then out of the team, then suspended.
        const open = await d.collections.apiKeys.find({ kind: "code", private: { $ne: true }, orgId: org._id, memberId: String(u.memberId), engineRevokedAt: null }).toArray();
        for (const k of open) { await d.engine.deleteToken(k.engineUser, k.engineTokenId); await d.collections.apiKeys.updateOne({ _id: k._id }, { $set: { engineRevokedAt: now, revokedAt: k.revokedAt || now, revokedReason: k.revokedReason || "left the company" } }); }
        await d.engine.removeTeamMember(org.code.teamId, u.username);
        await d.engine.suspendUser(u.username);
        await d.collections.orgs.updateOne({ _id: org._id }, { $pull: { "code.users": { memberId: u.memberId } } });
        await d.log({ orgId: org._id, recordType: "inaya_code", recordId: org._id, actorEmail: "system", action: "code.member.removed", newState: u.username, metadata: {} });
        out.membersRemoved++;
      } catch (e) { console.error("inaya-code sweep: member removal failed:", e.message); }
    }
  }
  return out;
}
