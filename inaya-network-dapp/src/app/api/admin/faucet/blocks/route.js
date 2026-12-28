// app/api/admin/faucet/blocks/route.js -- Admin only: the dApp bot block list (src/lib/walletAbuse.js).
// GET lists active blocks and the DROP list status; POST { action: "block" | "unblock", wallet?, ip? } changes one.
import { NextResponse } from "next/server";
import { ethers } from "ethers";
import { isAdminAuthenticated } from "../../../../../lib/admin-auth";
import { listBlocks, blockTarget, unblockTarget, cleanBlockedWalletFiles } from "../../../../../lib/walletAbuse.js";
import { badInput } from "../../../../../lib/badInput.js";
import { dropListStatus } from "../../../../../lib/dropList.js";

export const dynamic = "force-dynamic";

const IP_RE = /^[0-9a-fA-F:.]{3,45}$/;

export async function GET(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try { return NextResponse.json({ blocks: await listBlocks(300), dropList: await dropListStatus() }); } catch (err) {
    console.error("admin/faucet/blocks GET failed:", err);
    return NextResponse.json({ error: "Could not load the block list." }, { status: 500 });
  }
}

export async function POST(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    const { action, wallet = null, ip = null, confirm = false } = ((await req.json()) ?? {});
    // Clean bot files (29 Dec 2026): "clean-preview" counts the file records of blocked wallets; "clean-files" with
    // confirm: true deletes them. Only wallets on the block list are touched.
    if (action === "clean-preview") return NextResponse.json({ ok: true, ...(await cleanBlockedWalletFiles({ preview: true })) });
    if (action === "clean-files") {
      if (confirm !== true) return NextResponse.json({ error: "Confirm the clean-up first." }, { status: 400 });
      return NextResponse.json({ ok: true, ...(await cleanBlockedWalletFiles({ preview: false })) });
    }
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
