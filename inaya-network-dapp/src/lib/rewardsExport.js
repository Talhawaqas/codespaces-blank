// src/lib/rewardsExport.js -- all rewards from our own records as plain rows (see api/admin/rewards-export).
// Staking rewards are not here: they are held and paid by the staking contract itself.
import { uploadReward } from "./airdropLedger.js";
import { rewardStatuses, statusLabel } from "./rewardRules.js";
import { PRIZE_SLOTS } from "./hackathon.js";
import { WATCHER_POINTS_PER_INAYA } from "./watcherPioneer.js";

const iso = (d) => (d ? new Date(d).toISOString() : "");

export async function rewardRows(db) {
  const [ledger, wallets, referrals, pioneers, winners] = await Promise.all([
    db.collection("calendar_records").findOne({ _id: "airdrop:ledger" }),
    db.collection("calendar_records").find({ kind: "airdrop_wallet" }).sort({ firstBlock: 1 }).toArray(),
    db.collection("referral_rewards").find({}).sort({ recordedAt: 1 }).toArray(),
    db.collection("watcher_pioneers").find({}).toArray(),
    db.collection("hackathon_winners").find({}).toArray(),
  ]);
  // Upload rewards are only due to real people (rewardRules.js). Nobody is left out of the file: the Status column says who.
  const statuses = await rewardStatuses(wallets.map((w) => w.wallet), { db });
  const prize = new Map(PRIZE_SLOTS.map((s) => [s.place, s.amount]));
  return [
    ...wallets.map((w) => ({ source: "Genesis Airdrop uploads", who: w.wallet, amount: uploadReward(w.uploads), status: statusLabel(statuses.get(w.wallet)), detail: `${w.uploads} uploads, blocks ${w.firstBlock} to ${w.lastBlock}, counted to block ${(ledger?.next ?? 1) - 1}`, recorded: iso(w.createdAt), paid: "" })),
    ...referrals.map((r) => ({ source: "Referral", who: r.claimWalletAddress || r.user, amount: r.amount, detail: r.claimWalletAddress ? `${r.role}, ${r.user}` : r.role, recorded: iso(r.recordedAt), paid: iso(r.distributedAt) })),
    ...pioneers.map((p) => ({ source: "Watcher Pioneer", who: p.walletAddress, amount: (p.totalPoints || 0) / WATCHER_POINTS_PER_INAYA, detail: `${p.totalPoints || 0} points`, recorded: iso(p.enrolledAt || p.createdAt), paid: "" })),
    ...winners.map((h) => ({ source: "Hackathon", who: h.walletAddress, amount: prize.get(h.place) ?? "", detail: [h.place, h.projectName].filter(Boolean).join(", "), recorded: iso(h.createdAt), paid: h.claimed ? "claimed" : "" })),
  ];
}

// A cell starting with = + - @ would run as a formula in Excel.
const cell = (v) => { const s = String(v ?? ""); const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };

export function toCsv(rows) {
  const cols = ["source", "who", "amount", "detail", "recorded", "paid", "status"];
  return ["Source,Wallet or email,Amount (INAYA),Detail,Recorded,Paid,Status", ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}
