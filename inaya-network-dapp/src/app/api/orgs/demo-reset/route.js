// /api/orgs/demo-reset -- a presenter resets their OWN demo copy to the starting data (S5: simultaneous demos).
//   POST { orgId } -> empties that demo copy and loads the starting data again. Refused for any non-demo company and
//   for anyone who is not a presenter of that copy.
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../lib/orgs.js";
import { presenterReset } from "../../../../lib/demoCompany.js";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req) {
  let b; try { b = (await req.json()) ?? {}; } catch { return NextResponse.json({ error: "Send JSON." }, { status: 400 }); }
  await ensureOrgIndexes();
  const auth = await requireMembership(req, b?.orgId);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const r = await presenterReset({ orgId: b.orgId, email: auth.session.email });
  return NextResponse.json(r, { status: r.error ? r.status || 400 : 200, headers: { "Cache-Control": "no-store" } });
}
