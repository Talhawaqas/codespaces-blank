// src/lib/walletAbuse.js
//
// Bot protection for the dApp's testnet features (founder decision, 28 Dec 2026). From 22 Dec 2026 about 1,100 fresh
// wallets each saved exactly 30 dummy "sample-N.txt" files, one after another, from rotating IPs. This module:
//   - keeps a block list of wallets and IP addresses (calendar_records, kind "wallet_block": no new collection, the
//     live database is at its collection limit),
//   - blocks a wallet, and its IP for a day, automatically when it saves files faster than a person does,
//   - checks the Cloudflare Turnstile answer the faucet sends,
//   - caps each wallet's testnet storage at 100 MB.
// The blockchain itself cannot refuse a wallet; these checks run on our own website and servers.

import { createHmac } from "node:crypto";
import { connectToDatabase } from "./mongodb.js";
import { slidingWindowCheck } from "./rateLimit.js";
import { isDropListed } from "./dropList.js";

export const KIND = "wallet_block";
/** Testnet storage per wallet (founder decision, 28 Dec 2026). */
export const TESTNET_STORAGE_BYTES = 100 * 1024 * 1024;
export const TESTNET_TIER = "Testnet 100 MB";
/** A person saving files by hand does not register more than this many in the window; the bots saved 30 in ~15 minutes. */
export const FILE_BURST = { max: 20, windowMs: 30 * 60 * 1000 };
/** How long an IP stays blocked after an automatic block (IPs are shared and change hands, so never forever). */
export const IP_BLOCK_MS = 24 * 60 * 60 * 1000;

const norm = (w) => String(w || "").trim().toLowerCase();
const records = async () => (await connectToDatabase()).db.collection("calendar_records");

let indexed = false;
async function ensureIndexes() {
  if (indexed) return;
  await (await records()).createIndex({ kind: 1, active: 1, wallet: 1, ip: 1 });
  indexed = true;
}

/** Returns the active block that covers this wallet or IP, or null. An expired IP block does not count. */
export async function findBlock({ wallet, ip } = {}) {
  const or = [];
  if (wallet) or.push({ wallet: norm(wallet) });
  if (ip && ip !== "unknown") or.push({ ip, $or: [{ until: null }, { until: { $gt: new Date() } }] });
  if (!or.length) return null;
  await ensureIndexes();
  const block = await (await records()).findOne({ kind: KIND, active: true, $or: or }, { projection: { _id: 1, reason: 1, wallet: 1, ip: 1 } });
  if (block) return block;
  // Inaya Firewall (29 Dec 2026): an IP the Security Layer has CONFIRMED as malicious is refused here too.
  if (ip && ip !== "unknown" && (await confirmedThreatIps()).has(ip)) {
    return { _id: `threat:${ip}`, reason: "Confirmed threat on the Inaya Security Layer", wallet: null, ip };
  }
  // Inaya Firewall (30 Dec 2026): an IP inside a network on the public DROP list of criminal networks (dropList.js).
  if (ip && ip !== "unknown" && (await isDropListed(ip))) {
    return { _id: `drop:${ip}`, reason: "Known criminal network (DROP list)", wallet: null, ip };
  }
  return null;
}

// Confirmed threat IPs, read at most once every 5 minutes per server instance. status 1 = CONFIRMED (security.js).
export const THREAT_IP_CACHE_MS = 5 * 60_000;
let threatIpCache = { at: 0, ips: new Set() };
export async function confirmedThreatIps({ now = Date.now(), fresh = false } = {}) {
  if (!fresh && now - threatIpCache.at < THREAT_IP_CACHE_MS) return threatIpCache.ips;
  try {
    const docs = await (await connectToDatabase()).db.collection("security_threats")
      .find({ status: 1, indicator: { $regex: /^\d{1,3}(\.\d{1,3}){3}$/ } }, { projection: { indicator: 1 } }).limit(50_000).toArray();
    threatIpCache = { at: now, ips: new Set(docs.map((d) => d.indicator)) };
  } catch (err) {
    console.error("confirmedThreatIps:", err.message); // keep the last good list; never block everyone on a read error
  }
  return threatIpCache.ips;
}

/** Blocks a wallet and/or an IP. `until` only applies to an IP. Idempotent per target. */
export async function blockTarget({ wallet = null, ip = null, reason, by = "auto", until = null }) {
  if (!wallet && !ip) throw new Error("A wallet or an IP is required.");
  await ensureIndexes();
  const c = await records(); const now = new Date();
  const out = [];
  if (wallet) {
    await c.updateOne({ kind: KIND, wallet: norm(wallet) }, { $set: { active: true, reason, by, at: now, until: null }, $setOnInsert: { kind: KIND, wallet: norm(wallet), ip: null, createdAt: now } }, { upsert: true });
    out.push(norm(wallet));
  }
  if (ip && ip !== "unknown") {
    await c.updateOne({ kind: KIND, ip, wallet: null }, { $set: { active: true, reason, by, at: now, until }, $setOnInsert: { kind: KIND, ip, wallet: null, createdAt: now } }, { upsert: true });
    out.push(ip);
  }
  return out;
}

