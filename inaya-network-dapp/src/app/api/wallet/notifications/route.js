// app/api/wallet/notifications/route.js
//
// GET /api/wallet/notifications?address=0x...&unreadOnly=true
//
// Enterprise OS SOW, Phase 3. Read-only, unauthenticated — same trust
// Now gated by a 24h wallet read pass (walletReadAuth.js, Security Review 8 Dec 2026).
// tier as GET /api/wallet/trust-health (Phase 2) and the existing
// list-files/backup-status routes: aggregate/summary data keyed by a
// public wallet address, never plaintext. Mutations (read/mark-all-read
// below) DO require a real wallet signature, since those are writes.

import { NextResponse } from "next/server";
import { requireWalletPass } from "../../../../lib/walletReadAuth.js";
import { listNotificationsFor } from "../../../../lib/notifications.js";

export async function GET(req) {
  try {
    const url = new URL(req.url);
    const address = url.searchParams.get("address");
    const unreadOnly = url.searchParams.get("unreadOnly") === "true";
    if (!address) return NextResponse.json({ error: "address is required." }, { status: 400 });
    // Security Review 8 Dec 2026 (F1): only the wallet itself may read its own list.
    const denied = requireWalletPass(req, address);
    if (denied) return NextResponse.json({ error: denied.error, code: denied.code }, { status: denied.status });

    const notifications = await listNotificationsFor({ scope: "wallet", walletAddress: address, unreadOnly });
    return NextResponse.json({ notifications });
  } catch (err) {
    console.error("wallet/notifications failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
