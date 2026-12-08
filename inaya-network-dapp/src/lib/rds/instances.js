// src/lib/rds/instances.js
//
// RDS/SageMaker/Document Intelligence Gap Expansion SOW, Workstream A control plane. Owns the Inaya-side
// record (name, provider, providerRef, status, department scoping, audit, Evidence Graph) and delegates every
// real database operation to the configured provider (rds/providerRegistry.js) -- this file never talks to
// Supabase's API directly, so adding a second provider later never touches this file's callers.
//
// The database password is never stored in plaintext: it is encrypted with the SAME reversible AES-256-GCM
// scheme this codebase already uses for third-party secrets (integrationCrypto.js, keyed by
// INTEGRATION_ENCRYPTION_KEY, already configured in production -- see project_workflow_automations memory).
// It is decrypted only for the single provisioning call and is never logged, never returned by any read path.

import { toObjectId, canManageOrg } from "../orgs.js";
import { encryptIntegrationSecret, isIntegrationCryptoConfigured } from "../integrationCrypto.js";
import { getRdsCollections, ensureRdsIndexes } from "./db.js";
import { getProvider, listAvailableProviders } from "./providerRegistry.js";
import { fail, nowIso } from "../docIntelligence/common.js";
import { audit, event, link, notify } from "./record.js";
import { checkRateLimit } from "../rateLimit.js";

export const instanceView = (i) => ({ instanceId: String(i._id), name: i.name, provider: i.provider, engine: i.engine, providerRef: i.providerRef, region: i.region || null, status: i.status, highAvailability: !!i.highAvailability, readTarget: i.readTarget || null, createdAt: i.createdAt, updatedAt: i.updatedAt });

export function listConfiguredProviders() { return listAvailableProviders(); }

// Security hardening pass (September 2026): provisioning calls a real, billable external API with
// no cost ceiling of its own -- a compromised or malicious org admin session (or a script that
// simply calls this in a loop) could previously provision unlimited real Supabase projects with
// nothing on Inaya's side to stop it. Same discipline identity/outbound.js already uses for
// webhook subscriptions ("at most 10 active"): a hard per-org cap on top of a rate limit, so even
// a legitimate admin's automation mistake fails safely instead of running up a real bill.
const MAX_ACTIVE_INSTANCES_PER_ORG = 10;

/**
 * Provisions a real database instance through the named provider. `dbPassword` is used once, sent to the
 * provider, then stored only in its encrypted form -- never in plaintext, never logged. Owner/admin only:
 * provisioning a real, potentially billable external resource is not a plain-member action.
 */
export async function provisionInstance({ orgId, membership, actorEmail, providerName, name, organizationSlug, region, dbPassword, highAvailability = false }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can provision a database instance.", 403);
  if (!isIntegrationCryptoConfigured()) return fail("INTEGRATION_ENCRYPTION_KEY is not configured on this server -- no database credential can be stored until it is.", 500);
  const mod = getProvider(providerName);
  if (!mod || !mod.isConfigured()) return fail(`Provider "${providerName}" is not configured on this server.`, 400);
  try { await checkRateLimit({ action: "rds:provision", key: actorEmail, max: 5, windowMs: 60 * 60 * 1000 }); }
  catch { return fail("Too many provisioning attempts in the last hour. Please wait a while.", 429); }
  await ensureRdsIndexes();
  const c = await getRdsCollections(); const oid = toObjectId(orgId);
  const existing = await c.rdsInstances.findOne({ orgId: oid, name });
  if (existing) return fail("An instance with this name already exists.", 409);
  const activeCount = await c.rdsInstances.countDocuments({ orgId: oid, status: { $ne: "deprovisioned" } });
  if (activeCount >= MAX_ACTIVE_INSTANCES_PER_ORG) return fail(`At most ${MAX_ACTIVE_INSTANCES_PER_ORG} active database instances per organization. Delete an unused one first.`, 409);

  const engineCheck = await mod.validateEngine({ engine: "postgres" });
  if (!engineCheck.ok) return fail(engineCheck.error, 400);
  const r = await mod.provision({ organizationSlug, name, region, dbPassword, highAvailability });
  if (!r.ok) return fail(r.error || "Provisioning failed.", r.status && r.status >= 400 && r.status < 500 ? r.status : 502);

  const now = nowIso();
  const doc = { orgId: oid, name, provider: providerName, engine: "postgres", providerRef: r.instance.providerRef, region: r.instance.region, status: r.instance.status || "provisioning", highAvailability: !!highAvailability, dbPasswordEnc: encryptIntegrationSecret(dbPassword), createdAt: now, updatedAt: now, createdBy: actorEmail };
  doc._id = (await c.rdsInstances.insertOne(doc)).insertedId;
  await event({ orgId, type: "INSTANCE_PROVISIONED", recordId: doc._id, actorEmail, metadata: { name, provider: providerName, providerRef: r.instance.providerRef, region: r.instance.region } });
  link({ orgId, subjectId: doc._id, type: "EXECUTED_AS", targetType: "RDS_PROVIDER", targetId: doc._id, note: `${providerName}:${r.instance.providerRef}` });
  notify({ orgId, title: "Database instance provisioned", body: `${name} (${providerName}) is being provisioned.`, dedupeKey: `rds:provision:${doc._id}`, severity: "info", recordId: doc._id });
  return { instance: instanceView(doc) };
}