export async function unblockTarget({ wallet = null, ip = null, by = "admin" }) {
  const c = await records(); const q = wallet ? { kind: KIND, wallet: norm(wallet) } : { kind: KIND, ip, wallet: null };
  const r = await c.updateOne(q, { $set: { active: false, unblockedAt: new Date(), unblockedBy: by } });
  return r.matchedCount > 0;
}

export async function listBlocks(limit = 300) {
  const docs = await (await records()).find({ kind: KIND, active: true }).sort({ at: -1 }).limit(limit).toArray();
  return docs.map((d) => ({ id: String(d._id), wallet: d.wallet, ip: d.ip, reason: d.reason, by: d.by, at: d.at, until: d.until }));
}

/** Counts one file save by this wallet. Past its burst limit (stricter for a wallet first seen in the last day) it
 *  blocks the wallet (and its IP for a day) and returns the block. */
export async function noteFileSave({ wallet, ip, isNew = false }) {
  const burst = isNew ? NEW_WALLET_FILE_BURST : FILE_BURST;
  const r = await slidingWindowCheck({ action: "dapp-file-save", key: norm(wallet), max: burst.max, windowMs: burst.windowMs, countRejected: true });
  if (r.allowed) return null;
  const reason = `automatic: more than ${burst.max} files saved in ${burst.windowMs / 60000} minutes${isNew ? " (new wallet)" : ""}`;
  await blockTarget({ wallet, ip, reason, until: new Date(Date.now() + IP_BLOCK_MS) });
  return { reason };
}

// ---- Stronger bot block (founder decision, 29 Dec 2026) --------------------------------------------------------------
// On 28 Dec, after the first block went live, 184 fresh wallets on fresh IPs each saved about 20 "sample-N.txt" files
// before the per-wallet limit caught them. These checks act before a new wallet's first file instead of after its 20th:
//   1. a wallet must pass the Cloudflare human check on inayanetwork.com once a day before saving file details,
//   2. no more than NEW_WALLETS_PER_HOUR never-seen wallets may start saving or uploading files each hour, site-wide,
//   3. a wallet first seen in the last day may save NEW_WALLET_FILE_BURST files per 30 minutes instead of FILE_BURST,
//   4. the bots' own pattern (tiny "sample-N.txt" files) is refused and the wallet blocked.
// Records live in calendar_records (kind "wallet_seen"): no new collection.

export const SEEN_KIND = "wallet_seen";
export const NEW_WALLET_MS = 24 * 60 * 60 * 1000;
export const NEW_WALLET_FILE_BURST = { max: 10, windowMs: 30 * 60 * 1000 };
export const NEW_WALLETS_PER_HOUR = 10;
export const HUMAN_PASS_MS = 24 * 60 * 60 * 1000;
export const BOT_FILE_PATTERN = /^sample-\d+\.txt$/i;
export const BOT_FILE_MAX_BYTES = 10 * 1024;

/** The answer when too many new wallets started in the last hour. It names no number a bot could tune itself to. */
export const BUSY_MESSAGE = "Too many new wallets are starting right now. Please try again in an hour.";
/** The answer when a wallet has no human check for today. */
export const HUMAN_PASS_MESSAGE = "Please verify this wallet first: open inayanetwork.com, connect this wallet and complete the human check next to the faucet. It lasts 24 hours.";

let seenIndexed = false;
async function ensureSeenIndexes() {
  if (seenIndexed) return;
  const c = await records();
  await c.createIndex({ kind: 1, wallet: 1 });
  await c.createIndex({ kind: 1, firstSeen: 1 });
  seenIndexed = true;
}

/** True for the bots' known file pattern: a tiny file named "sample-<number>.txt". */
export function isBotFilePattern(filename, sizeBytes) {
  const size = Number(sizeBytes);
  return BOT_FILE_PATTERN.test(String(filename || "").trim()) && Number.isFinite(size) && size <= BOT_FILE_MAX_BYTES;
}

/** Looks a wallet up, and admits it when it was never seen. A wallet with storage use older than a day counts as seen
 *  since then. Returns { ok, isNew } or { ok: false, busy: true } when NEW_WALLETS_PER_HOUR new wallets already started. */
