// app/api/admin/free-plan-transition/campaign/route.js -- Free-plan transition campaign controls (SOW Phase C). Admin only.
//   GET ?stage=s1..s4 -> dry run: count, by segment, exclusions, sample of 20, previews of every variant, campaign state
//   POST { action: "approve", stage, expectedCount } | { action: "send", stage, limit } | { action: "pause" | "resume" }
//        | { action: "suppress", orgId, reason }
// Nothing sends unless the stage is approved with the exact current count, the policy sentence is set, and not paused.
import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "../../../../../lib/admin-auth";
import { dryRun, approveStage, sendBatch, setPaused, suppressCompany, STAGES } from "../../../../../lib/freePlanCampaign.js";
import { adminActorName } from "../../../../../lib/licensing/config.js";
import { badInput } from "../../../../../lib/badInput.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const stage = new URL(req.url).searchParams.get("stage") || "s1";
  try {
    const d = await dryRun({ stage });
    if (d.error) return NextResponse.json(d, { status: d.status });
    const { recipients, ...rest } = d; // the full list stays server-side; the sample is enough to review
    return NextResponse.json({ ...rest, stages: STAGES }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("free-plan campaign dry run failed:", err?.message);
    return NextResponse.json({ error: "Could not run the dry run." }, { status: 500 });
  }
}

export async function POST(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  let b; try { b = ((await req.json()) ?? {}); } catch { return NextResponse.json({ error: "Body must be JSON." }, { status: 400 }); }
  const actor = adminActorName();
  let r;
  if (b.action === "approve") r = await approveStage({ stage: b.stage, expectedCount: b.expectedCount, actor });
  else if (b.action === "send") r = await sendBatch({ stage: b.stage, limit: Number(b.limit) || 10, actor });
  else if (b.action === "pause" || b.action === "resume") r = await setPaused({ paused: b.action === "pause", actor });
  else if (b.action === "suppress" && /^[a-f0-9]{24}$/i.test(String(b.orgId || ""))) r = await suppressCompany({ orgId: b.orgId, reason: b.reason, actor });
  else r = { error: "Unknown action.", status: 400 };
  return NextResponse.json(r, { status: r.status || 200 });
}
