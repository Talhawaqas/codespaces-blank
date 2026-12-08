// GET /api/calendar-sync/callback -- Google / Microsoft send the person back here after they allow calendar access.
// The single-use state ties the answer to the person who started it; nothing else is trusted from the query.
import { NextResponse } from "next/server";
import { completeConnect } from "../../../../lib/engagement/calendarSync.js";

export const dynamic = "force-dynamic";
export async function GET(req) {
  const q = new URL(req.url).searchParams;
  const back = (r) => NextResponse.redirect(new URL(`/business?view=appointments&tab=availability&calendarSync=${r.error ? "error" : "connected"}${r.error ? `&why=${encodeURIComponent(r.error.slice(0, 160))}` : ""}`, req.url));
  try { return back(await completeConnect({ state: q.get("state"), code: q.get("code"), error: q.get("error") })); }
  catch (e) { console.error("calendar sync callback failed:", e.message); return back({ error: "Something went wrong. Please try again." }); }
}
