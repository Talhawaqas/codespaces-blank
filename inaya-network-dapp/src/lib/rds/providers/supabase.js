// src/lib/rds/providers/supabase.js
//
// RDS/SageMaker/Document Intelligence Gap Expansion SOW, Workstream A. A real DatabaseProvider backed by the
// real Supabase Management API (api.supabase.com/v1) -- the architectural decision this SOW's own audit
// flagged (RDS_SAGEMAKER_DOCINT_CAPABILITY_AUDIT.md, Decision 1): Vercel serverless cannot host a Postgres
// engine process, so Inaya's "managed database service" provisions and controls a REAL external engine
// instead of pretending to run one itself. Same shape as legacyDataAccess/connectorRegistry.js's connector
// interface and pinningProviders/*'s "another storage-like backend" pattern -- a flat, honestly-documented
// module, not a class hierarchy.
//
// Endpoints used (confirmed current, Sept 2026, via supabase.com/docs/reference/api):
//   POST   /v1/projects                                  -- create a project (provision)
//   GET    /v1/projects                                  -- list projects
//   GET    /v1/projects/{ref}                             -- get one project (status/health)
//   DELETE /v1/projects/{ref}                             -- delete (deprovision)
//   POST   /v1/projects/{ref}/pause                       -- stop
//   POST   /v1/projects/{ref}/restore                     -- start / resume
//   GET    /v1/organizations                              -- list orgs (a project must belong to one)
//   GET    /v1/projects/{ref}/database/backups            -- list backups / snapshots
//   POST   /v1/projects/{ref}/database/backups/restore-pitr  -- point-in-time restore
//   POST   /v1/projects/{ref}/database/query               -- run a SQL statement (used by the SQL Query
//                                                              Editor over THIS provider only -- unrelated
//                                                              to legacyDataAccess/sqlGateway.js, which
//                                                              queries a different, already-existing source)
//
// Auth: `Authorization: Bearer ${SUPABASE_ACCESS_TOKEN}` -- a Management API personal access token, read from
// the environment ONLY, never stored in Mongo, never logged, never returned to a client. This module never
// receives or handles the token's value from a caller -- it reads it once, from process.env, at call time.
//
//   POST   /v1/projects/{ref}/read-replicas/setup        -- add a read replica in a region (Beta; Pro plan and up)
//   POST   /v1/projects/{ref}/read-replicas/remove       -- remove one by its database identifier
//   GET    /v1/projects/{ref}/config/database/pooler     -- lists the primary and every read replica (database_type)
//   GET    /v1/projects/{ref}/health?services=db         -- primary database health
//   GET    /v1/projects/{ref}/analytics/endpoints/metrics -- Prometheus scrape of the project
// (replicas, health and metrics confirmed against Supabase's published OpenAPI spec, Dec 2026)
//
// What this provider does NOT claim (SOW's own "never overstate" discipline):
//   - Primary (write) failover: Supabase has no API to trigger it. With high_availability: true Supabase fails
//     the primary over itself. failover() here is READ failover only: when the primary is unhealthy it picks
//     a healthy read replica and returns its endpoint so reads keep working; writes wait for the primary.
//   - Replica lag: the API does not report it; metrics() returns what the Prometheus scrape contains.
//   - Tested against the published API shapes at the fetch boundary, not a live paid project.

const API_BASE = "https://api.supabase.com/v1";
const REQUIRED_ENV = "SUPABASE_ACCESS_TOKEN";

export function isConfigured() {
  return !!process.env[REQUIRED_ENV];
}

export function capabilities() {
  return {
    provision: true, start: true, stop: true, deprovision: true,
    snapshot: true, pitr: true, // Supabase PITR is a paid add-on; provision() surfaces the plan requirement, never silently no-ops
    replicas: true, failover: "read", // read replicas (Beta, Pro plan); failover is read-only -- see header
    query: true, metrics: true,
  };
}

async function call(path, { method = "GET", body, text = false } = {}) {
  const token = process.env[REQUIRED_ENV];
  if (!token) return { ok: false, status: 0, error: `${REQUIRED_ENV} is not configured on this server.` };
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  } catch (err) { return { ok: false, status: 0, error: `Supabase Management API is unreachable: ${String(err.message || err).slice(0, 160)}` }; }
  if (text && res.ok) return { ok: true, status: res.status, data: await res.text() };
  let json = null;
  try { json = await res.json(); } catch { /* empty body on some 2xx responses */ }
  if (!res.ok) return { ok: false, status: res.status, error: (json && (json.message || json.error)) || `Supabase API returned ${res.status}.` };
  return { ok: true, status: res.status, data: json };
}

/** Every write requires the caller to already have confirmed the target organization with the human operator
 *  (this module never guesses which Supabase organization to provision into). */
