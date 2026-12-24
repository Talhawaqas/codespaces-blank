// src/lib/code/engine.js
//
// Inaya Code SOW, Phase 1: the only module that talks to the git engine (Forgejo 15, ADR-IC-001; Gitea 28 is the
// fallback and speaks the same /api/v1). Inaya is the control plane: tenants, people, repositories and access tokens
// are created here with the engine's admin token, never by customers inside the engine.
//
// Configuration (all server-side; nothing here reaches the browser):
//   INAYA_CODE_URL          the engine's HTTPS base URL, e.g. https://code.example.com (no trailing slash needed)
//   INAYA_CODE_ADMIN_TOKEN  an engine site-admin token (secret)
//   INAYA_CODE_GATEWAY_KEY  optional: reads storage use from the gateway in front of the engine (gateway.js; secret)
//   INAYA_CODE_SLUG_KEY     HMAC key for opaque tenant/user names (secret; L3 of the Phase 0 limitations)
// Missing configuration means "not configured": every route answers 503 and nothing is attempted.
//
// Engine errors are reduced to a status and a short reason: engine error bodies can echo internal paths (Phase 0
// limitation L8), so they are logged server-side and never passed through to a customer.

import { createHmac, randomBytes } from "node:crypto";

export function engineConfig(env = process.env) {
  const url = String(env.INAYA_CODE_URL || "").trim().replace(/\/+$/, "");
  const token = String(env.INAYA_CODE_ADMIN_TOKEN || "").trim();
  const slugKey = String(env.INAYA_CODE_SLUG_KEY || "").trim();
  if (!url || !token || !slugKey) return null;
  const gatewayKey = String(env.INAYA_CODE_GATEWAY_KEY || "").trim();
  return { url, token, slugKey, ...(gatewayKey ? { gatewayKey } : {}) };
}

/** Opaque, stable engine names. The engine never sees company names, member e-mails or Inaya ids. */
export function tenantSlug(orgId, slugKey) {
  return "t" + createHmac("sha256", slugKey).update(`org:${orgId}`).digest("hex").slice(0, 15);
}
export function memberUsername(orgId, memberId, slugKey) {
  return "m" + createHmac("sha256", slugKey).update(`member:${orgId}:${memberId}`).digest("hex").slice(0, 15);
}

// Repository names customers may choose: the engine's own rule, narrowed (no leading dot or dash, no ".git").
export const REPO_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;
export function validRepoName(name) {
  const n = String(name || "");
  return REPO_NAME_RE.test(n) && !n.toLowerCase().endsWith(".git") && !n.includes("..");
}

export class EngineError extends Error {
  constructor(status, reason) { super(reason); this.status = status; this.reason = reason; }
}

