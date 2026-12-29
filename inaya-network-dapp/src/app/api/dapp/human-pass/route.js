// app/api/dapp/human-pass/route.js
//
// POST { walletAddress, turnstileToken } with the wallet pass header (x-inaya-wallet-auth).
// Stronger bot block (founder decision, 29 Dec 2026): a wallet passes the Cloudflare human check here once a day, and
// may then save file details through /api/metadata/register-file (the custody-sdk route) for 24 hours. The faucet's own
// human check counts too. See src/lib/walletAbuse.js.
import { NextResponse } from "next/server";
import { ethers } from "ethers";
import { requireWalletPass } from "../../../../lib/walletReadAuth.js";
import { findBlock, verifyTurnstile, grantHumanPass, BLOCKED_MESSAGE } from "../../../../lib/walletAbuse.js";
import { checkRateLimit, getClientIp } from "../../../../lib/rateLimit.js";
import { badInput } from "../../../../lib/badInput.js";

export const dynamic = "force-dynamic";

export async function POST(request) {
  try {
    const { walletAddress, turnstileToken } = ((await request.json()) ?? {});
    if (!walletAddress || !ethers.isAddress(walletAddress)) return NextResponse.json({ error: "Invalid wallet address." }, { status: 400 });
    const denied = requireWalletPass(request, walletAddress);
    if (denied) return NextResponse.json({ error: denied.error, code: denied.code }, { status: denied.status });
    const ip = getClientIp(request);
    if (await findBlock({ wallet: walletAddress, ip })) return NextResponse.json({ error: BLOCKED_MESSAGE }, { status: 403 });
    // 20, not 5: phone networks put many people behind one IP, and uploading now needs this check too (30 Dec 2026).
    try { await checkRateLimit({ action: "dapp-human-pass", key: ip, max: 20, windowMs: 24 * 60 * 60 * 1000 }); }
    catch (err) { return NextResponse.json({ error: err.message }, { status: 429 }); }
    const human = await verifyTurnstile(turnstileToken, ip);
    if (!human.ok) return NextResponse.json({ error: human.error, code: "HUMAN_CHECK" }, { status: 400 });
    await grantHumanPass(walletAddress, { ip });
    return NextResponse.json({ ok: true, validHours: 24 });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("dapp/human-pass failed:", err);
    return NextResponse.json({ error: "The human check could not be saved right now. Please try again." }, { status: 500 });
  }
}