export async function listOrganizations() {
  const r = await call("/v1/organizations");
  if (!r.ok) return r;
  return { ok: true, organizations: (r.data || []).map((o) => ({ id: o.id, name: o.name })) };
}

export async function validateEngine({ engine }) {
  return engine === "postgres" ? { ok: true } : { ok: false, error: `Only "postgres" is supported by this provider (asked for "${engine}").` };
}

/** Provisions a real Supabase project. `dbPassword` must already be a strong, generated secret the caller
 *  supplies (this module never invents or stores it in plaintext -- it is sent once, over TLS, to Supabase's
 *  own API, exactly as their own dashboard flow does; Inaya's own credential storage keeps only a reference,
 *  per credentials.js's envelope-encryption pattern used elsewhere in this codebase, e.g. s3-compat/credentials.js). */
export async function provision({ organizationSlug, name, region = "us-east-1", dbPassword, highAvailability = false }) {
  if (!organizationSlug) return { ok: false, error: "organizationSlug is required (see listOrganizations())." };
  if (!name || name.length > 63) return { ok: false, error: "A project name (max 63 chars) is required." };
  if (!dbPassword || dbPassword.length < 12) return { ok: false, error: "dbPassword must be at least 12 characters." };
  const r = await call("/v1/projects", { method: "POST", body: { organization_slug: organizationSlug, name, region, db_pass: dbPassword, high_availability: !!highAvailability } });
  if (!r.ok) return r;
  return { ok: true, instance: { providerRef: r.data.ref, engine: "postgres", region: r.data.region, status: r.data.status, createdAt: r.data.created_at } };
}

export async function getInstance({ providerRef }) {
  const r = await call(`/v1/projects/${providerRef}`);
  if (!r.ok) return r;
  return { ok: true, instance: { providerRef: r.data.ref, engine: "postgres", region: r.data.region, status: r.data.status } };
}

export async function start({ providerRef }) { return call(`/v1/projects/${providerRef}/restore`, { method: "POST" }); }
export async function stop({ providerRef }) { return call(`/v1/projects/${providerRef}/pause`, { method: "POST" }); }
export async function deprovision({ providerRef }) { return call(`/v1/projects/${providerRef}`, { method: "DELETE" }); }

export async function listSnapshots({ providerRef }) {
  const r = await call(`/v1/projects/${providerRef}/database/backups`);
  if (!r.ok) return r;
  return { ok: true, snapshots: r.data };
}

/** `recoveryTimeUnix`: a Unix timestamp within the project's PITR retention window. Requires the project to
 *  be on a plan with PITR enabled -- Supabase itself returns 403 otherwise, surfaced here rather than hidden. */
export async function restorePointInTime({ providerRef, recoveryTimeUnix }) {
  if (!Number.isFinite(recoveryTimeUnix)) return { ok: false, error: "recoveryTimeUnix (a Unix timestamp) is required." };
  return call(`/v1/projects/${providerRef}/database/backups/restore-pitr`, { method: "POST", body: { recovery_time_target_unix: recoveryTimeUnix } });
}

export const REPLICA_REGIONS = ["us-east-1", "us-east-2", "us-west-1", "us-west-2", "ap-east-1", "ap-southeast-1", "ap-northeast-1", "ap-northeast-2", "ap-southeast-2", "eu-west-1", "eu-west-2", "eu-west-3", "eu-north-1", "eu-central-1", "eu-central-2", "ca-central-1", "ap-south-1", "sa-east-1"];

/** The primary and its read replicas, from the pooler config (host/port/name only -- no connection strings). */
export async function listReplicas({ providerRef }) {
  const r = await call(`/v1/projects/${providerRef}/config/database/pooler`);
  if (!r.ok) return r;
  const dbs = (Array.isArray(r.data) ? r.data : []).map((d) => ({ identifier: d.identifier, role: d.database_type === "READ_REPLICA" ? "replica" : "primary", host: d.db_host, port: d.db_port, database: d.db_name, poolMode: d.pool_mode || null }));
  const seen = new Set();
  const unique = dbs.filter((d) => (seen.has(d.identifier + d.port) ? false : seen.add(d.identifier + d.port)));
  return { ok: true, primary: unique.find((d) => d.role === "primary") || null, replicas: unique.filter((d) => d.role === "replica") };
}

export async function createReplica({ providerRef, region }) {
  if (!REPLICA_REGIONS.includes(region)) return { ok: false, error: `Choose a replica region: ${REPLICA_REGIONS.join(", ")}.` };
  const r = await call(`/v1/projects/${providerRef}/read-replicas/setup`, { method: "POST", body: { read_replica_region: region } });
  if (!r.ok && r.status === 402) return { ...r, error: `Read replicas need a Supabase Pro plan or higher. ${r.error}` };
  return r.ok ? { ok: true, region } : r;
}