export async function admitWallet(wallet, { now = Date.now(), perHour = NEW_WALLETS_PER_HOUR } = {}) {
  const w = norm(wallet);
  await ensureSeenIndexes();
  const c = await records();
  let seen = await c.findOne({ kind: SEEN_KIND, wallet: w }, { projection: { firstSeen: 1, humanUntil: 1 } });
  if (!seen) {
    const { db } = await connectToDatabase();
    const sub = await db.collection("user_subscriptions").findOne({ walletAddress: w }, { projection: { lastReset: 1 } });
    const since = sub?.lastReset ? new Date(sub.lastReset) : null;
    if (since && now - since.getTime() > NEW_WALLET_MS) {
      await c.updateOne({ kind: SEEN_KIND, wallet: w }, { $setOnInsert: { kind: SEEN_KIND, wallet: w, firstSeen: since, createdAt: new Date(now) } }, { upsert: true });
      return { ok: true, isNew: false };
    }
    const recent = await c.countDocuments({ kind: SEEN_KIND, firstSeen: { $gt: new Date(now - 60 * 60 * 1000) } });
    if (recent >= perHour) return { ok: false, busy: true };
    await c.updateOne({ kind: SEEN_KIND, wallet: w }, { $setOnInsert: { kind: SEEN_KIND, wallet: w, firstSeen: new Date(now), createdAt: new Date(now) } }, { upsert: true });
    return { ok: true, isNew: true };
  }
  return { ok: true, isNew: now - new Date(seen.firstSeen).getTime() < NEW_WALLET_MS };
}

/** The different days (UTC, "2026-12-29") on which a wallet passed the human check. A pass saved before the days were
 *  recorded (29 Dec 2026) counts as the day it was given. */
export function humanDaysOf(seen) {
  const days = new Set(seen?.humanDays || []);
  if (!days.size && seen?.humanUntil) days.add(new Date(new Date(seen.humanUntil).getTime() - HUMAN_PASS_MS).toISOString().slice(0, 10));
  return [...days].sort();
}

/** An IP as a keyed fingerprint: enough to see that many wallets share one network, without keeping the address here. */
const netOf = (ip) => (ip && ip !== "unknown" ? createHmac("sha256", process.env.TURNSTILE_SECRET_KEY || "local").update(String(ip)).digest("hex").slice(0, 24) : null);

/** Records that this wallet passed the human check, for HUMAN_PASS_MS, and the day of it (rewardRules.js counts the days). */
export async function grantHumanPass(wallet, { now = Date.now(), ip = null } = {}) {
  await ensureSeenIndexes();
  const w = norm(wallet);
  const c = await records();
  const before = await c.findOne({ kind: SEEN_KIND, wallet: w }, { projection: { humanDays: 1, humanUntil: 1 } });
  const days = [...new Set([...humanDaysOf(before), new Date(now).toISOString().slice(0, 10)])];
  const net = netOf(ip);
  await c.updateOne(
    { kind: SEEN_KIND, wallet: w },
    {
      $set: { humanUntil: new Date(now + HUMAN_PASS_MS) },
      $addToSet: { humanDays: { $each: days }, ...(net ? { humanNets: net } : {}) },
      $setOnInsert: { kind: SEEN_KIND, wallet: w, firstSeen: new Date(now), createdAt: new Date(now) },
    },
    { upsert: true },
  );
}

/** True when the wallet passed the human check in the last day. With no TURNSTILE_SECRET_KEY set (local runs and tests,
 *  same as the faucet) the check is skipped. */
export async function hasHumanPass(wallet, { now = Date.now(), required = Boolean((process.env.TURNSTILE_SECRET_KEY || "").trim()) } = {}) {
  if (!required) return true;
  await ensureSeenIndexes();
  const seen = await (await records()).findOne({ kind: SEEN_KIND, wallet: norm(wallet) }, { projection: { humanUntil: 1 } });
  return Boolean(seen?.humanUntil && new Date(seen.humanUntil).getTime() > now);
}

/** Admin clean-up: the file records saved by wallets on the block list. preview only counts; otherwise deletes them. */
export async function cleanBlockedWalletFiles({ preview = true } = {}) {
  const c = await records();
  const wallets = await c.distinct("wallet", { kind: KIND, active: true, wallet: { $ne: null } });
  const { db } = await connectToDatabase();
  const files = db.collection("metadata_files");
  const filter = { owner: { $in: wallets } };
  if (preview) return { wallets: wallets.length, files: await files.countDocuments(filter) };
  const r = await files.deleteMany(filter);
  return { wallets: wallets.length, deleted: r.deletedCount };
}

/** The answer a blocked caller sees. It names no rule a bot could tune itself to. */
export const BLOCKED_MESSAGE = "This wallet or network has been paused for unusual activity. If this is a mistake, contact support@inayanetwork.com.";

/** Checks a Cloudflare Turnstile token on the server (https://challenges.cloudflare.com/turnstile/v0/siteverify).
 *  With no TURNSTILE_SECRET_KEY set the check is skipped (local runs and tests), and the result says so. */
export async function verifyTurnstile(token, ip, { fetchImpl = fetch } = {}) {
  const secret = (process.env.TURNSTILE_SECRET_KEY || "").trim();
  if (!secret) return { ok: true, skipped: true };
  if (!token || typeof token !== "string" || token.length > 2048) return { ok: false, error: "Please complete the human check." };
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip && ip !== "unknown") body.set("remoteip", ip);
    const res = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    const data = await res.json();
    return data?.success ? { ok: true } : { ok: false, error: "The human check failed or expired. Please try again." };
  } catch {
    return { ok: false, error: "The human check could not be verified right now. Please try again." };
  }
}
