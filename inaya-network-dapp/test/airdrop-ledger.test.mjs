// The permanent airdrop record: counts every upload once, survives a run that dies half way, and never shows a low number.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { ethers } from "ethers";
import { MongoClient } from "mongodb";
import { applyRange, catchUpLedger, FIRST_BLOCK, isWallet, readUploads, uploadReward, walletUploads, walletUploadHashes } from "../src/lib/airdropLedger.js";
import { rewardRows, toCsv } from "../src/lib/rewardsExport.js";
import { HACKATHON_TIMELINE } from "../src/lib/hackathon.js";

const uri = process.env.TEST_MONGODB_URI;
const A = "0x" + "a".repeat(40), B = "0x" + "b".repeat(40);
let client, db;
before(async () => { client = await new MongoClient(uri).connect(); db = client.db(RUN_DB); });
const RUN_DB = `airdrop_ledger_test_${process.pid}`;
after(async () => {
  await db.collection("calendar_records").deleteMany({ kind: { $in: ["airdrop_wallet", "airdrop_ledger"] } });
  await db.collection("referral_rewards").deleteMany({ user: "=cmd@example.com" });
  await db.collection("watcher_pioneers").deleteMany({ walletAddress: B });
  await db.collection("hackathon_winners").deleteMany({ walletAddress: A });
  await client.close();
});

// A pretend chain: uploads at given blocks.
const chain = (uploads, head, { failAt = null } = {}) => async (method, [f] = []) => {
  if (method === "eth_blockNumber") return "0x" + head.toString(16);
  const from = parseInt(f.fromBlock, 16), to = parseInt(f.toBlock, 16);
  assert.ok(to - from < 10_000, "never asks for more than 10,000 blocks");
  if (failAt && failAt >= from && failAt <= to) throw new Error("server down");
  const only = f.topics[1] ? "0x" + f.topics[1].slice(26).toLowerCase() : null;
  return uploads.map((u, i) => ({ ...u, i })).filter((u) => u.block >= from && u.block <= to && (!only || u.wallet === only))
    .map((u) => ({ transactionHash: "0x" + u.i, logIndex: "0x0", blockNumber: "0x" + u.block.toString(16), topics: ["t", ethers.zeroPadValue(u.wallet, 32)] }));
};
const wallet = (w) => db.collection("calendar_records").findOne({ _id: `airdrop:${w}` });

test("the reward is 0.01 per upload and stops at 0.30", () => {
  assert.equal(uploadReward(0), 0); assert.equal(uploadReward(3), 0.03); assert.equal(uploadReward(29), 0.29); assert.equal(uploadReward(30), 0.3); assert.equal(uploadReward(5000), 0.3);
  assert.equal(isWallet("0x12"), false); assert.equal(isWallet(A), true); assert.equal(isWallet({ $ne: 1 }), false);
});

test("a failed run changes nothing it cannot repeat, and the next run counts every upload exactly once", async () => {
  const ups = [...Array.from({ length: 35 }, (_, i) => ({ wallet: A, block: FIRST_BLOCK + 500_000 + i })), { wallet: B, block: FIRST_BLOCK + 5 }, { wallet: B, block: FIRST_BLOCK + 900_000 }];
  const head = FIRST_BLOCK + 1_000_000;
  await assert.rejects(catchUpLedger({ db, call: chain(ups, head, { failAt: FIRST_BLOCK + 500_010 }) }), /server down/);
  assert.equal((await wallet(B)).uploads, 1); assert.equal(await wallet(A), null);
  const half = await walletUploads(A, { db, call: chain(ups, head) });
  assert.equal(half.complete, false, "a half-filled record is never shown as a count");
  const r = await catchUpLedger({ db, call: chain(ups, head) });
  assert.equal(r.behind, 0); assert.equal((await wallet(A)).uploads, 35); assert.equal((await wallet(B)).uploads, 2);
  await catchUpLedger({ db, call: chain(ups, head) });
  assert.equal((await wallet(A)).uploads, 35, "running again adds nothing");
  // The same range applied twice (died after saving, before moving on).
  const l = await db.collection("calendar_records").findOne({ _id: "airdrop:ledger" });
  const more = [...ups, { wallet: B, block: head + 100 }], evs = await readUploads(l.next, head + 5000, { call: chain(more, head) });
  await applyRange(db.collection("calendar_records"), evs, l.next, head + 5000); await applyRange(db.collection("calendar_records"), evs, l.next, head + 5000);
  assert.equal((await wallet(B)).uploads, 3);
});

