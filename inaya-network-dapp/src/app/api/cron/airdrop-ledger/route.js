// GET /api/cron/airdrop-ledger: adds new uploads to the permanent reward record (src/lib/airdropLedger.js). Hourly.
import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cronAuth";
import { catchUpLedger } from "../../../../lib/airdropLedger.js";
import { holdBotGroups } from "../../../../lib/rewardRules.js";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request) {
  if (!isAuthorizedCron(request.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const result = { ...(await catchUpLedger()), ...(await holdBotGroups()) };
    console.log(`[airdrop-ledger] ${JSON.stringify(result)}`);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error("cron/airdrop-ledger failed:", err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}
