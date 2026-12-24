// app/api/orgs/storage/snapshots/[snapshotId]/clone/route.js
// POST { orgId, name? } -> a new storage resource filled from the snapshot. Fast (by reference to the stored pieces)
// wherever possible; see storageSnapshots.js cloneSnapshot.
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../../../../lib/orgs.js";
import { cloneSnapshot } from "../../../../../../../lib/storageSnapshots.js";
import { badInput } from "../../../../../../../lib/badInput.js";

export async function POST(req, { params }) {
  try {
    const { snapshotId } = await params;
    const body = (await req.json().catch(() => ({}))) ?? {};
    if (!body.orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });
    await ensureOrgIndexes();
    const auth = await requireMembership(req, body.orgId);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const result = await cloneSnapshot({ orgId: body.orgId, snapshotId, name: typeof body.name === "string" ? body.name.slice(0, 60) : undefined, membership: auth.membership, actorEmail: auth.session.email });
    if (result.error) return NextResponse.json({ error: result.error }, { status: result.status || 400 });
    return NextResponse.json(result);
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/storage/snapshots/[snapshotId]/clone POST failed:", err);
    return NextResponse.json({ error: "Could not clone the snapshot." }, { status: 500 });
  }
}
