// test/nas-azure-target.test.mjs -- Azure Blob as a NAS backup target (cloudTargets.js kind "azure-blob"), against the
// Azurite emulator (Microsoft's local Azure Storage). Skips when Azurite isn't listening on 127.0.0.1:10000:
//   npx azurite-blob --blobHost 127.0.0.1 --blobPort 10000 --location /tmp/azurite --skipApiVersionCheck --loose
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { ObjectId } from "mongodb";
import { getOrgCollections } from "../src/lib/orgs.js";
import * as CT from "../src/lib/nas/cloudTargets.js";

const ACCOUNT = "devstoreaccount1", KEY = "Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==";
const ENDPOINT = `http://127.0.0.1:10000/${ACCOUNT}`;
const up = await new Promise((r) => { const s = net.connect(10000, "127.0.0.1", () => { s.end(); r(true); }); s.on("error", () => r(false)); });
const orgId = new ObjectId(); const ORG = String(orgId); const mgr = { email: "nas@test.invalid", role: "owner" };
let c;
before(async () => { c = await getOrgCollections(); CT.setEndpointCheckForTests((e) => { if (!e.startsWith("http://127.0.0.1:10000/")) throw new Error("test endpoint only"); }); });
after(async () => { CT.setEndpointCheckForTests(null); await c.nasCloudTargets.deleteMany({ orgId }); });

test("azure-blob target: validation, connection test, backup put/get through the adapter", { skip: !up && "Azurite not running" }, async () => {
  const { BlobServiceClient, StorageSharedKeyCredential } = await import("@azure/storage-blob");
  await new BlobServiceClient(ENDPOINT, new StorageSharedKeyCredential(ACCOUNT, KEY)).getContainerClient("nas-backups").createIfNotExists();
  assert.match((await CT.createCloudTarget({ orgId: ORG, kind: "azure-blob", label: "x", bucket: "Bad_Name", accessKeyId: ACCOUNT, secretAccessKey: KEY, membership: mgr, actorEmail: mgr.email })).error, /container name/);
  const made = await CT.createCloudTarget({ orgId: ORG, kind: "azure-blob", label: "Azure West Europe", endpoint: ENDPOINT, bucket: "nas-backups", prefix: "office", accessKeyId: ACCOUNT, secretAccessKey: KEY, membership: mgr, actorEmail: mgr.email });
  assert.ok(made.target, made.error);
  assert.ok(!JSON.stringify(made).includes(KEY), "the account key is never returned");
  const id = String(made.target._id);
  const t = await CT.testCloudTarget({ orgId: ORG, targetId: id, membership: mgr, actorEmail: mgr.email });
  assert.equal(t.verified, true, t.error);

  const adapter = await CT.getTargetAdapter({ orgId: ORG, targetId: id, actorEmail: mgr.email });
  const data = Buffer.from("quarterly accounts ".repeat(5000));
  const put = await adapter.put({ key: "share1/2026-12/accounts.xlsx", buffer: data, contentType: "application/vnd.ms-excel" });
  assert.equal(put.objectKey, "office/share1/2026-12/accounts.xlsx"); assert.equal(put.provider, "azure-blob");
  assert.ok((await adapter.get({ key: "share1/2026-12/accounts.xlsx" })).equals(data));
  assert.equal(await adapter.get({ key: "share1/missing" }), null);

  // a wrong account key fails the connection test instead of looking connected
  const bad = await CT.createCloudTarget({ orgId: ORG, kind: "azure-blob", label: "wrong key", endpoint: ENDPOINT, bucket: "nas-backups", accessKeyId: ACCOUNT, secretAccessKey: Buffer.from("wrong").toString("base64"), membership: mgr, actorEmail: mgr.email });
  const tb = await CT.testCloudTarget({ orgId: ORG, targetId: String(bad.target._id), membership: mgr, actorEmail: mgr.email });
  assert.equal(tb.verified, false); assert.ok(tb.error);
  await assert.rejects(CT.getTargetAdapter({ orgId: ORG, targetId: String(bad.target._id), actorEmail: mgr.email }), /connection test/);
});
