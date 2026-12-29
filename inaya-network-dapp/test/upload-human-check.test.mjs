// test/upload-human-check.test.mjs -- a wallet needs a human check under 24 hours old before it can send a file to
// /api/upload (founder decision, 30 Dec 2026). Storage is stubbed: nothing leaves this machine.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { ethers } from "ethers";
import { NextRequest } from "next/server.js";
import { connectToDatabase } from "../src/lib/mongodb.js";
import * as A from "../src/lib/walletAbuse.js";
import { rewardStatuses } from "../src/lib/rewardRules.js";
import { buildWalletPassMessage, encodeWalletPass, WALLET_PASS_HEADER } from "../src/lib/walletReadAuth.js";

process.env.TURNSTILE_SECRET_KEY = "test-secret"; process.env.PINATA_JWT ||= "test-jwt";
const { POST } = await import("../src/app/api/upload/route.js");
const made = []; let sent = 0; const realFetch = globalThis.fetch;
globalThis.fetch = async () => { sent += 1; return new Response(JSON.stringify({ IpfsHash: "bafytest" }), { status: 200, headers: { "content-type": "application/json" } }); };
after(async () => {
  globalThis.fetch = realFetch; const { db } = await connectToDatabase();
  await db.collection("calendar_records").deleteMany({ kind: { $in: [A.SEEN_KIND, A.KIND] }, wallet: { $in: made } });
  await db.collection("user_subscriptions").deleteMany({ walletAddress: { $in: made } });
});
const person = () => { const w = ethers.Wallet.createRandom(); made.push(w.address.toLowerCase()); return w; };
async function upload(w, ip = "10.9.8.7") {
  const issuedAt = Date.now(); const signature = await w.signMessage(buildWalletPassMessage(w.address, issuedAt));
  const res = await POST(new Request("http://x/api/upload", { method: "POST", headers: { [WALLET_PASS_HEADER]: encodeWalletPass({ address: w.address, issuedAt, signature }), "x-forwarded-for": ip }, body: JSON.stringify({ walletAddress: w.address, encryptedShard: "abc", filename: "a.txt", elementTag: "Alpha" }) }));
  return { status: res.status, ...(await res.json()) };
}

test("an old wallet that comes back without a check is refused, and nothing is stored or counted", async () => {
  const w = person(); const { db } = await connectToDatabase(); const key = w.address.toLowerCase();
  await db.collection("user_subscriptions").insertOne({ walletAddress: key, apiRequestsCount: 60, bytesUsed: 100, lastReset: new Date(Date.now() - 8 * 864e5) });
  const before = sent; const r = await upload(w);
  assert.deepEqual([r.status, r.code, r.error], [403, "HUMAN_CHECK", A.HUMAN_PASS_MESSAGE]);
  assert.equal(sent, before);
  assert.equal((await db.collection("user_subscriptions").findOne({ walletAddress: key })).apiRequestsCount, 60);
  assert.equal(await db.collection("calendar_records").countDocuments({ kind: A.SEEN_KIND, wallet: key }), 0);
});

test("after the check the same wallet uploads, until the check is 24 hours old", async () => {
  const w = person(); await A.grantHumanPass(w.address);
  const status = async (now) => (await rewardStatuses([w.address], { now })).get(w.address.toLowerCase()).passActive;
  assert.equal(await status(Date.now()), true);
  const ok = await upload(w);
  assert.equal(ok.status, 200, ok.error); assert.ok(ok.IpfsHash);
  const { db } = await connectToDatabase();
  await db.collection("calendar_records").updateOne({ kind: A.SEEN_KIND, wallet: w.address.toLowerCase() }, { $set: { humanUntil: new Date(Date.now() - 1000) } });
  assert.equal(await status(Date.now()), false);
  assert.equal((await upload(w)).code, "HUMAN_CHECK");
});

test("an unverified new wallet is asked for the check and does not use up a place for new wallets", async () => {
  const w = person(); assert.equal((await upload(w)).code, "HUMAN_CHECK");
  const { db } = await connectToDatabase();
  assert.equal(await db.collection("calendar_records").countDocuments({ kind: A.SEEN_KIND, wallet: w.address.toLowerCase() }), 0);
});

test("a blocked wallet stays blocked even with a fresh check", async () => {
  const w = person(); await A.grantHumanPass(w.address); await A.blockTarget({ wallet: w.address, reason: "test", by: "test" });
  const r = await upload(w);
  assert.deepEqual([r.status, r.error], [403, A.BLOCKED_MESSAGE]);
});

test("a caller without a wallet or a company session is still refused before any check", async () => {
  const res = await POST(new NextRequest("http://x/api/upload", { method: "POST", body: JSON.stringify({ encryptedShard: "abc" }) }));
  assert.equal(res.status, 401);
});
