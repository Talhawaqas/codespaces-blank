// app/api/status/route.js -- GET: public service status (see lib/publicStatus.js). No auth; states and founder-written notes only.
import { NextResponse } from "next/server";
import { getPublicStatus } from "../../../lib/publicStatus.js";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(await getPublicStatus(), { headers: { "Cache-Control": "public, max-age=30" } });
  } catch {
    return NextResponse.json({ overall: "degraded", areas: [], notes: [], checkedAt: new Date().toISOString() }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
