// app/api/orgs/escrow/[escrowId]/milestones/[milestoneIndex]/confirm/route.js
// POST { orgId } -- marks the milestone delivered/confirmed. This alone
// never releases funds -- see propose-release for the actual, approval-
// gated release path.

import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership, canAccessEscrow } from "../../../../../../../../lib/orgs.js";
import { confirmMilestone } from "../../../../../../../../lib/escrow-workflow.js";
import { badInput } from "../../../../../../../../lib/badInput.js";

export async function POST(req, { params }) {
  params = await params; // Next.js 15: params is a Promise (SQA 17 Nov 2026)
  try {
    const { escrowId, milestoneIndex } = params;
    const { orgId } = ((await req.json()) ?? {});
    if (!orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });

    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
    if (!canAccessEscrow(auth.membership)) return NextResponse.json({ error: "You don't have escrow access." }, { status: 403 });

    const result = await confirmMilestone({ orgId, escrowId, milestoneIndex: Number(milestoneIndex), actorEmail: auth.session.email });
    if (result.error) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ status: result.escrow.status });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/escrow milestone confirm POST failed:", err);
    return NextResponse.json({ error: "Could not confirm the milestone." }, { status: 500 });
  }
}