export async function removeReplica({ providerRef, identifier }) {
  if (!identifier || !/^[a-z0-9-]+$/.test(identifier)) return { ok: false, error: "A replica identifier is required." };
  return call(`/v1/projects/${providerRef}/read-replicas/remove`, { method: "POST", body: { database_identifier: identifier } });
}

export async function primaryHealth({ providerRef }) {
  const r = await call(`/v1/projects/${providerRef}/health?services=db&timeout_ms=3000`);
  if (!r.ok) return r;
  const db = (r.data || []).find((x) => x.name === "db");
  return { ok: true, status: db?.status || "UNKNOWN", healthy: db?.status === "ACTIVE_HEALTHY" };
}

/** Read failover: when the primary is not healthy (or `force`), point reads at a replica. `preferRegion`
 *  picks a replica whose identifier names that region. Writes are not failed over (see header). */
export async function failover({ providerRef, force = false, preferRegion }) {
  const h = await primaryHealth({ providerRef });
  if (!h.ok) return h;
  if (h.healthy && !force) return { ok: false, status: 409, error: "The primary database is healthy, so reads stay on it. Use force to move reads anyway." };
  const l = await listReplicas({ providerRef });
  if (!l.ok) return l;
  if (!l.replicas.length) return { ok: false, status: 409, error: "There is no read replica to fail over to. Add one first." };
  const target = (preferRegion && l.replicas.find((x) => x.identifier.includes(`-rr-${preferRegion}-`))) || l.replicas[0];
  return { ok: true, mode: "read", primaryStatus: h.status, target };
}

// Prometheus text: `name{labels} value [timestamp]`. Only samples, never comments.
export function parsePrometheus(text) {
  const out = [];
  for (const line of String(text).split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const m = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{(.*)\})?\s+(\S+)/.exec(line);
    if (!m) continue;
    const labels = {};
    if (m[3]) for (const p of m[3].matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g)) labels[p[1]] = p[2].replace(/\\(.)/g, "$1");
    const value = Number(m[4]);
    if (Number.isFinite(value)) out.push({ name: m[1], labels, value });
  }
  return out;
}

/** Headline numbers from the scrape. A number is null when the scrape doesn't contain it -- never estimated. */
export function summarizeMetrics(samples) {
  const all = (n, f = () => true) => samples.filter((s) => s.name === n && f(s.labels));
  const sum = (n, f) => { const x = all(n, f); return x.length ? x.reduce((a, s) => a + s.value, 0) : null; };
  const memTotal = sum("node_memory_MemTotal_bytes"); const memAvail = sum("node_memory_MemAvailable_bytes");
  const dataDisk = (l) => l.mountpoint === "/data" || (!all("node_filesystem_size_bytes", (x) => x.mountpoint === "/data").length && l.mountpoint === "/");
  const fsSize = sum("node_filesystem_size_bytes", dataDisk); const fsAvail = sum("node_filesystem_avail_bytes", dataDisk);
  const cpuAll = sum("node_cpu_seconds_total"); const cpuIdle = sum("node_cpu_seconds_total", (l) => l.mode === "idle");
  const pct = (a, b) => (a === null || b === null || !b ? null : Math.round((a / b) * 1000) / 10);
  return {
    connections: sum("pg_stat_database_num_backends"),
    databaseSizeBytes: sum("pg_database_size_bytes"),
    memoryUsedPercent: memTotal === null || memAvail === null ? null : pct(memTotal - memAvail, memTotal),
    diskUsedPercent: fsSize === null || fsAvail === null ? null : pct(fsSize - fsAvail, fsSize),
    cpuBusyPercentSinceBoot: cpuAll === null || cpuIdle === null ? null : pct(cpuAll - cpuIdle, cpuAll),
    replicationLagSeconds: sum("pg_replication_lag_seconds") ?? sum("physical_replication_lag_physical_replication_lag_seconds"),
    sampleCount: samples.length,
  };
}

export async function metrics({ providerRef }) {
  const r = await call(`/v1/projects/${providerRef}/analytics/endpoints/metrics`, { text: true });
  if (!r.ok) return r;
  return { ok: true, metrics: summarizeMetrics(parsePrometheus(r.data)) };
}

/** Runs one SQL statement through the Management API against the project itself (governed, audited, never a
 *  raw unauthenticated pass-through) -- the seam the SQL Query Editor (Workstream B) calls into for a
 *  Workstream-A-hosted database, entirely separate from legacyDataAccess/sqlGateway.js's existing gateway. */
export async function runQuery({ providerRef, sql, readOnly = true }) {
  if (!sql || typeof sql !== "string") return { ok: false, error: "sql is required." };
  const r = await call(`/v1/projects/${providerRef}/database/query`, { method: "POST", body: { query: sql, read_only: readOnly } });
  if (!r.ok) return r;
  return { ok: true, result: r.data };
}