async function loadInstance(orgId, instanceId) {
  let oid; try { oid = toObjectId(instanceId); } catch { return null; }
  const c = await getRdsCollections();
  return c.rdsInstances.findOne({ _id: oid, orgId: toObjectId(orgId) });
}

export async function listInstances({ orgId }) {
  const c = await getRdsCollections();
  const items = await c.rdsInstances.find({ orgId: toObjectId(orgId) }).sort({ createdAt: -1 }).toArray();
  return { instances: items.map(instanceView) };
}

export async function getInstanceStatus({ orgId, instanceId }) {
  const inst = await loadInstance(orgId, instanceId); if (!inst) return fail("Instance not found.", 404);
  const mod = getProvider(inst.provider); if (!mod) return fail(`Provider "${inst.provider}" is no longer available.`, 500);
  const r = await mod.getInstance({ providerRef: inst.providerRef });
  if (!r.ok) return fail(r.error, 502);
  const c = await getRdsCollections();
  if (r.instance.status !== inst.status) await c.rdsInstances.updateOne({ _id: inst._id }, { $set: { status: r.instance.status, updatedAt: nowIso() } });
  return { instance: instanceView({ ...inst, status: r.instance.status }) };
}

async function lifecycleOp({ orgId, membership, actorEmail, instanceId, op, eventType, label }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can do that.", 403);
  const inst = await loadInstance(orgId, instanceId); if (!inst) return fail("Instance not found.", 404);
  const mod = getProvider(inst.provider); if (!mod) return fail(`Provider "${inst.provider}" is no longer available.`, 500);
  const r = await op(mod, inst);
  if (!r.ok) return fail(r.error, 502);
  await event({ orgId, type: eventType, recordId: inst._id, actorEmail, metadata: { instanceId: String(inst._id), providerRef: inst.providerRef } });
  notify({ orgId, title: `Database instance ${label}`, body: `${inst.name} was ${label} by ${actorEmail}.`, dedupeKey: `rds:${eventType}:${inst._id}`, severity: "info", recordId: inst._id });
  return { ok: true };
}

export const stopInstance = ({ orgId, membership, actorEmail, instanceId }) => lifecycleOp({ orgId, membership, actorEmail, instanceId, op: (mod, inst) => mod.stop({ providerRef: inst.providerRef }), eventType: "INSTANCE_STOPPED", label: "stopped" });
export const startInstance = ({ orgId, membership, actorEmail, instanceId }) => lifecycleOp({ orgId, membership, actorEmail, instanceId, op: (mod, inst) => mod.start({ providerRef: inst.providerRef }), eventType: "INSTANCE_STARTED", label: "started" });

export async function deprovisionInstance({ orgId, membership, actorEmail, instanceId, confirmName }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can do that.", 403);
  const inst = await loadInstance(orgId, instanceId); if (!inst) return fail("Instance not found.", 404);
  if (confirmName !== inst.name) return fail("Type the instance's exact name to confirm deletion.", 400);
  const mod = getProvider(inst.provider); if (!mod) return fail(`Provider "${inst.provider}" is no longer available.`, 500);
  const r = await mod.deprovision({ providerRef: inst.providerRef });
  if (!r.ok) return fail(r.error, 502);
  const c = await getRdsCollections();
  await c.rdsInstances.updateOne({ _id: inst._id }, { $set: { status: "deprovisioned", deletedAt: nowIso(), updatedAt: nowIso() } });
  await event({ orgId, type: "INSTANCE_DEPROVISIONED", recordId: inst._id, actorEmail, metadata: { instanceId: String(inst._id), providerRef: inst.providerRef } });
  notify({ orgId, title: "Database instance deleted", body: `${inst.name} was permanently deleted by ${actorEmail}.`, dedupeKey: `rds:deprovision:${inst._id}`, severity: "warning", recordId: inst._id });
  return { ok: true };
}

