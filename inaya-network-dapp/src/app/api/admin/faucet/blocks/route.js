// app/api/admin/faucet/blocks/route.js -- Admin only: the dApp bot block list (src/lib/walletAbuse.js).
// GET lists active blocks; POST { action: "block" | "unblock", wallet?, ip? } changes one.
import { NextResponse } from "next/server";
import { ethers } from "ethers";
import { isAdminAuthenticated } from "../../../../../lib/admin-auth";
import { listBlocks, blockTarget, unblockTarget } from "../../../../../lib/walletAbuse.js";
import { badInput } from "../../../../../lib/badInput.js";

export const dynamic = "force-dynamic";

const IP_RE = /^[0-9a-fA-F:.]{3,45}$/;

export async function GET(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try { return NextResponse.json({ blocks: await listBlocks(300) }); } catch (err) {
    console.error("admin/faucet/blocks GET failed:", err);
    return NextResponse.json({ error: "Could not load the block list." }, { status: 500 });
  }
}

export async function POST(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    const { action, wallet = null, ip = null } = ((await req.json()) ?? {});
    if (wallet && !ethers.isAddress(wallet)) return NextResponse.json({ error: "That is not a wallet address." }, { status: 400 });
    if (ip && !IP_RE.test(ip)) return NextResponse.json({ error: "That is not an IP address." }, { status: 400 });
    if (!wallet === !ip) return NextResponse.json({ error: "Give one wallet or one IP." }, { status: 400 });
    if (action === "block") { await blockTarget({ wallet, ip, reason: "blocked by admin", by: "admin" }); return NextResponse.json({ ok: true }); }
    if (action === "unblock") { const found = await unblockTarget({ wallet, ip, by: "admin" }); return NextResponse.json({ ok: found }); }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("admin/faucet/blocks POST failed:", err);
    return NextResponse.json({ error: "Could not change the block list." }, { status: 500 });
  }
}
