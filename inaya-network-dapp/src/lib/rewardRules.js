// src/lib/rewardRules.js
//
// Who gets the Genesis Airdrop upload reward (founder decision, 29 Dec 2026): real people only.
//   1. the wallet passes the human check on 3 different days (walletAbuse.js, grantHumanPass),
//   2. a wallet that acts as part of a bot group is HELD for the founder's review; nobody is deleted,
//   3. many verified wallets behind one network are flagged for review, never refused by themselves (phones share IPs).
// A held wallet stays held until it is cleared by hand, so a later run can never release one by accident.
//
// The group rules come from the real records of 21 to 29 Dec 2026. Bots registered about 30 files ONE BY ONE in 10 to 30
// minutes, dozens of wallets an hour. A person who picks 30 files at once registers them in ONE block, so a batch never
// counts as a bot pattern.

import { connectToDatabase } from "./mongodb.js";
import { KIND, SEEN_KIND, humanDaysOf } from "./walletAbuse.js";

export const CHECKS_NEEDED = 3;
/** BSC testnet makes about 8,000 blocks an hour (measured 29 Dec 2026). */
export const BLOCKS_PER_HOUR = 8_000;
export const GROUP_MIN_WALLETS = 10; // this many wallets with the bot pattern, started within an hour of each other
export const CREATED_PER_HOUR = 50; // this many wallets first used in the same hour
export const SHARED_NETWORK_MIN = 5; // this many wallets passing the human check from one network

/** Files registered one after another by a script: many, not in one batch, and either within two hours or stopping at the cap. */
export function hasBotPattern({ uploads = 0, firstBlock = 0, lastBlock = 0 }) {
  const span = lastBlock - firstBlock;
  if (uploads < 10 || span < BLOCKS_PER_HOUR / 8) return false;
  return span < 2 * BLOCKS_PER_HOUR || (uploads >= 28 && uploads <= 31);
}

/** Of these wallets, the ones with the bot pattern that started within half an hour of enough others like them. */
export function botGroupWallets(wallets, { min = GROUP_MIN_WALLETS } = {}) {
  const c = wallets.filter(hasBotPattern).sort((a, b) => a.firstBlock - b.firstBlock);
  const half = BLOCKS_PER_HOUR / 2;
  const out = []; let lo = 0; let hi = 0;
  for (const w of c) {
    while (c[lo].firstBlock < w.firstBlock - half) lo++;
    while (hi < c.length && c[hi].firstBlock <= w.firstBlock + half) hi++;
    if (hi - lo >= min) out.push(w.wallet);
  }
  return out;
}

/** Marks new members of bot groups as held. Runs after the hourly upload count. A wallet cleared by hand is left alone. */
export async function holdBotGroups({ db: givenDb = null, createdPerHour = CREATED_PER_HOUR } = {}) {
  const db = givenDb || (await connectToDatabase()).db;
  const c = db.collection("calendar_records");
  const wallets = await c.find({ kind: "airdrop_wallet" }, { projection: { wallet: 1, uploads: 1, firstBlock: 1, lastBlock: 1, heldAt: 1, holdClearedAt: 1 } }).toArray();
  const crowded = await db.collection("user_subscriptions").aggregate([
    { $match: { lastReset: { $type: "date" }, walletAddress: { $type: "string" } } },
    { $group: { _id: { $dateTrunc: { date: "$lastReset", unit: "hour" } }, n: { $sum: 1 }, wallets: { $push: "$walletAddress" } } },
    { $match: { n: { $gte: createdPerHour } } },
  ]).toArray();
  const created = new Set(crowded.flatMap((g) => g.wallets.map((w) => w.toLowerCase())));
  const pattern = new Set(botGroupWallets(wallets));
  const now = new Date();
  const ops = wallets.filter((w) => !w.heldAt && !w.holdClearedAt && (pattern.has(w.wallet) || created.has(w.wallet))).map((w) => ({
    updateOne: { filter: { _id: w._id, heldAt: null, holdClearedAt: null }, update: { $set: { heldAt: now, heldReason: pattern.has(w.wallet) ? "pattern" : "created" } } },
  }));
  if (ops.length) await c.bulkWrite(ops, { ordered: false });
  return { held: ops.length };
}

/** The founder's review: `cleared` true lets a held wallet earn again, false puts it back on hold. */
export async function reviewHold(wallet, { cleared, by = "admin", db: givenDb = null }) {
  const db = givenDb || (await connectToDatabase()).db;
  const now = new Date();
  const r = await db.collection("calendar_records").updateOne({ _id: `airdrop:${String(wallet).toLowerCase()}` }, cleared
    ? { $set: { holdClearedAt: now, holdClearedBy: by }, $unset: { heldAt: "", heldReason: "" } }
    : { $set: { heldAt: now, heldReason: "admin" }, $unset: { holdClearedAt: "", holdClearedBy: "" } });
  return r.matchedCount > 0;
}