export async function listSnapshots({ orgId, instanceId }) {
  const inst = await loadInstance(orgId, instanceId); if (!inst) return fail("Instance not found.", 404);
  const mod = getProvider(inst.provider); if (!mod) return fail(`Provider "${inst.provider}" is no longer available.`, 500);
  if (!mod.capabilities().snapshot) return fail(`Snapshots are not supported by provider "${inst.provider}".`, 400);
  const r = await mod.listSnapshots({ providerRef: inst.providerRef });
  if (!r.ok) return fail(r.error, 502);
  return { snapshots: r.snapshots };
}

export async function restorePointInTime({ orgId, membership, actorEmail, instanceId, recoveryTimeUnix }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can do that.", 403);
  const inst = await loadInstance(orgId, instanceId); if (!inst) return fail("Instance not found.", 404);
  const mod = getProvider(inst.provider); if (!mod) return fail(`Provider "${inst.provider}" is no longer available.`, 500);
  if (!mod.capabilities().pitr) return fail(`Point-in-time restore is not supported by provider "${inst.provider}".`, 400);
  const r = await mod.restorePointInTime({ providerRef: inst.providerRef, recoveryTimeUnix });
  if (!r.ok) return fail(r.error, 502);
  await event({ orgId, type: "PITR_RESTORE_REQUESTED", recordId: inst._id, actorEmail, metadata: { instanceId: String(inst._id), recoveryTimeUnix } });
  notify({ orgId, title: "Point-in-time restore requested", body: `A restore was requested for ${inst.name} by ${actorEmail}. This is destructive -- verify before relying on it.`, dedupeKey: `rds:pitr:${inst._id}:${Date.now()}`, severity: "warning", recordId: inst._id });
  return { ok: true };
}

/** SQL Query Editor over a Workstream-A-hosted database (never legacyDataAccess's own gateway -- a different
 *  source). Any member with access may run a read-only query; only owner/admin may run a write. */
export async function runQuery({ orgId, membership, actorEmail, instanceId, sql, readOnly = true }) {
  if (!readOnly && !canManageOrg(membership)) return fail("Only the owner or an admin can run a write query.", 403);
  const inst = await loadInstance(orgId, instanceId); if (!inst) return fail("Instance not found.", 404);
  const mod = getProvider(inst.provider); if (!mod) return fail(`Provider "${inst.provider}" is no longer available.`, 500);
  if (!mod.capabilities().query) return fail(`Querying is not supported by provider "${inst.provider}".`, 400);
  const r = await mod.runQuery({ providerRef: inst.providerRef, sql, readOnly });
  if (!r.ok) return fail(r.error, 502);
  await event({ orgId, type: "QUERY_EXECUTED", recordId: inst._id, actorEmail, metadata: { instanceId: String(inst._id), readOnly, sqlPreview: String(sql).slice(0, 200) } });
  return { result: r.result };
}

// ---- Read replicas, read failover, metrics -------------------------------------------------------------------

async function withProvider(orgId, instanceId, cap) {
  const inst = await loadInstance(orgId, instanceId); if (!inst) return { err: fail("Instance not found.", 404) };
  const mod = getProvider(inst.provider); if (!mod) return { err: fail(`Provider "${inst.provider}" is no longer available.`, 500) };
  if (!mod.capabilities()[cap]) return { err: fail(`Provider "${inst.provider}" does not support ${cap}.`, 400) };
  return { inst, mod };
}
const providerFail = (r) => fail(r.error || "The provider refused.", r.status && r.status >= 400 && r.status < 500 ? r.status : 502);

export async function listReplicas({ orgId, instanceId }) {
  const { inst, mod, err } = await withProvider(orgId, instanceId, "replicas"); if (err) return err;
  const r = await mod.listReplicas({ providerRef: inst.providerRef });
  if (!r.ok) return providerFail(r);
  return { primary: r.primary, replicas: r.replicas, readTarget: inst.readTarget || null, regions: mod.REPLICA_REGIONS || [] };
}