export function createEngine(cfg, { fetchImpl = globalThis.fetch } = {}) {
  if (!cfg) throw new Error("Inaya Code is not configured.");
  const base = `${cfg.url}/api/v1`;

  async function call(method, path, body, { auth = `token ${cfg.token}`, ok = [200, 201, 204], allow404 = false } = {}) {
    const res = await fetchImpl(base + path, {
      method,
      headers: { Authorization: auth, Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (allow404 && res.status === 404) return null;
    if (!ok.includes(res.status)) {
      const text = await res.text().catch(() => "");
      console.error(`inaya-code engine ${method} ${path.replace(/\/tokens\/.*/, "/tokens/…")} -> ${res.status} ${text.slice(0, 200)}`);
      throw new EngineError(res.status, res.status === 409 || res.status === 422 ? "already exists or invalid" : "engine request failed");
    }
    if (res.status === 204) return {};
    const t = await res.text();
    return t ? JSON.parse(t) : {};
  }

  /** A one-off random password, set by the admin and used once for basic-auth token calls, then thrown away. */
  async function withEphemeralPassword(username, fn) {
    const pw = randomBytes(24).toString("base64url") + "!aA1";
    await call("PATCH", `/admin/users/${username}`, { login_name: username, source_id: 0, password: pw, must_change_password: false });
    const auth = "Basic " + Buffer.from(`${username}:${pw}`).toString("base64");
    return fn(auth);
  }

  return {
    async ensureTenant(slug) {
      const existing = await call("GET", `/orgs/${slug}`, undefined, { allow404: true });
      if (!existing) await call("POST", "/orgs", { username: slug, visibility: "private", repo_admin_change_team_access: false });
      const teams = await call("GET", `/orgs/${slug}/teams`);
      let team = teams.find((t) => t.name === "inaya-members");
      if (!team) {
        team = await call("POST", `/orgs/${slug}/teams`, {
          name: "inaya-members", permission: "write", includes_all_repositories: true, can_create_org_repo: false,
          units: ["repo.code", "repo.issues", "repo.pulls", "repo.releases", "repo.wiki"],
        });
      }
      return { slug, teamId: team.id };
    },

    async ensureUser(username) {
      const u = await call("GET", `/users/${username}`, undefined, { allow404: true });
      if (u) {
        // Re-provisioning a returning member lifts an earlier suspension.
        if (u.prohibit_login) await call("PATCH", `/admin/users/${username}`, { login_name: username, source_id: 0, prohibit_login: false });
        return { username, created: false };
      }
      await call("POST", "/admin/users", {
        username, email: `${username}@users.code.inaya.invalid`, password: randomBytes(24).toString("base64url") + "!aA1",
        must_change_password: false, visibility: "private",
      });
      return { username, created: true };
    },

    async addTeamMember(teamId, username) { await call("PUT", `/teams/${teamId}/members/${username}`); },
    async removeTeamMember(teamId, username) { await call("DELETE", `/teams/${teamId}/members/${username}`, undefined, { allow404: true }); },
    async suspendUser(username) {
      await call("PATCH", `/admin/users/${username}`, { login_name: username, source_id: 0, prohibit_login: true }, { allow404: true });
    },

    async listRepos(slug) {
      const out = [];
      for (let page = 1; page <= 20; page++) {
        const rows = await call("GET", `/orgs/${slug}/repos?page=${page}&limit=50`);
        out.push(...rows);
        if (rows.length < 50) break;
      }
      return out.map((r) => ({ name: r.name, description: r.description || "", archived: !!r.archived, empty: !!r.empty, sizeKb: r.size || 0, defaultBranch: r.default_branch || "main", updatedAt: r.updated_at || null }));
    },
    async createRepo(slug, { name, description = "" }) {
      const r = await call("POST", `/orgs/${slug}/repos`, { name, description: String(description).slice(0, 255), private: true, auto_init: true, default_branch: "main" });
      return { name: r.name };
    },
    async setArchived(slug, name, archived) {
      await call("PATCH", `/repos/${slug}/${encodeURIComponent(name)}`, { archived: !!archived });
    },

    /** Creates a personal access token for git over HTTPS. scope "read" -> read:repository, "write" -> write:repository. */
    async createToken(username, { name, scope }) {
      const scopes = [scope === "read" ? "read:repository" : "write:repository"];
      return withEphemeralPassword(username, async (auth) => {
        const t = await call("POST", `/users/${username}/tokens`, { name, scopes }, { auth });
        return { engineTokenId: t.id, token: t.sha1 };
      });
    },
    async deleteToken(username, engineTokenId) {
      return withEphemeralPassword(username, async (auth) => {
        await call("DELETE", `/users/${username}/tokens/${engineTokenId}`, undefined, { auth, allow404: true });
      });
    },

    /** Storage use and which repositories are resting in reserve storage; null when there is no gateway or no answer. */
    async storage(slug) {
      if (!cfg.gatewayKey) return null;
      try {
        const res = await fetchImpl(`${cfg.url}/_inaya/tenants/${slug}`, { headers: { "x-inaya-key": cfg.gatewayKey }, signal: AbortSignal.timeout(8000) });
        return res.ok ? await res.json() : null;
      } catch (e) { console.error("inaya-code storage status failed:", e.message); return null; }
    },
    /** Sets a company's code storage, e.g. from its plan or its Corporate Reserve allocation. */
    async setStorageLimit(slug, limitBytes) {
      if (!cfg.gatewayKey) throw new EngineError(503, "storage is not configured");
      const res = await fetchImpl(`${cfg.url}/_inaya/tenants/${slug}`, { method: "PUT", headers: { "x-inaya-key": cfg.gatewayKey, "Content-Type": "application/json" }, body: JSON.stringify({ limitBytes }) });
      if (!res.ok) throw new EngineError(res.status, "storage limit was not saved");
      return res.json();
    },

    cloneUrl(slug, repo) { return `${cfg.url}/${slug}/${repo}.git`; },
  };
}