/** wallet -> { status: "blocked" | "held" | "checks" | "qualified", checks, passedToday, passActive, sharedWith }.
 *  passActive: the last human check is under 24 hours old, so the wallet may upload. */
export async function rewardStatuses(wallets, { db: givenDb = null, now = Date.now() } = {}) {
  const list = [...new Set(wallets.map((w) => String(w || "").toLowerCase()))].filter(Boolean);
  const out = new Map();
  if (!list.length) return out;
  const c = (givenDb || (await connectToDatabase()).db).collection("calendar_records");
  const [seen, blocked, held] = await Promise.all([
    c.find({ kind: SEEN_KIND, wallet: { $in: list } }, { projection: { wallet: 1, humanDays: 1, humanUntil: 1, humanNets: 1 } }).toArray(),
    c.distinct("wallet", { kind: KIND, active: true, wallet: { $in: list } }),
    c.distinct("wallet", { kind: "airdrop_wallet", wallet: { $in: list }, heldAt: { $ne: null } }),
  ]);
  const nets = [...new Set(seen.flatMap((s) => s.humanNets || []))];
  const crowds = nets.length ? await c.aggregate([
    { $match: { kind: SEEN_KIND, humanNets: { $in: nets } } }, { $unwind: "$humanNets" }, { $match: { humanNets: { $in: nets } } },
    { $group: { _id: { net: "$humanNets", wallet: "$wallet" } } }, { $group: { _id: "$_id.net", n: { $sum: 1 } } },
  ]).toArray() : [];
  const perNet = new Map(crowds.map((x) => [x._id, x.n]));
  const byWallet = new Map(seen.map((s) => [s.wallet, s]));
  const isBlocked = new Set(blocked); const isHeld = new Set(held);
  const today = new Date(now).toISOString().slice(0, 10);
  for (const w of list) {
    const s = byWallet.get(w); const days = humanDaysOf(s); const checks = Math.min(days.length, CHECKS_NEEDED);
    const most = Math.max(0, ...(s?.humanNets || []).map((n) => perNet.get(n) || 0));
    out.set(w, {
      status: isBlocked.has(w) ? "blocked" : isHeld.has(w) ? "held" : checks < CHECKS_NEEDED ? "checks" : "qualified",
      checks, passedToday: days.includes(today), passActive: Boolean(s?.humanUntil && new Date(s.humanUntil).getTime() > now), sharedWith: most >= SHARED_NETWORK_MIN ? most : 0,
    });
  }
  return out;
}

/** The Status column of the Admin rewards file (approved wording). */
export function statusLabel({ status, checks }) {
  return { blocked: "Blocked", held: "Held", qualified: "Qualified" }[status] || `Checks ${checks} of ${CHECKS_NEEDED}`;
}

/** For the Admin screen: how many wallets are held and why, the newest ones, and wallets that pass checks from a crowded network. */
export async function heldReview({ db: givenDb = null, limit = 300, wallet = null } = {}) {
  const c = (givenDb || (await connectToDatabase()).db).collection("calendar_records");
  const held = { kind: "airdrop_wallet", heldAt: { $ne: null } };
  const find = wallet ? { kind: "airdrop_wallet", wallet: String(wallet).toLowerCase() } : held;
  const [counts, rows, crowds] = await Promise.all([
    c.aggregate([{ $match: held }, { $group: { _id: "$heldReason", n: { $sum: 1 } } }]).toArray(),
    c.find(find, { projection: { wallet: 1, uploads: 1, heldAt: 1, heldReason: 1, holdClearedAt: 1 } }).sort({ heldAt: -1, _id: 1 }).limit(limit).toArray(),
    c.aggregate([
      { $match: { kind: SEEN_KIND, humanNets: { $exists: true } } }, { $unwind: "$humanNets" },
      { $group: { _id: "$humanNets", wallets: { $addToSet: "$wallet" } } }, { $match: { [`wallets.${SHARED_NETWORK_MIN - 1}`]: { $exists: true } } }, { $limit: 50 },
    ]).toArray(),
  ]);
  return {
    total: counts.reduce((n, x) => n + x.n, 0),
    byReason: Object.fromEntries(counts.map((x) => [x._id || "admin", x.n])),
    wallets: rows.map((r) => ({ wallet: r.wallet, uploads: r.uploads, heldAt: r.heldAt || null, reason: r.heldReason || null, clearedAt: r.holdClearedAt || null })),
    sharedNetworks: crowds.map((x) => x.wallets.sort()),
  };
}