test("a wallet sees its newest upload at once, and an unknown wallet sees zero", async () => {
  const l = await db.collection("calendar_records").findOne({ _id: "airdrop:ledger" });
  const now = [{ wallet: A, block: l.next + 50 }];
  assert.deepEqual(await walletUploads(A.toUpperCase().replace("0X", "0x"), { db, call: chain(now, l.next + 60) }), { complete: true, uploads: 36, reward: 0.3 });
  assert.deepEqual(await walletUploads("0x" + "c".repeat(40), { db, call: chain(now, l.next + 60) }), { complete: true, uploads: 0, reward: 0 });
});

test("two runs at the same time: the second steps aside", async () => {
  await db.collection("calendar_records").updateOne({ _id: "airdrop:ledger" }, { $set: { lockedUntil: new Date(Date.now() + 60_000) } });
  assert.deepEqual(await catchUpLedger({ db, call: chain([], 1) }), { busy: true });
});

test("the export holds every kind of reward, no identity data, and no live formulas", async () => {
  await db.collection("referral_rewards").insertOne({ user: "=cmd@example.com", role: "referrer", amount: 5, recordedAt: new Date(), distributedAt: null, claimWalletAddress: null });
  await db.collection("watcher_pioneers").insertOne({ walletAddress: B, totalPoints: 11000, enrolledAt: new Date() });
  await db.collection("hackathon_winners").insertOne({ place: "1st", walletAddress: A, projectName: "X, Y", claimed: false });
  const csv = toCsv(await rewardRows(db));
  assert.match(csv, /Genesis Airdrop uploads,0xa{40},0\.3,.*,Checks 0 of 3\r?\n/); assert.match(csv, /Watcher Pioneer,0xb{40},11,11000 points/);
  assert.match(csv, /Hackathon,0xa{40},40000,"1st, X, Y"/); assert.match(csv, /Referral,'=cmd@example\.com,5,referrer/);
});

test("the hackathon runs from 28 December to 31 March", () => {
  assert.equal(HACKATHON_TIMELINE.start, "December 28, 2026"); assert.equal(HACKATHON_TIMELINE.deadline, "March 31, 2027");
});

// Fix B (29 Dec 2026): the file list also shows uploads whose details were never saved.
test("walletUploadHashes: every fileHash this wallet registered, from its own blocks and the uncounted ones, once each", async () => {
  const C = "0x" + "c".repeat(40), D = "0x" + "d".repeat(40);
  const h = (n) => "0x" + n.toString(16).padStart(64, "0");
  const records = db.collection("calendar_records");
  const ledger = await records.findOne({ _id: "airdrop:ledger" });
  const next = ledger.next;
  await records.updateOne({ _id: `airdrop:${C}` }, { $set: { kind: "airdrop_wallet", wallet: C, uploads: 2, firstBlock: next - 30_000, lastBlock: next - 29_000, lastTo: next - 1 } }, { upsert: true });
  const ups = [
    { wallet: C, block: next - 30_000, hash: h(1) }, { wallet: C, block: next - 29_000, hash: h(2) },
    { wallet: D, block: next - 29_500, hash: h(9) }, { wallet: C, block: next + 10, hash: h(3) }, { wallet: C, block: next + 11, hash: h(3) },
  ];
  let asked = 0;
  const call = async (method, [f] = []) => {
    if (method === "eth_blockNumber") return "0x" + (next + 50).toString(16);
    asked += 1;
    const from = parseInt(f.fromBlock, 16), to = parseInt(f.toBlock, 16);
    assert.ok(to - from < 10_000);
    const only = "0x" + f.topics[1].slice(26).toLowerCase();
    return ups.map((u, i) => ({ ...u, i })).filter((u) => u.block >= from && u.block <= to && u.wallet === only)
      .map((u) => ({ transactionHash: "0x" + u.i, logIndex: "0x0", blockNumber: "0x" + u.block.toString(16), topics: ["t", ethers.zeroPadValue(u.wallet, 32), u.hash] }));
  };
  const r = await walletUploadHashes(C.toUpperCase().replace("0X", "0x"), { db, call });
  assert.equal(r.complete, true);
  assert.deepEqual(r.uploads.map((u) => u.fileHash), [h(1), h(2), h(3)], "own uploads only, a repeated hash once");
  assert.ok(asked < 10, "reads only this wallet's blocks, not the whole chain");
  const none = await walletUploadHashes("0x" + "e".repeat(40), { db, call });
  assert.deepEqual(none, { complete: true, uploads: [] });
  await records.deleteOne({ _id: `airdrop:${C}` });
});
