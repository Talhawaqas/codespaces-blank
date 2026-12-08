// test/s3-routing.test.mjs -- storage routing per bucket (s3-compat/routing.js): a bucket routed to the company's own
// S3-compatible storage writes its encrypted pieces there and reads them back from there; other buckets and objects
// written before routing stay where they are; region policy, admin-only, verified targets only, no silent fallback,
// purge deletes from the routed storage, and a target in use can't be deleted.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import { ensureS3CompatIndexes, ensureOwnerS3Passphrase } from "../src/lib/s3-compat/credentials.js";
import { putS3Object, getS3ObjectBody, deleteS3Object, listS3Buckets } from "../src/lib/s3-compat/store.js";
import { setChunkedObjectBackendForTests, setRoutedBackendForTests } from "../src/lib/chunkedStorage.js";
import { setBucketRoute, listRouteTargets } from "../src/lib/s3-compat/routing.js";
import { purgeOrgObjects } from "../src/lib/s3-compat/purge.js";

const mem = () => { const m = new Map(); return { m, put: async (k, b) => { m.set(k, Buffer.from(b)); return `cid-${m.size}`; }, get: async (k) => { if (!m.has(k)) throw new Error(`missing ${k}`); return new Uint8Array(m.get(k)); }, deletePrefix: async (p) => { let n = 0; for (const k of [...m.keys()]) if (k.startsWith(p)) { m.delete(k); n++; } return { deleted: n }; } }; };
const inaya = mem(), own = mem(); let ownDown = false;
let c; const orgId = new ObjectId(); const ORG = String(orgId);
const owner = { email: "owner@test.invalid", role: "owner" }, member = { email: "m@test.invalid", role: "member" };
let targetId, unverifiedId;

before(async () => {
  await ensureOrgIndexes(); c = await getOrgCollections(); await ensureS3CompatIndexes(c.db);
  setChunkedObjectBackendForTests(inaya);
  setRoutedBackendForTests((storage) => { assert.equal(storage.targetId, targetId); return { ...own, put: async (k, b, t) => { if (ownDown) throw new Error("connection refused"); return own.put(k, b, t); } }; });
  await c.orgs.insertOne({ _id: orgId, name: "routing-test", createdAt: new Date().toISOString() });
  await ensureOwnerS3Passphrase({ type: "org", orgId: ORG });
  targetId = String((await c.nasCloudTargets.insertOne({ orgId, kind: "s3-compatible", label: "Our MinIO", endpoint: "https://minio.example.com", region: "eu-west-2", bucket: "vault", prefix: "", accessKeyId: "AK", secretCredential: "x", verified: true, deletedAt: null, createdAt: new Date().toISOString() })).insertedId);
  unverifiedId = String((await c.nasCloudTargets.insertOne({ orgId, kind: "s3-compatible", label: "Untested", endpoint: "https://s3.example.com", region: "us-east-1", bucket: "b", accessKeyId: "AK", secretCredential: "x", verified: false, deletedAt: null })).insertedId);
});
after(async () => {
  setChunkedObjectBackendForTests(null); setRoutedBackendForTests(null);
  await purgeOrgObjects(ORG).catch(() => {});
  for (const k of ["orgs", "departments", "projects", "orgDocuments", "orgActivity", "nasCloudTargets", "storagePolicies"]) await c[k].deleteMany(k === "orgs" ? { _id: orgId } : { orgId });
  await c.db.collection("s3_owner_keys").deleteMany({ ownerId: ORG });
});

test("routing: rules, writes and reads go to the company's storage, old objects stay put", async () => {
  const before = await putS3Object({ orgId: ORG, bucket: "records", key: "old.txt", bodyBuffer: Buffer.from("written before routing"), contentType: "text/plain", actorEmail: owner.email });
  assert.ok(before);
  assert.equal((await setBucketRoute({ orgId: ORG, bucket: "records", targetId, membership: member, actorEmail: member.email })).status, 403);
  assert.equal((await setBucketRoute({ orgId: ORG, bucket: "records", targetId: unverifiedId, membership: owner, actorEmail: owner.email })).status, 409);
  await c.storagePolicies.insertOne({ orgId, key: "default", version: 1, allowedRegions: ["me-central-1"], createdAt: new Date().toISOString() });
  assert.match((await setBucketRoute({ orgId: ORG, bucket: "records", targetId, membership: owner, actorEmail: owner.email })).error, /allows only me-central-1/);
  await c.storagePolicies.insertOne({ orgId, key: "default", version: 2, allowedRegions: ["eu-west-2"], createdAt: new Date().toISOString() });
  const r = await setBucketRoute({ orgId: ORG, bucket: "records", targetId, membership: owner, actorEmail: owner.email });
  assert.equal(r.route.region, "eu-west-2", r.error);
  assert.equal((await listS3Buckets(ORG)).find((b) => b.name === "records").storageRoute.label, "Our MinIO");
  assert.equal((await listRouteTargets(ORG)).length, 2);

  const inayaBefore = inaya.m.size;
  await putS3Object({ orgId: ORG, bucket: "records", key: "new.txt", bodyBuffer: Buffer.from("secret routed contents"), contentType: "text/plain", actorEmail: owner.email });
  assert.ok(own.m.size > 0, "pieces are in the company's storage"); assert.equal(inaya.m.size, inayaBefore, "nothing new in Inaya's store");
  assert.ok(![...own.m.values()].some((b) => b.includes(Buffer.from("secret routed"))), "only ciphertext leaves Inaya");
  const doc = await c.orgDocuments.findOne({ orgId, filename: "new.txt" });
  assert.equal(doc.storage.targetId, targetId); assert.equal(doc.storage.provider, "own");
  assert.equal((await getS3ObjectBody({ orgId: ORG, bucket: "records", key: "new.txt" })).buffer.toString(), "secret routed contents");
  assert.equal((await getS3ObjectBody({ orgId: ORG, bucket: "records", key: "old.txt" })).buffer.toString(), "written before routing", "older objects read from where they were written");

  // another bucket is unaffected
  await putS3Object({ orgId: ORG, bucket: "other", key: "a.txt", bodyBuffer: Buffer.from("x"), contentType: "text/plain", actorEmail: owner.email });
  assert.equal((await c.orgDocuments.findOne({ orgId, filename: "a.txt" })).storage.targetId, undefined);

  // the routed storage is down: the write fails, it never lands somewhere else
  ownDown = true; const n = inaya.m.size;
  await assert.rejects(putS3Object({ orgId: ORG, bucket: "records", key: "down.txt", bodyBuffer: Buffer.from("y"), contentType: "text/plain", actorEmail: owner.email }), /refused the write/);
  assert.equal(inaya.m.size, n); ownDown = false;

  // a target in use can't be deleted
  const { deleteCloudTarget } = await import("../src/lib/nas/cloudTargets.js");
  const del = await deleteCloudTarget({ orgId: ORG, targetId, membership: owner });
  assert.ok(del.error && /keeps its data/.test(del.error) || del.status === 403, JSON.stringify(del));

  // deleting the object frees the bytes in the company's storage
  await deleteS3Object({ orgId: ORG, bucket: "records", key: "new.txt", actorEmail: owner.email });
  await purgeOrgObjects(ORG);
  assert.equal([...own.m.keys()].filter((k) => k.startsWith(doc.storage.prefix)).length, 0);

  // route back to Inaya
  assert.equal((await setBucketRoute({ orgId: ORG, bucket: "records", targetId: null, membership: owner, actorEmail: owner.email })).route, null);
});
