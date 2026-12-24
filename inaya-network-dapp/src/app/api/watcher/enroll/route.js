// app/api/watcher/enroll/route.js
//
// POST /api/watcher/enroll
// Body: { walletAddress, followedX, joinedTelegram, message, signature, timestamp }
//
// One-time enrollment into the testnet-only Watcher Pioneer Program — capped
// at 2,500 wallets, one per wallet. Requires a wallet signature over the
// exact attestation claim (see watcherPioneer.js's buildWatcherMessage), so
// "I followed X and joined Telegram" is at least non-repudiably tied to the
// wallet, not just an unauthenticated POST body.

import { NextResponse } from "next/server";
import {
  ensureWatcherIndexes,
  verifyWatcherAuth,
  enrollWallet,
  normalizeWallet,
} from "../../../../lib/watcherPioneer.js";
import { verifySocialLogin, enrollSocial, assertWalletNotLinked, socialKey } from "../../../../lib/watcherSocial.js";
import { enforceRiskGate, RISK_GATE_REJECTION } from "../../../../lib/riskGate.js";
import { badInput } from "../../../../lib/badInput.js";

export const dynamic = "force-dynamic";

export async function POST(req) {
  try {
    const body = ((await req.json()) ?? {});
    const { walletAddress, followedX, joinedTelegram, message, signature, timestamp } = body;

    // Social login (a provider token instead of a wallet signature). Only taken when a token is sent WITHOUT a signature, so every existing
    // wallet client, including older app builds, goes through the unchanged wallet path below.
    if (body.idToken && !signature) {
      let login;
      try { login = await verifySocialLogin({ provider: body.provider, idToken: body.idToken }); }
      catch (authErr) { return NextResponse.json({ error: authErr.message }, { status: 401 }); }
      const risk = await enforceRiskGate({ req, identityId: socialKey(login.provider, login.subject), surface: "watcher" });
      if (!risk.allowed) return NextResponse.json({ error: RISK_GATE_REJECTION.error }, { status: RISK_GATE_REJECTION.status });
      await ensureWatcherIndexes();
      try {
        const { pioneer, alreadyEnrolled } = await enrollSocial({ login, followedX, joinedTelegram });
        return NextResponse.json({ alreadyEnrolled, totalPoints: pioneer.totalPoints, enrolledAt: pioneer.enrolledAt });
      } catch (programErr) {
        return NextResponse.json({ error: programErr.message }, { status: programErr.status || 409 });
      }
    }

    const wallet = normalizeWallet(walletAddress);
    if (!wallet) {
      return NextResponse.json({ error: "walletAddress is required." }, { status: 400 });
    }

    try {
      verifyWatcherAuth({
        action: "enroll",
        extra: { followedX: !!followedX, joinedTelegram: !!joinedTelegram },
        address: wallet,
        message,
        signature,
        timestamp,
      });
    } catch (authErr) {
      return NextResponse.json({ error: authErr.message }, { status: 400 });
    }

    // Phase 2 of the Fraud & Abuse Protection Layer -- after signature
    // verification (so this never gates an unauthenticated/malformed
    // request), before the one-per-wallet enrollment write. Same
    // RESTRICT/TEMPORARILY_BLOCK-only gate as the referral program.
    const risk = await enforceRiskGate({ req, identityId: wallet, surface: "watcher" });
    if (!risk.allowed) {
      return NextResponse.json({ error: RISK_GATE_REJECTION.error }, { status: RISK_GATE_REJECTION.status });
    }

    await ensureWatcherIndexes();

    try {
      await assertWalletNotLinked(wallet); // a wallet linked to a social account must not become a second participant
      const { pioneer, alreadyEnrolled } = await enrollWallet({ walletAddress: wallet, followedX, joinedTelegram });
      return NextResponse.json({
        alreadyEnrolled,
        totalPoints: pioneer.totalPoints,
        enrolledAt: pioneer.enrolledAt,
      });
    } catch (programErr) {
      return NextResponse.json({ error: programErr.message }, { status: programErr.status || 409 });
    }
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("watcher/enroll failed:", err);
    return NextResponse.json({ error: "Could not enroll. Please try again." }, { status: 500 });
  }
}
