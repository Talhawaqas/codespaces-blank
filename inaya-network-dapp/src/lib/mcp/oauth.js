// src/lib/mcp/oauth.js -- Inaya AI Gateway: the OAuth 2.1 authorisation server for remote MCP clients (SOW INAYA-AI-GATEWAY-
// MCP-SOW-2026-V1 section 7; MCP authorization spec revisions 2025-06-18 and 2026-07-28, checked 28 Nov 2026).
//
// Client identification, all three MCP mechanisms:
//   - Client ID Metadata Documents (client_id is an https URL serving JSON: Claude's "published identity"), fetched with the
//     SSRF-safe fetcher, cached for a day;
//   - Dynamic Client Registration (RFC 7591, public clients, PKCE only) for clients such as ChatGPT;
//   - pre-registered clients (same store).
// Authorisation code + PKCE S256 only; exact redirect-URI match; codes single-use for 2 minutes; `resource` (RFC 8707) bound to
// this server's MCP URL and checked on every token. Access tokens are HMAC-signed (key derived from INTEGRATION_ENCRYPTION_KEY
// under its own label), 60 minutes; refresh tokens rotate, and replaying a rotated one revokes the whole connection.
// Sign-in (passkey, company SSO, emailed code or magic link) is Inaya's own; OAuth is only the authorisation protocol on top.
//
// Storage, no new collections: connections ("grants") and registered clients live in `api_keys` (kinds "mcp_grant" /
// "mcp_client", tokenHash set to a non-key value because of that collection's unique index); codes in `mfa_pending`.
import { createHmac, createHash, timingSafeEqual, randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "../mongodb.js";
import { hashToken, generateToken, normalizeEmail, toObjectId, getMembership } from "../orgs.js";
import { logOrgActivity } from "../org-activity-log.js";
import { gatewayEligibility } from "./policy.js";

export const SCOPES = {
  "inaya.read": "Read company information you are allowed to see",
  "inaya.draft": "Prepare drafts (nothing is saved or sent without you)",
  "inaya.approve": "Submit requests for approval (a person approves them in Inaya)",
  "inaya.change": "Make changes you confirm (owners, admins, controllers and managers; every change can be undone in Inaya)",
};
const CODE_TTL_MS = 2 * 60 * 1000;
export const ACCESS_TTL_S = 60 * 60;
const REFRESH_IDLE_MS = 90 * 24 * 3600 * 1000;
const CIMD_TTL_MS = 24 * 3600 * 1000;
const nowIso = () => new Date().toISOString();

export class OAuthError extends Error { constructor(status, error, description) { super(description); this.status = status; this.error = error; } }
const fail = (status, error, description) => { throw new OAuthError(status, error, description); };

/** Canonical public origin and MCP resource URL (www and apex both accepted on the way in, one value in tokens). */
export function siteOrigin() { return (process.env.MCP_PUBLIC_ORIGIN || process.env.NEXT_PUBLIC_SITE_URL || "https://www.inayanetwork.com").replace(/\/$/, ""); }
export const mcpResource = () => `${siteOrigin()}/api/mcp`;
export function sameResource(r) {
  try { const a = new URL(String(r)); const b = new URL(mcpResource()); const h = (x) => x.hostname.replace(/^www\./, ""); return a.protocol === "https:" && h(a) === h(b) && a.pathname.replace(/\/$/, "") === b.pathname; } catch { return false; }
}

async function cols() { const { db } = await connectToDatabase(); return { keys: db.collection("api_keys"), pending: db.collection("mfa_pending") }; }
function tokenKey() {
  const k = process.env.INTEGRATION_ENCRYPTION_KEY || (process.env.NODE_ENV !== "production" ? "inaya-dev-mcp-key" : "");
  if (!k) fail(503, "server_error", "Token signing is not configured on this server.");
  return createHash("sha256").update(`inaya-mcp-access-token|${k}`).digest();
}
const b64u = (x) => Buffer.from(x).toString("base64url");
export const challengeOf = (v) => createHash("sha256").update(String(v)).digest("base64url");
export function signAccessToken({ grantId, exp, scope }) {
  const body = b64u(JSON.stringify({ g: String(grantId), exp, aud: mcpResource(), scope }));
  return `mcp1.${body}.${b64u(createHmac("sha256", tokenKey()).update(body).digest())}`;
}
export function readAccessToken(token, now = Date.now()) {
  const [v, body, sig] = String(token || "").split(".");
  if (v !== "mcp1" || !body || !sig) return null;
  const want = createHmac("sha256", tokenKey()).update(body).digest(); const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  let p; try { p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
  if (!p?.g || !Number.isFinite(p.exp) || p.exp * 1000 <= now || !sameResource(p.aud)) return null;
  return p;
}

// ---------------------------------------------------------------- clients
const isLoopback = (u) => u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
function cleanRedirects(list) {
  if (!Array.isArray(list) || !list.length || list.length > 10) fail(400, "invalid_redirect_uri", "Give one to ten redirect URIs.");
  return list.map((r) => { let u; try { u = new URL(String(r)); } catch { fail(400, "invalid_redirect_uri", "A redirect URI is not a valid URL."); } if (u.hash || !(u.protocol === "https:" || isLoopback(u))) fail(400, "invalid_redirect_uri", "Redirect URIs must be https (or a local loopback address)."); return u.toString(); });
}
/** RFC 7591 dynamic registration: public clients only (token_endpoint_auth_method "none"), PKCE required. */
export async function registerClient(body = {}) {
  const redirect_uris = cleanRedirects(body.redirect_uris);
  const client_name = String(body.client_name || "AI assistant").replace(/[\u0000-\u001f<>]/g, "").slice(0, 80);
  if (body.token_endpoint_auth_method && body.token_endpoint_auth_method !== "none") fail(400, "invalid_client_metadata", "Only public clients (token_endpoint_auth_method none, with PKCE) are supported.");
  const client_id = `inaya-mcp-${randomBytes(12).toString("base64url")}`; const { keys } = await cols();
  await keys.insertOne({ kind: "mcp_client", tokenHash: `mcp-client:${client_id}`, clientId: client_id, clientName: client_name, redirectUris: redirect_uris, source: "dcr", createdAt: nowIso() });
  return { client_id, client_name, redirect_uris, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], client_id_issued_at: Math.floor(Date.now() / 1000) };
}
let fetcher = null; export function __setClientFetcher(fn) { fetcher = fn; }
/** Resolves a client: a registered/pre-registered client id, or a Client ID Metadata Document URL. */
export async function getClient(clientId) {
  const id = String(clientId || "").slice(0, 500); if (!id) fail(400, "invalid_request", "client_id is required.");
  const { keys } = await cols();
  if (/^https:\/\//.test(id)) {
    const cached = await keys.findOne({ kind: "mcp_client", clientId: id, source: "cimd" });
    if (cached && Date.now() - Date.parse(cached.fetchedAt) < CIMD_TTL_MS) return cached;
    let doc;
    try {
      const f = fetcher || (async (u) => { const { ssrfSafeFetch } = await import("../ssrfSafeFetch.js"); const r = await ssrfSafeFetch(u, { timeoutMs: 8000, maxBytes: 64 * 1024, headers: { Accept: "application/json" } }); if (!r.ok) throw new Error(`status ${r.status}`); return r.json(); });
      doc = await f(id);
    } catch { if (cached) return cached; fail(400, "invalid_client", "Could not read the AI assistant's client information."); }
    if (!doc || doc.client_id !== id) fail(400, "invalid_client", "The AI assistant's client information doesn't match its id.");
    const rec = { kind: "mcp_client", tokenHash: `mcp-client:${id}`, clientId: id, clientName: String(doc.client_name || new URL(id).hostname).replace(/[\u0000-\u001f<>]/g, "").slice(0, 80), redirectUris: cleanRedirects(doc.redirect_uris), source: "cimd", fetchedAt: nowIso() };
    await keys.updateOne({ kind: "mcp_client", clientId: id }, { $set: rec, $setOnInsert: { createdAt: nowIso() } }, { upsert: true });
    return rec;
  }
  const c = await keys.findOne({ kind: "mcp_client", clientId: id }); if (!c) fail(400, "invalid_client", "Unknown AI assistant (client_id). Remove and add the connector again.");
  return c;
}

// ---------------------------------------------------------------- authorise
export async function validateAuthorizeParams(q) {
  if (q.response_type !== "code") fail(400, "unsupported_response_type", "Only response_type=code is supported.");
  const client = await getClient(q.client_id);
  const redirect = String(q.redirect_uri || ""); if (!client.redirectUris.includes(redirect)) fail(400, "invalid_request", "The redirect address isn't registered for this AI assistant.");
  if ((q.code_challenge_method || "S256") !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(String(q.code_challenge || ""))) fail(400, "invalid_request", "PKCE (S256) is required.");
  if (q.resource && !sameResource(q.resource)) fail(400, "invalid_target", "This sign-in is for a different service.");
  const asked = String(q.scope || "inaya.read").split(/\s+/).filter(Boolean); const scopes = asked.filter((s) => SCOPES[s]); if (!scopes.includes("inaya.read")) scopes.unshift("inaya.read");
  return { client: { clientId: client.clientId, clientName: client.clientName, redirectHost: new URL(redirect).host }, redirectUri: redirect, codeChallenge: q.code_challenge, state: q.state ? String(q.state).slice(0, 500) : null, scopes, resource: mcpResource() };
}
/** The signed-in person approves: a single-use code bound to client, redirect, PKCE, company and the scopes they kept. */
export async function approve({ email, orgId, params, scopes: chosen }) {
  const p = await validateAuthorizeParams(params);
  const e = await gatewayEligibility(orgId, email); if (!e.ok) fail(403, "access_denied", e.reason);
  const scopes = p.scopes.filter((s) => (chosen ? chosen.includes(s) || s === "inaya.read" : true)).filter((s) => (s !== "inaya.approve" || e.approvalTools) && (s !== "inaya.change" || e.changeTools));
  const code = generateToken(); const { pending } = await cols();
  await pending.insertOne({ tokenHash: hashToken(code), purpose: "mcp-code", email: normalizeEmail(email), orgId: toObjectId(orgId), clientId: p.client.clientId, clientName: p.client.clientName, redirectUri: p.redirectUri, codeChallenge: p.codeChallenge, scopes, usedAt: null, attempts: 0, expiresAt: new Date(Date.now() + CODE_TTL_MS).toISOString(), createdAt: nowIso() });
  const u = new URL(p.redirectUri); u.searchParams.set("code", code); if (p.state) u.searchParams.set("state", p.state); u.searchParams.set("iss", siteOrigin());
  return { redirect: u.toString() };
}
export async function deny(params) { const p = await validateAuthorizeParams(params); const u = new URL(p.redirectUri); u.searchParams.set("error", "access_denied"); if (p.state) u.searchParams.set("state", p.state); u.searchParams.set("iss", siteOrigin()); return { redirect: u.toString() }; }

// ---------------------------------------------------------------- token
function issue(grantId, scopes) { const exp = Math.floor(Date.now() / 1000) + ACCESS_TTL_S; return { access_token: signAccessToken({ grantId, exp, scope: scopes.join(" ") }), token_type: "Bearer", expires_in: ACCESS_TTL_S, scope: scopes.join(" ") }; }
export async function exchangeToken(form) {
  const { keys, pending } = await cols();
  if (form.resource && !sameResource(form.resource)) fail(400, "invalid_target", "Tokens are only issued for this server's MCP endpoint.");
  if (form.grant_type === "authorization_code") {
    const row = await pending.findOneAndUpdate({ tokenHash: hashToken(String(form.code || "")), purpose: "mcp-code", usedAt: null }, { $set: { usedAt: nowIso() } });
    if (!row || Date.parse(row.expiresAt) < Date.now()) fail(400, "invalid_grant", "The sign-in code is invalid or expired. Try connecting again.");
    if (row.clientId !== String(form.client_id || row.clientId)) fail(400, "invalid_grant", "This code was issued to another client.");
    if (row.redirectUri !== String(form.redirect_uri || "")) fail(400, "invalid_grant", "redirect_uri does not match.");
    if (!form.code_verifier || challengeOf(form.code_verifier) !== row.codeChallenge) fail(400, "invalid_grant", "PKCE verification failed.");
    const e = await gatewayEligibility(String(row.orgId), row.email); if (!e.ok) fail(400, "invalid_grant", e.reason);
    const refresh = generateToken(); const _id = new ObjectId();
    await keys.insertOne({ _id, kind: "mcp_grant", tokenHash: `mcp-grant:${_id}`, orgId: row.orgId, email: row.email, clientId: row.clientId, clientName: row.clientName, scopes: row.scopes, refreshHash: hashToken(refresh), previousRefreshHashes: [], createdAt: nowIso(), lastUsedAt: nowIso(), refreshedAt: nowIso(), revokedAt: null, revokedBy: null });
    await logOrgActivity({ orgId: row.orgId, recordType: "AI_GATEWAY", recordId: _id, actorEmail: row.email, action: "AI_ASSISTANT_CONNECTED", previousState: null, newState: null, metadata: { client: row.clientName, scopes: row.scopes } }).catch(() => {});
    return { ...issue(_id, row.scopes), refresh_token: refresh };
  }
  if (form.grant_type === "refresh_token") {
    const h = hashToken(String(form.refresh_token || ""));
    const g = await keys.findOne({ kind: "mcp_grant", refreshHash: h });
    if (!g) {
      const reused = await keys.findOne({ kind: "mcp_grant", previousRefreshHashes: h, revokedAt: null });
      if (reused) { await keys.updateOne({ _id: reused._id }, { $set: { revokedAt: nowIso(), revokedBy: "system:refresh-token-reuse" } }); await logOrgActivity({ orgId: reused.orgId, recordType: "AI_GATEWAY", recordId: reused._id, actorEmail: "system", action: "AI_ASSISTANT_REVOKED", previousState: null, newState: null, metadata: { reason: "refresh token reused" } }).catch(() => {}); }
      fail(400, "invalid_grant", "This connection is no longer valid. Connect again.");
    }
    if (g.revokedAt) fail(400, "invalid_grant", "This connection was disconnected in Inaya.");
    if (Date.now() - Date.parse(g.refreshedAt) > REFRESH_IDLE_MS) fail(400, "invalid_grant", "This connection expired after 90 days without use. Connect again.");
    const e = await gatewayEligibility(String(g.orgId), g.email); if (!e.ok) fail(400, "invalid_grant", e.reason);
    const refresh = generateToken();
    const u = await keys.updateOne({ _id: g._id, refreshHash: h }, { $set: { refreshHash: hashToken(refresh), refreshedAt: nowIso() }, $push: { previousRefreshHashes: { $each: [h], $slice: -20 } } });
    if (!u.modifiedCount) fail(400, "invalid_grant", "This connection was refreshed elsewhere. Connect again.");
    const scopes = g.scopes.filter((s) => (s !== "inaya.approve" || e.approvalTools) && (s !== "inaya.change" || e.changeTools));
    return { ...issue(g._id, scopes), refresh_token: refresh };
  }
  fail(400, "unsupported_grant_type", "Use authorization_code or refresh_token.");
}
export async function revokeToken(token) {
  const { keys } = await cols(); const p = readAccessToken(token, 0);
  const g = p ? await keys.findOne({ _id: toObjectId(p.g), kind: "mcp_grant" }) : await keys.findOne({ kind: "mcp_grant", refreshHash: hashToken(String(token || "")) });
  if (g && !g.revokedAt) await revokeGrant({ grantId: g._id, by: "ai-assistant" });
  return { ok: true }; // RFC 7009: always 200
}
export async function revokeGrant({ grantId, by }) {
  const { keys } = await cols();
  const g = await keys.findOneAndUpdate({ _id: toObjectId(String(grantId)), kind: "mcp_grant", revokedAt: null }, { $set: { revokedAt: nowIso(), revokedBy: String(by).slice(0, 120) } });
  if (g) await logOrgActivity({ orgId: g.orgId, recordType: "AI_GATEWAY", recordId: g._id, actorEmail: String(by).slice(0, 120), action: "AI_ASSISTANT_REVOKED", previousState: null, newState: null, metadata: { person: g.email, client: g.clientName } }).catch(() => {});
  return { ok: !!g };
}

/** Bearer token -> the live connection context. Every MCP request re-checks the connection, the person's membership and roles,
 *  the company's package, add-on, switch and policy (SOW 7.3: re-check on every call). Returns { ctx } or { status, error }. */
export async function resolveBearer(req) {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") || ""); if (!m) return { status: 401, error: "Sign in required." };
  const p = readAccessToken(m[1].trim()); if (!p) return { status: 401, error: "The access token is invalid or expired.", invalidToken: true };
  const { keys } = await cols(); const g = await keys.findOne({ _id: toObjectId(p.g), kind: "mcp_grant" });
  if (!g || g.revokedAt) return { status: 401, error: "This connection was disconnected in Inaya.", invalidToken: true };
  const e = await gatewayEligibility(String(g.orgId), g.email); if (!e.ok) return { status: 403, error: e.reason };
  const membership = await getMembership(String(g.orgId), g.email); if (!membership) return { status: 403, error: "You are no longer a member of this company." };
  await keys.updateOne({ _id: g._id }, { $set: { lastUsedAt: nowIso() } });
  const scopes = String(p.scope || "").split(" ").filter((s) => g.scopes.includes(s)).filter((s) => (s !== "inaya.approve" || e.approvalTools) && (s !== "inaya.change" || e.changeTools));
  return { ctx: { grantId: String(g._id), orgId: String(g.orgId), email: g.email, membership, clientName: g.clientName, clientId: g.clientId, scopes, tier: e.tier, limits: e.limits, policy: e.policy, orgName: e.orgName } };
}
