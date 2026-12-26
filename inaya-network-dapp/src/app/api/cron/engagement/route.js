// app/api/cron/engagement/route.js
//
// GET /api/cron/engagement -- Appointments & Campaigns worker: appointment reminders (email + SMS) and post-meeting
// prompts, calendar-import refresh, scheduled/recurring campaign delivery, follow-up sequence emails.
// Same CRON_SECRET bearer pattern as the other cron routes; scheduled every 5 minutes in vercel.json.
import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cronAuth";
import { withJobRun } from "../../../../lib/jobs/run.js";
import { runSteps } from "../../../../lib/jobs/steps.js";
import { processDueReminders } from "../../../../lib/engagement/reminders.js";
import { syncDueImports } from "../../../../lib/engagement/feeds.js";
import { processCampaigns } from "../../../../lib/engagement/sender.js";
import { processDueEnrollments } from "../../../../lib/engagement/sequences.js";
import { processReservationReminders } from "../../../../lib/hospitality/reservations.js";
import { processOverdueChecklists } from "../../../../lib/hospitality/operations.js";
// Safety net for package activation requests that arrived after the request route stopped retrying.
import { fileActivationRequests } from "../../../../lib/mailboxFiling.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request) {
  if (!isAuthorizedCron(request.headers.get("authorization"))) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  try {
    const r = await withJobRun({
      // The platform stops this function after 60 seconds, so a run that is silent for 2 minutes is dead: the next pass takes over.
      name: "engagement", retries: 0, staleSeconds: 120,
      fn: async () => {
        return runSteps([["reminders", () => processDueReminders()], ["campaigns", () => processCampaigns()], ["sequences", () => processDueEnrollments()], ["calendarSync", () => import("../../../../lib/engagement/calendarSync.js").then((m) => m.syncDueCalendars())], ["calendarImports", () => syncDueImports()], ["reservationReminders", () => processReservationReminders()], ["overdueChecklists", () => processOverdueChecklists()], ["activationRequestFiling", () => fileActivationRequests()]], { label: "cron/engagement" });
      },
    });
    return NextResponse.json({ success: r.status !== "failed", ...r });
  } catch (err) {
    console.error("cron/engagement failed:", err);
    return NextResponse.json({ success: false, error: "The engagement pass failed." }, { status: 500 });
  }
}
