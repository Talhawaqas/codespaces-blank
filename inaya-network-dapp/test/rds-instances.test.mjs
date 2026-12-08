// Managed Database Service (RDS/SageMaker/Document Intelligence Gap Expansion SOW, Workstream A). Real
// database for Inaya's own control-plane records; the Supabase Management API itself is intercepted at the
// fetch boundary (same technique test/help-support.test.mjs uses for Resend) -- this suite never creates,
// pauses, or deletes a real project on any real Supabase account, and never sends a real password anywhere.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { getOrgCollections, ensureOrgIndexes, createSession } from "../src/lib/orgs.js";
import { getRdsCollections } from "../src/lib/rds/db.js";
import { decryptIntegrationSecret } from "../src/lib/integrationCrypto.js";
import { provisionInstance, listInstances, startInstance, stopInstance, deprovisionInstance, runQuery, listConfiguredProviders, listReplicas, createReplica, removeReplica, failoverReads, failbackReads, instanceMetrics } from "../src/lib/rds/instances.js";
import { parsePrometheus, summarizeMetrics } from "../src/lib/rds/providers/supabase.js";
import { flushEvidence } from "../src/lib/rds/record.js";
import { listBusinessEvents } from "../src/lib/businessEvents.js";
import clientPromise from "../src/lib/mongodb.js";

const RUN = randomBytes(3).toString("hex"); const created = [];
process.env.INTEGRATION_ENCRYPTION_KEY = process.env.INTEGRATION_ENCRYPTION_KEY || randomBytes(32).toString("base64");
process.env.SUPABASE_ACCESS_TOKEN = process.env.SUPABASE_ACCESS_TOKEN || "sbp_test_token_never_real";

const sb = { replicas: [], dbStatus: "ACTIVE_HEALTHY", plan: "pro" };
const METRICS_TEXT = `# HELP node_cpu_seconds_total Seconds the CPUs spent in each mode.
# TYPE node_cpu_seconds_total counter
node_cpu_seconds_total{cpu="0",mode="idle",service_type="db"} 750
node_cpu_seconds_total{cpu="0",mode="user",service_type="db"} 200
node_cpu_seconds_total{cpu="0",mode="system",service_type="db"} 50
node_memory_MemTotal_bytes{service_type="db"} 1.073741824e+09
node_memory_MemAvailable_bytes{service_type="db"} 268435456
node_filesystem_size_bytes{device="/dev/nvme1n1",mountpoint="/data",service_type="db"} 8e+09
node_filesystem_avail_bytes{device="/dev/nvme1n1",mountpoint="/data",service_type="db"} 6e+09
node_filesystem_size_bytes{device="/dev/root",mountpoint="/",service_type="db"} 1e+10
pg_stat_database_num_backends{datname="postgres",server="localhost:5432",service_type="db"} 12
pg_stat_database_num_backends{datname="template1",server="localhost:5432",service_type="db"} 0
pg_database_size_bytes{datname="postgres",server="localhost:5432",service_type="db"} 5.24288e+07
`;
const realFetch = globalThis.fetch;
const calls = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (!u.startsWith("https://api.supabase.com/")) return realFetch(url, init);
  calls.push({ url: u, method: init?.method || "GET", body: init?.body ? JSON.parse(init.body) : null });
  if (u.endsWith("/v1/projects") && init?.method === "POST") return new Response(JSON.stringify({ ref: `proj-${RUN}`, organization_id: "org-1", name: JSON.parse(init.body).name, region: JSON.parse(init.body).region || "us-east-1", created_at: new Date().toISOString(), status: "COMING_UP" }), { status: 201 });
  if (/\/v1\/projects\/proj-.*\/pause$/.test(u)) return new Response(JSON.stringify({ ref: `proj-${RUN}`, status: "PAUSING" }), { status: 200 });
  if (/\/v1\/projects\/proj-.*\/restore$/.test(u)) return new Response(JSON.stringify({ ref: `proj-${RUN}`, status: "RESTORING" }), { status: 200 });
  if (/\/v1\/projects\/proj-.*$/.test(u) && init?.method === "DELETE") return new Response(JSON.stringify({ ref: `proj-${RUN}` }), { status: 200 });
  if (/\/v1\/projects\/proj-.*\/database\/query$/.test(u)) return new Response(JSON.stringify([{ result: "ok" }]), { status: 201 });
  // Read replicas, health and metrics, shaped as in Supabase's published OpenAPI spec.
  if (/\/read-replicas\/setup$/.test(u)) { const region = JSON.parse(init.body).read_replica_region; if (sb.plan === "free") return new Response(JSON.stringify({ message: "Read replicas are only available on Pro and above" }), { status: 402 }); sb.replicas.push(`proj-${RUN}-rr-${region}-abcde`); return new Response(null, { status: 204 }); }
  if (/\/read-replicas\/remove$/.test(u)) { const id = JSON.parse(init.body).database_identifier; sb.replicas = sb.replicas.filter((x) => x !== id); return new Response(null, { status: 204 }); }
  if (/\/config\/database\/pooler$/.test(u)) return new Response(JSON.stringify([
    { identifier: `proj-${RUN}`, database_type: "PRIMARY", is_using_scram_auth: true, db_user: "postgres", db_host: "aws-0-us-east-1.pooler.supabase.com", db_port: 6543, db_name: "postgres", connection_string: "postgresql://postgres.x:[YOUR-PASSWORD]@h:6543/postgres", pool_mode: "transaction" },
    ...sb.replicas.map((id) => ({ identifier: id, database_type: "READ_REPLICA", is_using_scram_auth: true, db_user: "postgres", db_host: `${id}.pooler.supabase.com`, db_port: 6543, db_name: "postgres", connection_string: "postgresql://postgres.x:[YOUR-PASSWORD]@h:6543/postgres", pool_mode: "transaction" })),
  ]), { status: 200 });
  if (/\/health\?services=db/.test(u)) return new Response(JSON.stringify([{ name: "db", healthy: sb.dbStatus === "ACTIVE_HEALTHY", status: sb.dbStatus }]), { status: 200 });
  if (/\/analytics\/endpoints\/metrics$/.test(u)) return new Response(METRICS_TEXT, { status: 200, headers: { "Content-Type": "text/plain" } });
  return new Response(JSON.stringify({ message: "unhandled test route" }), { status: 500 });
};

