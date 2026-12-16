// app/api/cron/uptime/route.js
//
// GET /api/cron/uptime -- one uptime check per minute (src/lib/uptime.js). Same CRON_SECRET bearer pattern as the
// other cron routes; scheduled every minute in vercel.json.
import { NextResponse } from "next/server";
import { runUptimeCheck } from "../../../../lib/uptime.js";

import { isAuthorizedCron } from "@/lib/cronAuth";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request) {
  if (!isAuthorizedCron(request.headers.get("authorization"))) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  try { return NextResponse.json({ success: true, ...(await runUptimeCheck()) }); }
  catch (err) { console.error("cron/uptime failed:", err?.message); return NextResponse.json({ success: false, error: "The uptime check failed." }, { status: 500 }); }
}
