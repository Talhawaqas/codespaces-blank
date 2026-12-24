// /api/orgs/setup-checklist -- Launch Readiness SOW 1.3 (src/lib/setupChecklist.js). Owner/admin only.
//   GET  ?orgId=..                                   -> steps worked out from the company's real data
//   POST { orgId, action: skip|unskip|hide|show, key? } -> mark a step not needed, or hide/show the checklist
import { NextResponse } from "next/server";
import { requireMembership } from "../../../../lib/orgs.js";
import { getSetupChecklist, updateSetupChecklist } from "../../../../lib/setupChecklist.js";

export const dynamic = "force-dynamic";
const out = (r) => NextResponse.json(r, { status: r?.error ? r.status || 400 : 200 });

export async function GET(req) {
  const orgId = new URL(req.url).searchParams.get("orgId");
  if (!orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });
  const auth = await requireMembership(req, orgId);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
  return out(await getSetupChecklist({ orgId, membership: auth.membership }));
}

export async function POST(req) {
  let body; try { body = (await req.json()) ?? {}; } catch { return NextResponse.json({ error: "Send JSON." }, { status: 400 }); }
  const { orgId, action, key } = body || {};
  if (!orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });
  const auth = await requireMembership(req, orgId);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
  return out(await updateSetupChecklist({ orgId, membership: auth.membership, action, key }));
}
