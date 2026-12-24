// app/api/orgs/storage/resources/[resourceId]/attach/route.js
// POST { orgId, attachedTo } -> a reservation/lock, not a physical block-device
// mount -- see storageResources.js's own module header.

import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../../../../lib/orgs.js";
import { attachVolume } from "../../../../../../../lib/storageResources.js";
import { badInput } from "../../../../../../../lib/badInput.js";

export async function POST(req, { params }) {
  params = await params; // Next.js 15: params is a Promise (SQA 17 Nov 2026)
  try {
    const { resourceId } = await params;
    const body = (await req.json().catch(() => ({}))) ?? {};
    const { orgId, attachedTo } = body;
    if (!orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });

    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const result = await attachVolume({ orgId, resourceId, attachedTo, membership: auth.membership, actorEmail: auth.session.email });
    if (result.error) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result);
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/storage/resources/[resourceId]/attach POST failed:", err);
    return NextResponse.json({ error: "Could not attach volume." }, { status: 500 });
  }
}
