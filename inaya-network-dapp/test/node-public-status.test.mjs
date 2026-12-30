// Bug report 6b3384af: a wallet that was never registered on-chain was listed at 100% uptime, and a silent node kept its last score for ever.
import test, { after, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { ethers } from "ethers";
import { GET as nodesList } from "../src/app/api/nodes/list/route.js";
import { GET as network } from "../src/app/api/nodes/operator/network/route.js";
import { GET as adminNodes } from "../src/app/api/admin/nodes/route.js";
import { GET as adminDashboard } from "../src/app/api/admin/dashboard/route.js";
import { withChainStatus } from "../src/lib/nodePublicStatus.js";
import { liveUptimeScoreBps } from "../src/lib/nodeReputation.js";
import { takeSnapshotForNode } from "../src/lib/nodeUptimeHistory.js";
import { GET as daemonRelease } from "../src/app/api/nodes/daemon-release/route.js";
import clientPromise from "../src/lib/mongodb.js";

const col = async () => (await clientPromise).db("inaya_network").collection("nodes");
const made = [];
const wallet = () => { const w = ethers.Wallet.createRandom().address.toLowerCase(); made.push(w); return w; };
const beats = (last) => Array.from({ length: 20 }, (_, i) => new Date(last - (19 - i) * 300000).toISOString());
const doc = (w, last) => ({ nodeId: w, operatorWallet: w, tier: "Entry", totalCapacityGB: 10, usedCapacityGB: 0, registeredAt: new Date(), uptimeScoreBps: 10000, lastHeartbeatAt: new Date(last), heartbeatLog: beats(last) });
// Answers nodes(address) for the wallets in `registered`; everything else is not registered.
const chain = (registered) => mock.method(ethers.JsonRpcProvider.prototype, "call", async (tx) => {
  const w = `0x${tx.data.slice(-40)}`.toLowerCase();
  return ethers.AbiCoder.defaultAbiCoder().encode(["address", "uint256", "uint256", "uint8", "bool", "uint256"], [w, 10, 0, 0, registered.includes(w), 0n]);
});
afterEach(() => mock.restoreAll());
after(async () => {
  const db = (await clientPromise).db("inaya_network");
  await db.collection("nodes").deleteMany({ nodeId: { $in: made } });
  await db.collection("node_uptime_snapshots").deleteMany({ walletAddress: { $in: made } });
  await db.collection("node_events").deleteMany({ walletAddress: { $in: made } });
  await (await clientPromise).close();
});

test("list and network totals: unregistered wallets are left out, silent nodes no longer read 100%", async () => {
  const [live, silent, fake] = [wallet(), wallet(), wallet()]; const now = Date.now();
  chain([live, silent]);
  const before = (await (await network()).json()).totalRegisteredNodes;
  await (await col()).insertMany([doc(live, now), doc(silent, now - 16 * 86400000), doc(fake, now)]);
  const { nodes } = await (await nodesList()).json(); const get = (w) => nodes.find((n) => n.nodeId === w);
  assert.equal(get(live).uptimeScoreBps, 10000); assert.equal(get(silent).uptimeScoreBps, 0); assert.equal(get(fake), undefined);
  for (const k of ["_id", "heartbeatLog", "chainCheck"]) assert.equal(k in get(live), false, `${k} must not be public`);
  assert.equal((await (await network()).json()).totalRegisteredNodes, before + 2);
});

test("chain unreadable: the node stays listed and nothing is stored; an answer is kept and tied to its wallet", async () => {
  const c = await col(); const w = wallet(); await c.insertOne(doc(w, Date.now()));
  const read = async () => (await withChainStatus(c, [await c.findOne({ nodeId: w })]))[0].registeredOnChain;
  mock.method(console, "error", () => {}); mock.method(ethers.JsonRpcProvider.prototype, "call", async () => { throw new Error("rpc down"); });
  assert.equal(await read(), null); assert.equal((await c.findOne({ nodeId: w })).chainCheck, undefined);
  const w2 = wallet(); await c.insertOne(doc(w2, Date.now()));
  mock.restoreAll(); const m = chain([w2]); const rows = async () => [await c.findOne({ nodeId: w2 })];
  assert.equal((await withChainStatus(c, await rows()))[0].registeredOnChain, true); const calls = m.mock.callCount();
  assert.equal((await withChainStatus(c, await rows()))[0].registeredOnChain, true); assert.equal(m.mock.callCount(), calls, "second read comes from the stored answer");
  const other = wallet(); await c.updateOne({ nodeId: w2 }, { $set: { operatorWallet: other } });
  assert.equal((await withChainStatus(c, await rows()))[0].registeredOnChain, false);
});

test("live score: never beaten and long silent are 0; the hourly snapshot uses it too", async () => {
  const now = Date.now(); const w = wallet();
  assert.equal(liveUptimeScoreBps({}, now), 0); assert.equal(liveUptimeScoreBps(doc(w, now), now), 10000);
  assert.equal(liveUptimeScoreBps(doc(w, now - 3600000), now), 5000);
  await takeSnapshotForNode(doc(w, now - 2 * 86400000), new Date(now));
  assert.equal((await (await clientPromise).db("inaya_network").collection("node_uptime_snapshots").findOne({ walletAddress: w })).uptimeScoreBps, 0);
});

test("Admin keeps every node and says which ones are not registered; an answer from another contract is not reused", async () => {
  process.env.ADMIN_DASHBOARD_PASSPHRASE ||= "test-only";
  const { ADMIN_SESSION_COOKIE, computeAdminSessionCookieValue } = await import("../src/lib/admin-auth.js");
  const cookie = computeAdminSessionCookieValue();
  const req = { cookies: { get: (n) => (n === ADMIN_SESSION_COOKIE ? { value: cookie } : undefined) }, headers: new Headers() };
  const [real, fake] = [wallet(), wallet()]; const now = Date.now(); const c = await col();
  await c.insertMany([{ ...doc(real, now), chainCheck: { wallet: real, registry: "0xold", registered: false, at: new Date(now) } }, doc(fake, now)]);
  chain([real]);
  mock.method(globalThis, "fetch", async () => new Response("[]")); // the download count on GitHub
  const flag = (nodes, w) => nodes.find((n) => n.nodeId === w)?.registeredOnChain;
  const { nodes } = await (await adminNodes(req)).json();
  assert.equal(flag(nodes, real), true); assert.equal(flag(nodes, fake), false);
  const { nodeOperators } = await (await adminDashboard(req)).json();
  assert.equal(flag(nodeOperators.nodes, real), true); assert.equal(flag(nodeOperators.nodes, fake), false);
  assert.equal(nodeOperators.total, nodeOperators.nodes.filter((n) => n.registeredOnChain !== false).length); assert.ok(nodeOperators.total < nodeOperators.nodes.length);
});

test("network page: same software version as the automatic updates; a 12-minute-old heartbeat still counts as active", async () => {
  const w = wallet(); chain([w]);
  const before = await (await network()).json();
  assert.equal(before.expectedDaemonVersion, (await (await daemonRelease()).json()).version);
  await (await col()).insertOne(doc(w, Date.now() - 12 * 60000));
  assert.equal((await (await network()).json()).activeNodes, before.activeNodes + 1);
});
