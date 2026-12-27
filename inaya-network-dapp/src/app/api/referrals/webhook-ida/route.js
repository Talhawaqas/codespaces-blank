// POST /api/referrals/webhook-ida — ID Analyzer calls this when a fallback identity check is finished.
//
// The signature is checked before the body is read. The body is used only to learn WHICH check finished: the result is fetched
// from ID Analyzer, and the person it belongs to is looked up by the session id we saved, never by a value in the message.
// If this never arrives, /api/referrals/status asks ID Analyzer itself.

import { NextResponse } from "next/server";
import { verifyIdAnalyzerWebhook, IDA_PREFIX } from "../../../../lib/idAnalyzer.js";
import { getReferralCollections } from "../../../../lib/referrals.js";
import { reconcilePendingReferrer, reconcilePendingReferral } from "../../../../lib/referral-reconciliation.js";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req) {
  const rawBody = await req.text();
  const check = verifyIdAnalyzerWebhook({ rawBody, headers: req.headers });
  if (!check.valid) return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  let body;
  try { body = JSON.parse(rawBody) ?? {}; } catch { return NextResponse.json({ error: "Malformed JSON body" }, { status: 400 }); }
  if (typeof body.docupass !== "string" || !/^[A-Za-z0-9]{6,64}$/.test(body.docupass)) return NextResponse.json({ received: true });
  try {
    const { referrers, referrals } = await getReferralCollections();
    const diditSessionId = IDA_PREFIX + body.docupass;
    const referrer = await referrers.findOne({ diditSessionId });
    if (referrer) await reconcilePendingReferrer(referrer);
    else { const referral = await referrals.findOne({ diditSessionId }); if (referral) await reconcilePendingReferral(referral); }
    return NextResponse.json({ received: true });
  } catch (err) {
    console.error("referrals/webhook-ida failed:", err.message);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
}
