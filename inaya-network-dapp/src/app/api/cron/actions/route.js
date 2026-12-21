// GET /api/cron/actions -- every 15 minutes (CRON_SECRET bearer token, like every cron). Action Inbox: looks at the records of
// companies that switched a workflow on, finishes interrupted actions and follows open ones to their outcome. Companies
// without FEATURE_ERX or with every workflow off are never read.
import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cronAuth";
import { scanAll } from "../../../../lib/erx/scan.js";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export async function GET(request) {
  if (!isAuthorizedCron(request.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try { const r = await scanAll(); return NextResponse.json({ success: r.failed === 0, ...r }); }
  catch (err) { console.error("cron/actions failed:", err?.name || "error"); return NextResponse.json({ success: false, error: "Scan failed." }, { status: 500 }); }
}
