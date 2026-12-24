// app/api/admin/free-plan-transition/route.js -- Free-plan transition report (SOW Phase A/B/F). Admin session only.
//   GET ?since=YYYY-MM-DD[&format=csv]  -> live, company-level eligibility + segment report (read-only)
//   POST { orgId, exempt: true|false, reason, until? } -> mark / clear a company as exempt (audited); until=YYYY-MM-DD makes it an extension to the end of that day (PKT)
//   POST { action: "non_conversion", orgId, reason, note? } -> record why a company did not pay (audited)
import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "../../../../lib/admin-auth";
import { buildTransitionReport, reportCsv, setTransitionExempt, recordNonConversion, NON_CONVERSION_REASONS } from "../../../../lib/freePlanTransition.js";
import { adminActorName } from "../../../../lib/licensing/config.js";
import { badInput } from "../../../../lib/badInput.js";

export const dynamic = "force-dynamic";

export async function GET(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    const url = new URL(req.url);
    const since = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("since") || "") ? url.searchParams.get("since") : null;
    const report = await buildTransitionReport({ since });
    if (url.searchParams.get("format") === "csv") {
      return new NextResponse(reportCsv(report), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="free-plan-transition-${report.generatedAt.slice(0, 10)}.csv"`, "Cache-Control": "no-store" } });
    }
    return NextResponse.json(report, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("admin/free-plan-transition GET failed:", err?.message);
    return NextResponse.json({ error: "Could not build the report." }, { status: 500 });
  }
}

export async function POST(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  let body; try { body = ((await req.json()) ?? {}); } catch { return NextResponse.json({ error: "Body must be JSON." }, { status: 400 }); }
  if (!/^[a-f0-9]{24}$/i.test(String(body?.orgId || ""))) return NextResponse.json({ error: "orgId is required." }, { status: 400 });
  const r = body.action === "non_conversion"
    ? await recordNonConversion({ orgId: body.orgId, reason: body.reason, note: body.note, actor: adminActorName() })
    : await setTransitionExempt({ orgId: body.orgId, exempt: !!body.exempt, reason: body.reason, until: body.until || null, actor: adminActorName() });
  return NextResponse.json(r, { status: r.status || 200 });
}
