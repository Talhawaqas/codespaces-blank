// src/lib/airdropLedger.js
//
// The permanent record of Genesis Airdrop upload rewards. The dApp used to count a wallet's uploads from the last
// 2,000 blocks plus the browser's own list, so a real count could drop to zero on screen. This reads EVERY
// AssetRegistered event of InayaCustody once, in order, and keeps one total per wallet, so the allocation at mainnet can
// be made from our own record even if the testnet is reset or old blocks stop being served.
//
// Stored in calendar_records (no new collection) under two kinds:
//   airdrop_ledger : one document: `next` (first block not yet counted) and `pending` (the range being applied)
//   airdrop_wallet : one per wallet: uploads, firstBlock, lastBlock, lastTo
// A range is written to `pending` before it is applied and each wallet remembers the last range it was given, so a run
// that dies half way and starts again never counts an upload twice and never skips one.

import { ethers } from "ethers";
import { connectToDatabase } from "./mongodb.js";

export const CUSTODY_ADDRESS = "0x7F5E6cF1353beEE4fc19FD46Dd6EaD0B3895a888";
export const FIRST_BLOCK = 119_500_000; // the first upload is in block 119,510,466
export const REWARD_PER_UPLOAD_CENTS = 1; // 0.01 INAYA
export const REWARD_CAP_CENTS = 30; // 0.30 INAYA
const TOPIC = ethers.id("AssetRegistered(address,bytes32,string,string,uint256)");
const SPAN = 10_000; // the most blocks the public server answers for in one question
const RANGE = 400_000; // blocks counted and saved per step
const SAFE_DEPTH = 20; // leave the newest blocks until they are settled
const LOCK_MS = 3 * 60_000;
const LEDGER_ID = "airdrop:ledger";

const hex = (n) => "0x" + n.toString(16);
const rpcUrl = () => process.env.BSC_TESTNET_LOGS_RPC || "https://bsc-testnet-rpc.publicnode.com";

/** Reward in INAYA for a number of uploads: whole cents, so 0.1 + 0.2 never shows as 0.30000000000000004. */
export const uploadReward = (uploads) => Math.min(Math.max(0, uploads) * REWARD_PER_UPLOAD_CENTS, REWARD_CAP_CENTS) / 100;

export const isWallet = (w) => typeof w === "string" && /^0x[0-9a-fA-F]{40}$/.test(w);

async function rpc(method, params, { tries = 4, timeoutMs = 8000 } = {}) {
  let last = "no answer";
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(rpcUrl(), {
        method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const body = await res.json();
      if (body.result !== undefined && body.result !== null) return body.result;
      last = body.error?.message || "empty answer";
    } catch (err) { last = err.message; }
    await new Promise((r) => setTimeout(r, 300 * (i + 1)));
  }
  throw new Error(`BSC testnet ${method}: ${last}`);
}

/** Every upload event from..to (both included). Throws if any part is missing: a gap must never look like "no uploads". */
export async function readUploads(from, to, { wallet = null, call = rpc } = {}) {
  const spans = [];
  for (let a = from; a <= to; a += SPAN) spans.push([a, Math.min(a + SPAN - 1, to)]);
  const topics = wallet ? [TOPIC, ethers.zeroPadValue(wallet, 32)] : [TOPIC];
  const out = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(20, spans.length) }, async () => {
    while (next < spans.length) {
      const [a, b] = spans[next++];
      const logs = await call("eth_getLogs", [{ address: CUSTODY_ADDRESS, topics, fromBlock: hex(a), toBlock: hex(b) }]);
      for (const l of logs) {
        if (l.removed) continue;
        out.push({ id: `${l.transactionHash}:${l.logIndex}`, wallet: "0x" + l.topics[1].slice(26).toLowerCase(), fileHash: String(l.topics[2] || "").toLowerCase(), block: parseInt(l.blockNumber, 16) });
      }
    }
  }));
  return [...new Map(out.map((e) => [e.id, e])).values()];
}

/** Adds one range to the wallet totals. Safe to repeat with the same range. */
export async function applyRange(records, events, from, to) {
  const per = new Map();
  for (const e of events) {
    const w = per.get(e.wallet) || { n: 0, first: e.block, last: e.block };
    w.n += 1; w.first = Math.min(w.first, e.block); w.last = Math.max(w.last, e.block);
    per.set(e.wallet, w);
  }
  if (!per.size) return 0;
  const ops = [...per].map(([wallet, w]) => ({
    updateOne: {
      // Already given this range: nothing matches, the upsert then meets its own _id and is refused, which is what we want.
      filter: { _id: `airdrop:${wallet}`, lastTo: { $lt: from } },
      update: {
        $inc: { uploads: w.n }, $min: { firstBlock: w.first }, $max: { lastBlock: w.last },
        $set: { lastTo: to, updatedAt: new Date() }, $setOnInsert: { kind: "airdrop_wallet", wallet, createdAt: new Date() },
      },
      upsert: true,
    },
  }));
  try { await records.bulkWrite(ops, { ordered: false }); }
  catch (err) {
    const errors = [].concat(err.writeErrors || []);
    if (!errors.length || errors.some((e) => (e.code ?? e.err?.code) !== 11000)) throw err;
  }
  return per.size;
}

