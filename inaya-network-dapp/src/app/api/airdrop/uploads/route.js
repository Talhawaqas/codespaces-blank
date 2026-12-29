// GET /api/airdrop/uploads?wallet=0x...
// How many uploads this wallet has registered on chain, ever, and the Genesis Airdrop reward for them. Only a count of
// public chain events: no file names, no hashes, so it needs no wallet signature.
import { NextResponse } from "next/server";
import { isWallet, walletUploads } from "../../../../lib/airdropLedger.js";
import { rewardStatuses, CHECKS_NEEDED } from "../../../../lib/rewardRules.js";
import { getClientIp, slidingWindowCheck } from "../../../../lib/rateLimit.js";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req) {
  const wallet = req.nextUrl.searchParams.get("wallet");
  if (!isWallet(wallet)) return NextResponse.json({ error: "A wallet address is required." }, { status: 400 });
  try {
    const gate = await slidingWindowCheck({ action: "airdrop_uploads", key: getClientIp(req), max: 60, windowMs: 10 * 60_000 });
    if (!gate.allowed) return NextResponse.json({ error: "Too many requests. Please try again in a few minutes." }, { status: 429 });
    const [counted, statuses] = await Promise.all([walletUploads(wallet), rewardStatuses([wallet])]);
    // `reward` is what the uploads are worth; it is only due once `eligibility` is "qualified" (rewardRules.js). A blocked
    // wallet reads as held: this answer is public and must not tell a bot which of its wallets were caught.
    const s = statuses.get(wallet.toLowerCase());
    return NextResponse.json({ ...counted, eligibility: s.status === "blocked" ? "held" : s.status, checks: s.checks, checksNeeded: CHECKS_NEEDED, passedToday: s.passedToday, passActive: s.passActive });
  } catch (err) {
    console.error("airdrop/uploads failed:", err.message);
    return NextResponse.json({ complete: false }, { status: 503 });
  }
}
