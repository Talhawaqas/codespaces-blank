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

import { connectToDatabase } from "./mongodb.js";
import { slidingWindowCheck } from "./rateLimit.js";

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
  return (await records()).findOne({ kind: KIND, active: true, $or: or }, { projection: { _id: 1, reason: 1, wallet: 1, ip: 1 } });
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

/** Counts one file save by this wallet. Past FILE_BURST it blocks the wallet (and its IP for a day) and returns the block. */
export async function noteFileSave({ wallet, ip }) {
  const r = await slidingWindowCheck({ action: "dapp-file-save", key: norm(wallet), max: FILE_BURST.max, windowMs: FILE_BURST.windowMs, countRejected: true });
  if (r.allowed) return null;
  const reason = `automatic: more than ${FILE_BURST.max} files saved in ${FILE_BURST.windowMs / 60000} minutes`;
  await blockTarget({ wallet, ip, reason, until: new Date(Date.now() + IP_BLOCK_MS) });
  return { reason };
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