after(async () => {
  globalThis.fetch = realFetch;
  await flushEvidence().catch(() => {});
  try {
    const c = await getOrgCollections();
    for (const n of (await c.db.listCollections({}, { nameOnly: true }).toArray()).map((x) => x.name)) { try { await c.db.collection(n).deleteMany({ orgId: { $in: created } }); } catch { /* ignore */ } }
    await c.orgs.deleteMany({ _id: { $in: created } });
    await c.db.collection("sessions").deleteMany({ email: new RegExp(`^rds-${RUN}`) });
    const rds = await getRdsCollections();
    await rds.rdsInstances.deleteMany({ orgId: { $in: created } });
  } catch { /* best effort */ }
  try { await (await clientPromise).close(); } catch { /* ignore */ }
});

let orgId, ownerToken, ownerMembership, memberMembership, instanceId;

test("setup", async () => {
  await ensureOrgIndexes(); const c = await getOrgCollections(); const now = new Date().toISOString();
  orgId = (await c.orgs.insertOne({ name: `rds-${RUN}-co`, createdAt: now })).insertedId; created.push(orgId);
  ownerMembership = { role: "owner" }; memberMembership = { role: "member" };
  ownerToken = (await createSession(`rds-${RUN}-owner@example.com`)).sessionToken;
  assert.ok(listConfiguredProviders().includes("supabase"), "supabase should be configured once SUPABASE_ACCESS_TOKEN is set");
});

test("a plain member cannot provision; the real Supabase API is called with the real fields, and the password is never stored in plaintext", async () => {
  const denied = await provisionInstance({ orgId: String(orgId), membership: memberMembership, actorEmail: "x@example.com", providerName: "supabase", name: `di-${RUN}`, organizationSlug: "acme-org", dbPassword: "correct horse battery staple", highAvailability: false });
  assert.equal(denied.status, 403);

  const r = await provisionInstance({ orgId: String(orgId), membership: ownerMembership, actorEmail: `rds-${RUN}-owner@example.com`, providerName: "supabase", name: `di-${RUN}`, organizationSlug: "acme-org", dbPassword: "correct horse battery staple", highAvailability: false });
  assert.ok(!r.error, JSON.stringify(r)); instanceId = r.instance.instanceId;
  assert.equal(r.instance.providerRef, `proj-${RUN}`);

  const createCall = calls.find((c) => c.url.endsWith("/v1/projects") && c.method === "POST");
  assert.ok(createCall, "the create-project call should have gone out");
  assert.equal(createCall.body.organization_slug, "acme-org");
  assert.equal(createCall.body.db_pass, "correct horse battery staple", "the real password must reach the real provider once");

  const rds = await getRdsCollections();
  const stored = await rds.rdsInstances.findOne({ orgId });
  assert.ok(!JSON.stringify(stored).includes("correct horse battery staple"), "the plaintext password must never be stored");
  assert.equal(decryptIntegrationSecret(stored.dbPasswordEnc), "correct horse battery staple", "but it must be recoverable from its encrypted form");

  const dup = await provisionInstance({ orgId: String(orgId), membership: ownerMembership, actorEmail: "owner@example.com", providerName: "supabase", name: `di-${RUN}`, organizationSlug: "acme-org", dbPassword: "another password here" });
  assert.equal(dup.status, 409, "a second instance with the same name must be refused");
});

