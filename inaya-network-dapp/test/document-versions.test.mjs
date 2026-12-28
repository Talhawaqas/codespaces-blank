// test/document-versions.test.mjs -- document version history (src/lib/documentVersions.js): only the current version
// is listed, every version is in the history, and an older one can be made current again without deleting anything.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import { currentOnly, listVersions, restoreVersion } from "../src/lib/documentVersions.js";
import mongoClientPromise from "../src/lib/mongodb.js";

let c; const orgId = new ObjectId();
before(async () => { await ensureOrgIndexes(); c = await getOrgCollections(); });
after(async () => { await c.orgDocuments.deleteMany({ orgId }); await (await mongoClientPromise).close(); });

test("current version only in the list; history complete; restore and undo", async () => {
  const g = new ObjectId(); const other = new ObjectId();
  const base = { orgId, deletedAt: null, sizeBytes: 10, uploadedByEmail: "a@x" };
  await c.orgDocuments.insertMany([
    { _id: g, ...base, filename: "contract.pdf", version: 1, fileHash: `h1-${g}`, createdAt: "2026-12-01T00:00:00.000Z" },
    { ...base, filename: "contract.pdf", version: 2, documentGroupId: g, fileHash: `h2-${g}`, createdAt: "2026-12-02T00:00:00.000Z" },
    { ...base, filename: "contract-final.pdf", version: 3, documentGroupId: g, fileHash: `h3-${g}`, createdAt: "2026-12-03T00:00:00.000Z" },
    { _id: other, ...base, filename: "other.pdf", version: 1, fileHash: `h-${other}`, createdAt: "2026-12-02T12:00:00.000Z" },
  ]);
  const all = await c.orgDocuments.find({ orgId }).sort({ createdAt: -1 }).toArray();
  const shown = currentOnly(all);
  assert.deepEqual(shown.map((x) => [x.doc.filename, x.versionCount]), [["contract-final.pdf", 3], ["other.pdf", 1]]);

  const v1 = await c.orgDocuments.findOne({ _id: g });
  const h = await listVersions({ orgId: String(orgId), doc: v1 });
  assert.deepEqual(h.versions.map((v) => [v.version, v.current]), [[3, true], [2, false], [1, false]]);

  assert.equal((await restoreVersion({ orgId: String(orgId), doc: (await c.orgDocuments.findOne({ documentGroupId: g, version: 3 })) })).status, 409, "already current");
  const r = await restoreVersion({ orgId: String(orgId), doc: v1, actorEmail: "boss@x", now: new Date("2026-12-04T00:00:00Z") });
  assert.equal(r.version, 1);
  const after1 = await listVersions({ orgId: String(orgId), doc: v1 });
  assert.deepEqual(after1.versions.map((v) => [v.version, v.current]), [[3, false], [2, false], [1, true]]);
  assert.equal(after1.versions.length, 3, "nothing deleted");
  assert.equal(currentOnly(await c.orgDocuments.find({ orgId }).toArray()).find((x) => x.versionCount === 3).doc.version, 1);

  // undo: make version 3 current again, even with a clock that is behind
  const v3 = await c.orgDocuments.findOne({ documentGroupId: g, version: 3 });
  await restoreVersion({ orgId: String(orgId), doc: v3, actorEmail: "boss@x", now: new Date("2026-01-01T00:00:00Z") });
  assert.equal((await listVersions({ orgId: String(orgId), doc: v1 })).versions.find((v) => v.current).version, 3);
});
