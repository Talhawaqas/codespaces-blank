// GET  /api/orgs/rds/instances/:instanceId/replicas?orgId=[&view=metrics]  -- primary + read replicas, or live metrics
// POST /api/orgs/rds/instances/:instanceId/replicas  { orgId, action: "create"|"remove"|"failover"|"failback", region?, identifier?, force?, preferRegion? }
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../../../../lib/orgs.js";
import { listReplicas, createReplica, removeReplica, failoverReads, failbackReads, instanceMetrics } from "../../../../../../../lib/rds/instances.js";
import { badInput } from "../../../../../../../lib/badInput.js";

export const dynamic = "force-dynamic";
const out = (r) => (r.error ? NextResponse.json({ error: r.error }, { status: r.status || 400 }) : NextResponse.json(r));

export async function GET(req, ctx) {
  try {
    const { instanceId } = await ctx.params;
    const url = new URL(req.url); const orgId = url.searchParams.get("orgId");
    if (!orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });
    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId); if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
    return out(url.searchParams.get("view") === "metrics" ? await instanceMetrics({ orgId, instanceId }) : await listReplicas({ orgId, instanceId }));
  } catch (err) { const bad = badInput(err); if (bad) return bad; console.error("rds replicas read failed:", err?.message); return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 }); }
}

export async function POST(req, ctx) {
  try {
    const { instanceId } = await ctx.params;
    const { orgId, action, region, identifier, force, preferRegion } = ((await req.json()) ?? {});
    if (!orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });
    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId); if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const base = { orgId, membership: auth.membership, actorEmail: auth.session.email, instanceId };
    if (action === "create") return out(await createReplica({ ...base, region }));
    if (action === "remove") return out(await removeReplica({ ...base, identifier }));
    if (action === "failover") return out(await failoverReads({ ...base, force: force === true, preferRegion }));
    if (action === "failback") return out(await failbackReads(base));
    return NextResponse.json({ error: "action must be create, remove, failover or failback." }, { status: 400 });
  } catch (err) { const bad = badInput(err); if (bad) return bad; console.error("rds replicas action failed:", err?.message); return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 }); }
}