test("lifecycle: stop/start call the real provider endpoints; a plain member cannot", async () => {
  const denied = await stopInstance({ orgId: String(orgId), membership: memberMembership, actorEmail: "x@example.com", instanceId });
  assert.equal(denied.status, 403);
  const stop = await stopInstance({ orgId: String(orgId), membership: ownerMembership, actorEmail: "owner@example.com", instanceId });
  assert.ok(stop.ok, JSON.stringify(stop));
  assert.ok(calls.some((c) => c.url.includes("/pause")));
  const start = await startInstance({ orgId: String(orgId), membership: ownerMembership, actorEmail: "owner@example.com", instanceId });
  assert.ok(start.ok, JSON.stringify(start));
  assert.ok(calls.some((c) => c.url.includes("/restore")));
});

test("query: a read query is allowed for a plain member; a write query needs owner/admin", async () => {
  const read = await runQuery({ orgId: String(orgId), membership: memberMembership, actorEmail: "x@example.com", instanceId, sql: "select 1", readOnly: true });
  assert.ok(read.result, JSON.stringify(read));
  const write = await runQuery({ orgId: String(orgId), membership: memberMembership, actorEmail: "x@example.com", instanceId, sql: "delete from x", readOnly: false });
  assert.equal(write.status, 403);
  const writeOk = await runQuery({ orgId: String(orgId), membership: ownerMembership, actorEmail: "owner@example.com", instanceId, sql: "delete from x", readOnly: false });
  assert.ok(writeOk.result, JSON.stringify(writeOk));
});

test("evidence graph: the instance is a real subject with an EXECUTED_AS relationship to its provider ref", async () => {
  await flushEvidence();
  const events = await listBusinessEvents({ orgId: String(orgId), membership: ownerMembership, subjectType: "RDS_INSTANCE" });
  const ev = events.find((e) => String(e.subjectId) === instanceId);
  assert.ok(ev, "an Evidence Graph subject should exist for this instance");
  assert.ok(ev.relationships.some((r) => r.type === "EXECUTED_AS"));
});

test("deletion requires typing the exact instance name, and calls the real delete endpoint", async () => {
  const wrongName = await deprovisionInstance({ orgId: String(orgId), membership: ownerMembership, actorEmail: "owner@example.com", instanceId, confirmName: "not-the-name" });
  assert.equal(wrongName.status, 400);
  const ok = await deprovisionInstance({ orgId: String(orgId), membership: ownerMembership, actorEmail: "owner@example.com", instanceId, confirmName: `di-${RUN}` });
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.ok(calls.some((c) => /\/v1\/projects\/proj-.*$/.test(c.url) && c.method === "DELETE"));
  const list = await listInstances({ orgId: String(orgId) });
  assert.equal(list.instances.find((i) => i.instanceId === instanceId).status, "deprovisioned");
});

test("security hardening: provisioning is rate-limited per actor, not just per org", async () => {
  const actor = `ratelimit-${RUN}@example.com`;
  const results = [];
  for (let i = 0; i < 6; i++) {
    results.push(await provisionInstance({ orgId: String(orgId), membership: ownerMembership, actorEmail: actor, providerName: "supabase", name: `di-rl-${RUN}-${i}`, organizationSlug: "acme-org", dbPassword: "correct horse battery staple" }));
  }
  assert.equal(results.slice(0, 5).every((r) => !r.error), true, JSON.stringify(results.slice(0, 5)));
  assert.equal(results[5].status, 429, JSON.stringify(results[5]));
});

