// app/api/cron/founders-journey/route.js -- nightly encrypted backup of the founder archive and the 90-day purge of
// withdrawn sources. Does nothing while FEATURE_FOUNDERS_JOURNEY is off. Same CRON_SECRET pattern as the other crons.
import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cronAuth";
import { featureOn } from "../../../../lib/foundersJourney/access.js";
import { purgeWithdrawn } from "../../../../lib/foundersJourney/archive.js";
import { runBackup } from "../../../../lib/foundersJourney/backup.js";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request) {
  if (!isAuthorizedCron(request.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!featureOn()) return NextResponse.json({ skipped: "feature off" });
  const out = {};
  try { out.purge = await purgeWithdrawn({}); } catch (e) { out.purgeError = String(e?.message || "").slice(0, 120); }
  try { const b = await runBackup(); out.backup = { key: b.key, bytes: b.bytes }; } catch (e) { out.backupError = String(e?.message || "").slice(0, 120); }
  const failedAny = out.purgeError || out.backupError;
  return NextResponse.json(out, { status: failedAny ? 500 : 200 });
}
