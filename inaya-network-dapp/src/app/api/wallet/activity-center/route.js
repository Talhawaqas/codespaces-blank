// app/api/wallet/activity-center/route.js
//
// GET /api/wallet/activity-center?address=&period=daily|weekly|monthly|yearly
//
// Enterprise OS SOW, Phase 5. Unauthenticated — same trust tier as
// Now gated by a 24h wallet read pass (walletReadAuth.js, Security Review 8 Dec 2026).
// GET /api/wallet/trust-health (Phase 2): aggregate counts and bullet
// summaries only, never plaintext.

import { NextResponse } from "next/server";
import { requireWalletPass } from "../../../../lib/walletReadAuth.js";
import { generateWhatChanged } from "../../../../lib/activityCenter.js";

export async function GET(req) {
  try {
    const url = new URL(req.url);
    const address = url.searchParams.get("address");
    const period = url.searchParams.get("period") || "weekly";
    if (!address) return NextResponse.json({ error: "address is required." }, { status: 400 });
    // Security Review 8 Dec 2026 (F1): only the wallet itself may read its own list.
    const denied = requireWalletPass(req, address);
    if (denied) return NextResponse.json({ error: denied.error, code: denied.code }, { status: denied.status });

    const digest = await generateWhatChanged({ scope: "wallet", walletAddress: address, period });
    return NextResponse.json(digest);
  } catch (err) {
    console.error("wallet/activity-center failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