/** Counts everything new since the last run. Stops by itself at `budgetMs`; the next run goes on from there. */
export async function catchUpLedger({ budgetMs = 80_000, call = rpc, db: givenDb = null } = {}) {
  const db = givenDb || (await connectToDatabase()).db;
  const records = db.collection("calendar_records");
  const started = Date.now();
  await records.updateOne({ _id: LEDGER_ID }, { $setOnInsert: { kind: "airdrop_ledger", next: FIRST_BLOCK, pending: null, lockedUntil: new Date(0), createdAt: new Date() } }, { upsert: true });
  let ledger = await records.findOneAndUpdate({ _id: LEDGER_ID, lockedUntil: { $lt: new Date() } }, { $set: { lockedUntil: new Date(Date.now() + LOCK_MS) } }, { returnDocument: "after" });
  if (!ledger) return { busy: true };
  let events = 0;
  try {
    const head = parseInt(await call("eth_blockNumber", []), 16) - SAFE_DEPTH;
    while (Date.now() - started < budgetMs) {
      let range = ledger.pending;
      if (!range) {
        if (ledger.next > head) break;
        range = { from: ledger.next, to: Math.min(ledger.next + RANGE - 1, head) };
        await records.updateOne({ _id: LEDGER_ID }, { $set: { pending: range } });
      }
      const found = await readUploads(range.from, range.to, { call });
      await applyRange(records, found, range.from, range.to);
      events += found.length;
      ledger = await records.findOneAndUpdate({ _id: LEDGER_ID }, { $set: { next: range.to + 1, pending: null, updatedAt: new Date() } }, { returnDocument: "after" });
    }
    return { next: ledger.next, head, behind: Math.max(0, head - ledger.next + 1), events };
  } finally {
    await records.updateOne({ _id: LEDGER_ID }, { $set: { lockedUntil: new Date(0) } });
  }
}

/** One wallet's full count: our record plus whatever reached the chain since the last run. */
export async function walletUploads(wallet, { call = rpc, db: givenDb = null } = {}) {
  const w = wallet.toLowerCase();
  const db = givenDb || (await connectToDatabase()).db;
  const records = db.collection("calendar_records");
  const ledger = await records.findOne({ _id: LEDGER_ID });
  const head = parseInt(await call("eth_blockNumber", []), 16);
  // The first fill has not finished, or has stopped for more than about two days: say so instead of showing a low number.
  if (!ledger || head - ledger.next > 400_000) return { complete: false };
  const saved = await records.findOne({ _id: `airdrop:${w}` });
  // lastTo, not `next`: a wallet can already have been given a range whose ledger line is not moved on yet.
  const from = Math.max(ledger.next, (saved?.lastTo ?? 0) + 1);
  const recent = head >= from ? await readUploads(from, head, { wallet: w, call }) : [];
  const uploads = (saved?.uploads || 0) + recent.length;
  return { complete: true, uploads, reward: uploadReward(uploads) };
}

/** The most blocks walletUploadHashes() reads for one wallet; a wallet whose uploads are spread wider gets complete: false. */
export const HASH_SCAN_MAX_BLOCKS = 2_000_000;

/** The fileHash of every upload this wallet registered on chain (Fix B, founder decision 29 Dec 2026: show uploads whose
 *  details were never saved). Reads only the blocks where the ledger saw this wallet, plus the blocks it has not counted
 *  yet. Returns { complete, uploads: [{ fileHash, block }] }. */
export async function walletUploadHashes(wallet, { call = rpc, db: givenDb = null } = {}) {
  const w = wallet.toLowerCase();
  const db = givenDb || (await connectToDatabase()).db;
  const records = db.collection("calendar_records");
  const ledger = await records.findOne({ _id: LEDGER_ID });
  const head = parseInt(await call("eth_blockNumber", []), 16);
  if (!ledger || head - ledger.next > 400_000) return { complete: false, uploads: [] };
  const saved = await records.findOne({ _id: `airdrop:${w}` });
  const ranges = [];
  if (saved?.firstBlock != null) ranges.push([saved.firstBlock, saved.lastBlock]);
  const from = Math.max(ledger.next, (saved?.lastTo ?? 0) + 1);
  if (head >= from) ranges.push([from, head]);
  if (ranges.reduce((n, [a, b]) => n + (b - a + 1), 0) > HASH_SCAN_MAX_BLOCKS) return { complete: false, uploads: [] };
  const found = [];
  for (const [a, b] of ranges) found.push(...(await readUploads(a, b, { wallet: w, call })));
  const byHash = new Map();
  for (const e of found) if (e.fileHash && !byHash.has(e.fileHash)) byHash.set(e.fileHash, { fileHash: e.fileHash, block: e.block });
  return { complete: true, uploads: [...byHash.values()].sort((x, y) => x.block - y.block) };
}
