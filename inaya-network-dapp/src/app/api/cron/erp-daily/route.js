// cron: the daily work of the ERP modules for every company (reminders, depreciation notices, recurring invoices, report emails, bank
// connections, warehouse exports) and the public sanctions lists. It runs twice, so companies left over by the first run get theirs too.
import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cronAuth";
import { withJobRun } from "../../../../lib/jobs/run.js";
import { runErpDaily } from "../../../../lib/erp/index.js";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export async function GET(request) {
  if (!isAuthorizedCron(request.headers.get("authorization"))) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  try { const r = await withJobRun({ name: "erp-daily", staleSeconds: 600, retries: 0, fn: () => runErpDaily() }); return NextResponse.json({ success: r.status !== "failed", job: r.status, ...(r.result || {}) }, { status: r.status === "failed" ? 500 : 200 }); } catch (err) { console.error("cron/erp-daily failed:", err?.message); return NextResponse.json({ success: false, error: "The daily work failed." }, { status: 500 }); }
}
