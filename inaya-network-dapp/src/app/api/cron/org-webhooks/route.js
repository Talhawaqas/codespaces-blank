// GET /api/cron/org-webhooks -- delivery worker for the organization webhook registry (CRON_SECRET bearer, like the other cron routes).
import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cronAuth";
import { processDeliveries } from "../../../../lib/webhooks/registry.js";
import { withJobRun, pruneEmptyRuns } from "../../../../lib/jobs/run.js";
export const dynamic = "force-dynamic";
export async function GET(request) {
  if (!isAuthorizedCron(request.headers.get("authorization"))) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  try {
    // dropEmpty: a run that had nothing to deliver leaves no record (it runs every minute). pruneEmptyRuns clears the old ones
    // in batches, so the backlog goes without anyone writing to the database by hand (founder decision, 28 Dec 2026).
    const r = await withJobRun({ name: "org-webhooks", dropEmpty: true, staleSeconds: 600, retries: 1, fn: () => processDeliveries({ limit: 50 }) });
    await pruneEmptyRuns({ name: "org-webhooks" }).catch((err) => console.error("cron/org-webhooks prune failed:", err?.message));
    return NextResponse.json({ success: r.status !== "failed", job: r.status, ...(r.result || {}) }, { status: r.status === "failed" ? 500 : 200 });
  } catch (err) { console.error("cron/org-webhooks failed:", err); return NextResponse.json({ success: false, error: "Worker failed." }, { status: 500 }); }
}