export async function createReplica({ orgId, membership, actorEmail, instanceId, region }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can add a read replica.", 403);
  const { inst, mod, err } = await withProvider(orgId, instanceId, "replicas"); if (err) return err;
  if (mod.REPLICA_REGIONS && !mod.REPLICA_REGIONS.includes(region)) return fail(`Choose a replica region: ${mod.REPLICA_REGIONS.join(", ")}.`, 400);
  try { await checkRateLimit({ action: "rds:replica", key: actorEmail, max: 5, windowMs: 60 * 60 * 1000 }); }
  catch { return fail("Too many replica requests in the last hour. Please wait a while.", 429); }
  const r = await mod.createReplica({ providerRef: inst.providerRef, region });
  if (!r.ok) return providerFail(r);
  await event({ orgId, type: "REPLICA_CREATED", recordId: inst._id, actorEmail, metadata: { instanceId: String(inst._id), region } });
  notify({ orgId, title: "Read replica requested", body: `${actorEmail} added a read replica of ${inst.name} in ${region}. It is billed by the provider.`, dedupeKey: `rds:replica:${inst._id}:${region}`, severity: "info", recordId: inst._id });
  return { ok: true, region };
}

export async function removeReplica({ orgId, membership, actorEmail, instanceId, identifier }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can remove a read replica.", 403);
  const { inst, mod, err } = await withProvider(orgId, instanceId, "replicas"); if (err) return err;
  if (inst.readTarget?.identifier === identifier) return fail("Reads are failed over to this replica. Fail back first.", 409);
  const r = await mod.removeReplica({ providerRef: inst.providerRef, identifier });
  if (!r.ok) return providerFail(r);
  await event({ orgId, type: "REPLICA_REMOVED", recordId: inst._id, actorEmail, metadata: { instanceId: String(inst._id), identifier } });
  return { ok: true };
}

/** Read failover (the provider fails the primary over itself; see providers/supabase.js). Records which replica
 *  serves reads, so apps that read `readTarget` keep working while the primary is down. */
export async function failoverReads({ orgId, membership, actorEmail, instanceId, force = false, preferRegion }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can fail over.", 403);
  const { inst, mod, err } = await withProvider(orgId, instanceId, "failover"); if (err) return err;
  const r = await mod.failover({ providerRef: inst.providerRef, force: !!force, preferRegion });
  if (!r.ok) return providerFail(r);
  const readTarget = { identifier: r.target.identifier, host: r.target.host, port: r.target.port, database: r.target.database, since: nowIso(), primaryStatus: r.primaryStatus };
  const c = await getRdsCollections();
  await c.rdsInstances.updateOne({ _id: inst._id }, { $set: { readTarget, updatedAt: nowIso() } });
  await event({ orgId, type: "READ_FAILOVER", recordId: inst._id, actorEmail, previousState: inst.readTarget?.identifier || "primary", newState: readTarget.identifier, metadata: { instanceId: String(inst._id), primaryStatus: r.primaryStatus, forced: !!force } });
  notify({ orgId, title: "Database reads failed over", body: `Reads for ${inst.name} now go to replica ${readTarget.host} (primary: ${r.primaryStatus}). Writes wait for the primary.`, dedupeKey: `rds:failover:${inst._id}:${readTarget.identifier}`, severity: "warning", recordId: inst._id });
  return { ok: true, readTarget, mode: r.mode };
}

export async function failbackReads({ orgId, membership, actorEmail, instanceId }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can fail back.", 403);
  const inst = await loadInstance(orgId, instanceId); if (!inst) return fail("Instance not found.", 404);
  if (!inst.readTarget) return fail("Reads are already on the primary.", 409);
  const c = await getRdsCollections();
  await c.rdsInstances.updateOne({ _id: inst._id }, { $set: { readTarget: null, updatedAt: nowIso() } });
  await event({ orgId, type: "READ_FAILBACK", recordId: inst._id, actorEmail, previousState: inst.readTarget.identifier, newState: "primary", metadata: { instanceId: String(inst._id) } });
  return { ok: true };
}

export async function instanceMetrics({ orgId, instanceId }) {
  const { inst, mod, err } = await withProvider(orgId, instanceId, "metrics"); if (err) return err;
  try { await checkRateLimit({ action: "rds:metrics", key: String(inst._id), max: 30, windowMs: 60 * 1000 }); }
  catch { return fail("Metrics were refreshed too often. Try again in a minute.", 429); }
  const r = await mod.metrics({ providerRef: inst.providerRef });
  if (!r.ok) return providerFail(r);
  return { metrics: r.metrics, at: nowIso() };
}
