// src/lib/api-keys.js
//
// Institutional Trust Infrastructure SOW, Phase 4 — API keys for the new
// public/v1 namespace. Same hash-and-store convention orgs.js already
// uses for sessions/magicLinks (generateToken/hashToken, raw value shown
// exactly once at creation, only the hash ever persisted) — no new
// crypto primitive introduced.
//
// requireApiKey() is the API-key equivalent of requireMembership(): it
// resolves to a SYNTHETIC owner-level membership scoped to the key's own
// bound org, and — critically — the caller's request body/query can never
// override which org a key acts as. A public/v1 route must always use
// the orgId requireApiKey() resolves, never one read from the request.

import { getOrgCollections, toObjectId, hashToken, generateToken } from "./orgs.js";
import { finishLater } from "./finishLater.js";

// Security Review 8 Dec 2026: keys used to be owner-level, never expire and have no limit. New keys now carry an
// expiry (default 90 days, at most 365), a scope ("full" or "read": a read key can only make GET requests) and every
// key is rate-limited per minute and records when it was last used. Keys made before this change have no expiresAt
// and keep working until revoked; the Settings list marks them "no expiry" so the owner can rotate them.
export const API_KEY_SCOPES = ["full", "read"];
export const API_KEY_EXPIRY_DAYS = [30, 90, 180, 365];
export const API_KEY_DEFAULT_EXPIRY_DAYS = 90;
export const API_KEY_RATE_PER_MINUTE = Number(process.env.API_KEY_RATE_PER_MINUTE) || 600;
const LAST_USED_WRITE_EVERY_MS = 5 * 60 * 1000;

export async function createApiKey({ orgId, label, actorEmail, scope = "full", expiresInDays = API_KEY_DEFAULT_EXPIRY_DAYS }) {
  if (!API_KEY_SCOPES.includes(scope)) return { error: `scope must be one of: ${API_KEY_SCOPES.join(", ")}.`, status: 400 };
  const days = Number(expiresInDays);
  if (!API_KEY_EXPIRY_DAYS.includes(days)) return { error: `expiresInDays must be one of: ${API_KEY_EXPIRY_DAYS.join(", ")}.`, status: 400 };
  const { apiKeys } = await getOrgCollections();
  const rawKey = `inaya_${generateToken()}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + days * 86400000).toISOString();
  const doc = { orgId: toObjectId(orgId), tokenHash: hashToken(rawKey), label: label || "API key", createdByEmail: actorEmail, createdAt: now.toISOString(), revokedAt: null, scope, expiresAt, lastUsedAt: null };
  const { insertedId } = await apiKeys.insertOne(doc);
  // rawKey is returned ONLY here — it is never stored and can't be
  // recovered later, same guarantee a session cookie/magic link gives.
  return { apiKeyId: insertedId.toString(), rawKey, label: doc.label, createdAt: doc.createdAt, scope, expiresAt };
}

export async function revokeApiKey({ orgId, apiKeyId }) {
  const { apiKeys } = await getOrgCollections();
  const result = await apiKeys.findOneAndUpdate(
    { _id: toObjectId(apiKeyId), orgId: toObjectId(orgId), revokedAt: null },
    { $set: { revokedAt: new Date().toISOString() } },
    { returnDocument: "after" }
  );
  if (!result) return { error: "API key not found, or already revoked.", status: 404 };
  return { revoked: true };
}

export async function listApiKeys({ orgId }) {
  const { apiKeys } = await getOrgCollections();
  const rows = await apiKeys.find({ orgId: toObjectId(orgId), kind: { $ne: "code" } }).sort({ createdAt: -1 }).toArray();
  // Never returns tokenHash — even the hash isn't something a client needs.
  return { apiKeys: rows.map((k) => ({ apiKeyId: k._id.toString(), label: k.label, createdByEmail: k.createdByEmail, createdAt: k.createdAt, revokedAt: k.revokedAt, scope: k.kind === "support" ? "support" : (k.scope || "full"), expiresAt: k.expiresAt || null, lastUsedAt: k.lastUsedAt || null })) };
}

/** The API-key equivalent of requireMembership(req, orgId) — but there is
 *  no orgId parameter here on purpose: the key itself IS the org
 *  assertion, so a route calling this can never be tricked into acting on
 *  a different org than the one the presented key actually belongs to. */
/** One counter document per key per minute in the existing rate_limit_hits collection (its 24h TTL index on createdAt
 *  cleans them up), so a busy integration adds ~1,440 small documents a day, not one per request. */
async function countKeyRequest(keyId) {
  const { connectToDatabase } = await import("./mongodb.js");
  const { db } = await connectToDatabase();
  const now = Date.now(); const minute = Math.floor(now / 60000);
  const doc = await db.collection("rate_limit_hits").findOneAndUpdate(
    { action: "api_key_minute", key: `${keyId}:${minute}` },
    { $inc: { count: 1 }, $setOnInsert: { createdAt: new Date(now) } },
    { upsert: true, returnDocument: "after" }
  );
  return { count: doc?.count ?? 1, retryAfterSeconds: Math.max(1, Math.ceil(((minute + 1) * 60000 - now) / 1000)) };
}

export async function requireApiKey(req) {
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return { error: "Missing API key.", status: 401 };
  const rawKey = authHeader.slice("Bearer ".length).trim();

  const { apiKeys } = await getOrgCollections();
  // Customer Service SOW: support-kind keys (scoped, possibly bound to a portal customer) must never open an
  // existing owner-level public route, so this legacy resolver refuses them.
  const key = await apiKeys.findOne({ tokenHash: hashToken(rawKey), revokedAt: null, kind: { $nin: ["support", "code"] } }); // Inaya Code git tokens (kind "code") are never API keys
  if (!key) return { error: "Invalid or revoked API key.", status: 401 };
  if (key.expiresAt && new Date(key.expiresAt).getTime() <= Date.now()) return { error: "This API key has expired. Create a new one in Settings.", status: 401, code: "API_KEY_EXPIRED" };
  const method = String(req.method || "GET").toUpperCase();
  if (key.scope === "read" && method !== "GET" && method !== "HEAD") return { error: "This API key is read-only.", status: 403, code: "API_KEY_READ_ONLY" };
  const rl = await countKeyRequest(key._id);
  if (rl.count > API_KEY_RATE_PER_MINUTE) return { error: "Too many requests for this API key. Slow down and retry.", status: 429, code: "RATE_LIMITED", retryAfterSeconds: rl.retryAfterSeconds };
  if (!key.lastUsedAt || Date.now() - new Date(key.lastUsedAt).getTime() > LAST_USED_WRITE_EVERY_MS) {
    finishLater(apiKeys.updateOne({ _id: key._id }, { $set: { lastUsedAt: new Date().toISOString() } }).catch(() => {}));
  }
  // Company license (License Manager SOW 9.3): API keys stop working while the license is restricted.
  const { companyMayOperate } = await import("./licensing/gate.js");
  if (!(await companyMayOperate(key.orgId))) return { error: "This company's Business OS license is not active.", status: 403, code: "LICENSE_RESTRICTED" };
  // API access is a Business and Enterprise feature (planGates.js).
  const { requirePlanFeature } = await import("./planGates.js");
  const gate = await requirePlanFeature(key.orgId.toString(), "apiAccess");
  if (gate) return gate;

  return { orgId: key.orgId.toString(), membership: { role: "owner" } };
}
