// app/api/admin/faucet/held/route.js -- Admin only: wallets held back from the upload reward (src/lib/rewardRules.js).
// GET lists them (?wallet=0x... looks one up); POST { action: "clear" | "hold", wallet } records the founder's decision.
import { NextResponse } from "next/server";
import { ethers } from "ethers";
import { isAdminAuthenticated } from "../../../../../lib/admin-auth";
import { heldReview, reviewHold } from "../../../../../lib/rewardRules.js";
import { badInput } from "../../../../../lib/badInput.js";

export const dynamic = "force-dynamic";

export async function GET(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const wallet = new URL(req.url).searchParams.get("wallet");
  if (wallet && !ethers.isAddress(wallet)) return NextResponse.json({ error: "That is not a wallet address." }, { status: 400 });
  try { return NextResponse.json(await heldReview({ wallet })); } catch (err) {
    console.error("admin/faucet/held GET failed:", err);
    return NextResponse.json({ error: "Could not load the held wallets." }, { status: 500 });
  }
}

export async function POST(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    const { action, wallet } = ((await req.json()) ?? {});
    if (typeof wallet !== "string" || !ethers.isAddress(wallet)) return NextResponse.json({ error: "That is not a wallet address." }, { status: 400 });
    if (action !== "clear" && action !== "hold") return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    const found = await reviewHold(wallet, { cleared: action === "clear", by: "admin" });
    if (!found) return NextResponse.json({ error: "This wallet has no uploads on record." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("admin/faucet/held POST failed:", err);
    return NextResponse.json({ error: "Could not save the decision." }, { status: 500 });
  }
}