test("security hardening: at most 10 active instances per organization, even for a real owner/admin call", async () => {
  const rds = await getRdsCollections();
  const now = new Date().toISOString();
  // Seed enough fake "active" instances directly to be certain the org is at/over the cap,
  // regardless of how many real ones earlier tests in this file left behind.
  await rds.rdsInstances.insertMany(Array.from({ length: 10 }, (_, i) => ({ orgId, name: `cap-test-${RUN}-${i}`, provider: "supabase", engine: "postgres", providerRef: `proj-cap-${RUN}-${i}`, status: "provisioning", createdAt: now, updatedAt: now, createdBy: "owner@example.com" })));
  const overCap = await provisionInstance({ orgId: String(orgId), membership: ownerMembership, actorEmail: `cap-${RUN}@example.com`, providerName: "supabase", name: `di-over-cap-${RUN}`, organizationSlug: "acme-org", dbPassword: "correct horse battery staple" });
  assert.equal(overCap.status, 409, JSON.stringify(overCap));
  assert.match(overCap.error, /at most 10 active/i);
});

test("read replicas: add in a region, listed from the pooler config without connection strings; plan gate is explained", async () => {
  const o = { orgId: String(orgId), instanceId };
  assert.equal((await createReplica({ ...o, membership: memberMembership, actorEmail: "x@example.com", region: "eu-west-2" })).status, 403);
  assert.match((await createReplica({ ...o, membership: ownerMembership, actorEmail: `rds-${RUN}-owner@example.com`, region: "mars-1" })).error, /Choose a replica region/);
  sb.plan = "free";
  const gated = await createReplica({ ...o, membership: ownerMembership, actorEmail: `rds-${RUN}-owner@example.com`, region: "eu-west-2" });
  assert.equal(gated.status, 402); assert.match(gated.error, /Pro plan/);
  sb.plan = "pro";
  assert.ok((await createReplica({ ...o, membership: ownerMembership, actorEmail: `rds-${RUN}-owner@example.com`, region: "eu-west-2" })).ok);
  assert.deepEqual(calls.findLast((c) => c.url.endsWith("/read-replicas/setup")).body, { read_replica_region: "eu-west-2" });
  const l = await listReplicas(o);
  assert.equal(l.primary.role, "primary"); assert.equal(l.replicas.length, 1);
  assert.equal(l.replicas[0].identifier, `proj-${RUN}-rr-eu-west-2-abcde`);
  assert.ok(!JSON.stringify(l).includes("connection_string") && !JSON.stringify(l).includes("PASSWORD"));
});

test("read failover: refused while the primary is healthy unless forced; moves reads when it is down; fail back", async () => {
  const o = { orgId: String(orgId), instanceId, membership: ownerMembership, actorEmail: `rds-${RUN}-owner@example.com` };
  const healthy = await failoverReads(o);
  assert.equal(healthy.status, 409); assert.match(healthy.error, /healthy/);
  sb.dbStatus = "UNHEALTHY";
  const f = await failoverReads(o);
  assert.ok(f.ok, JSON.stringify(f)); assert.equal(f.mode, "read");
  assert.equal(f.readTarget.identifier, `proj-${RUN}-rr-eu-west-2-abcde`); assert.equal(f.readTarget.primaryStatus, "UNHEALTHY");
  assert.equal((await listInstances({ orgId: String(orgId) })).instances.find((i) => i.instanceId === instanceId).readTarget.identifier, f.readTarget.identifier);
  assert.equal((await removeReplica({ ...o, identifier: f.readTarget.identifier })).status, 409, "the replica serving reads can't be removed");
  assert.ok((await failbackReads(o)).ok);
  assert.equal((await failbackReads(o)).status, 409);
  sb.dbStatus = "ACTIVE_HEALTHY";
  assert.ok((await failoverReads({ ...o, force: true })).ok, "force works on a healthy primary");
  await failbackReads(o);
  assert.ok((await removeReplica({ ...o, identifier: `proj-${RUN}-rr-eu-west-2-abcde` })).ok);
  assert.equal((await failoverReads({ ...o, force: true })).status, 409, "no replica, no failover");
});

test("metrics: Prometheus scrape summarized; missing series are null, not guessed", async () => {
  const m = await instanceMetrics({ orgId: String(orgId), instanceId });
  assert.deepEqual(m.metrics, { connections: 12, databaseSizeBytes: 52428800, memoryUsedPercent: 75, diskUsedPercent: 25, cpuBusyPercentSinceBoot: 25, replicationLagSeconds: null, sampleCount: 11 });
  const empty = summarizeMetrics(parsePrometheus("# nothing\n"));
  assert.equal(empty.connections, null); assert.equal(empty.memoryUsedPercent, null);
  assert.deepEqual(parsePrometheus('a_b{x="q\\"z",y="2"} 3 1700000000'), [{ name: "a_b", labels: { x: 'q"z', y: "2" }, value: 3 }]);
});
