// The live cluster is at its collection cap: any write to a collection that
// doesn't exist fails. The heartbeat and shard queue must only touch
// collections that already exist (nodes, _meta).
import { test, mock } from "node:test";
import assert from "node:assert/strict";

const EXISTING = new Set(["inaya_network.nodes", "inaya_network_corporate._meta"]);
const store = { nodes: [], _meta: [] };
const capErr = () => Object.assign(new Error("cannot create a new collection -- already using 500 collections of 500"), { code: 8000 });
const match = (doc, q) => Object.entries(q).every(([k, v]) => (v && typeof v === "object" && "$lte" in v ? doc[k] <= v.$lte : doc[k] === v));
function coll(dbName, name) {
  const guard = () => { if (!EXISTING.has(`${dbName}.${name}`)) throw capErr(); return store[name]; };
  return {
    async findOne(q) { return (store[name] || []).find((d) => match(d, q)) || null; },
    async insertOne(d) { guard().push({ ...d }); },
    async updateOne(q, u, o = {}) {
      const rows = guard(); let d = rows.find((r) => match(r, q));
      if (!d && o.upsert) { d = { ...q }; rows.push(d); }
      if (d) Object.assign(d, u.$set);
    },
    async findOneAndUpdate(q, u) {
      const rows = guard(); const d = rows.find((r) => match(r, q));
      if (d) Object.assign(d, u.$set);
      return d || null;
    },
  };
}
const client = { db: (dbName) => ({ collection: (name) => coll(dbName, name) }) };
mock.module("../src/lib/mongodb.js", { defaultExport: Promise.resolve(client) });
mock.module("../src/lib/nodeAuth.js", { namedExports: { verifyNodeAuth: () => true } });
mock.module("../src/lib/metadata-auth.js", { namedExports: { verifyMetadataAuth: () => true } });
mock.module("../src/lib/rateLimit.js", { namedExports: { checkRateLimit: async () => {} } });

const { POST: heartbeat } = await import("../src/app/api/nodes/heartbeat/route.js");
const { POST: queueShard } = await import("../src/app/api/nodes/queue-shard/route.js");
const req = (body) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });
const beat = (extra = {}) => heartbeat(req({ nodeId: "0xabc", operatorWallet: "0xABC", totalCapacityGB: 100, usedCapacityGB: 0, ...extra }));

test("heartbeat succeeds with no shard_queue collection, and assigns queued shards from _meta", async () => {
  let r = await beat();
  let j = await r.json();
  assert.equal(r.status, 200, j.error);
  assert.equal(j.pendingAssignment, null);

  r = await queueShard(req({ shardId: "s1", sizeGB: 5, address: "0x1" }));
  assert.equal(r.status, 200, (await r.clone().json()).error);
  assert.equal(store._meta[0].kind, "shard_queue");

  j = await (await beat()).json();
  assert.deepEqual(j.pendingAssignment, { shardId: "s1", sizeGB: 5 });
});

test("an error older than the last accepted heartbeat is cleared", async () => {
  const old = new Date(Date.now() - 3600e3).toISOString();
  await beat({ lastErrorAt: old, lastErrorMessage: "Heartbeat rejected: x" });
  assert.equal(store.nodes[0].lastErrorMessage, null);
  const fresh = new Date(Date.now() + 1000).toISOString();
  await beat({ lastErrorAt: fresh, lastErrorMessage: "new problem" });
  assert.equal(store.nodes[0].lastErrorMessage, "new problem");
});
