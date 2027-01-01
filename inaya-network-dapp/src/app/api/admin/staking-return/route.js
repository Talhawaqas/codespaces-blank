// Admin only. GET: the founder wallet's staking reward. POST { confirm: "RETURN" }: claims it and puts all of it back in the pool.
import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "../../../../lib/admin-auth";
import { adminActorName } from "../../../../lib/licensing/config.js";
import { returnStatus, returnFounderReward } from "../../../../lib/stakingReturn.js";

export const dynamic = "force-dynamic";
export const maxDuration = 180;
const H = { "Cache-Control": "no-store" };
// Our own sentences reach the screen; a library error could carry a raw transaction or a server address, so it does not.
const safe = (err) => (!err?.code && String(err?.message || "").length < 160 ? err.message : "The testnet did not answer as expected. Nothing is lost: press again in a minute to continue.");

export async function GET(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try { return NextResponse.json(await returnStatus(), { headers: H }); }
  catch (err) { console.error("staking-return status:", err?.code || err?.name); return NextResponse.json({ error: safe(err) }, { status: 502, headers: H }); }
}

export async function POST(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const body = (await req.json().catch(() => null)) ?? {};
  if (body.confirm !== "RETURN") return NextResponse.json({ error: "Not confirmed." }, { status: 400, headers: H });
  try { return NextResponse.json({ ok: true, ...(await returnFounderReward({ by: String(adminActorName(req) || "admin") })) }, { headers: H }); }
  catch (err) { console.error("staking-return:", err?.code || err?.name); return NextResponse.json({ error: safe(err) }, { status: 502, headers: H }); }
}
