// app/api/activity/ping/route.js
//
// POST /api/activity/ping — public, {surface, identityId}. Fire-and-forget
// from every client (dApp, Business Workspace, mobile) — same "never
// break the UI over a logging hiccup" policy as Learn's analytics route.

import { NextResponse } from "next/server";
import { validateActivityPingInput, recordActivityPing, isPersonVisit } from "../../../../lib/activity.js";
import { getSession, getRawSessionToken } from "../../../../lib/orgs.js";
import { badInput } from "../../../../lib/badInput.js";

export const dynamic = "force-dynamic";

export async function POST(req) {
  try {
    const body = ((await req.json()) ?? {});

    let clean;
    try {
      clean = validateActivityPingInput(body);
    } catch (validationErr) {
      return NextResponse.json({ error: validationErr.message }, { status: 400 });
    }

    if (clean.surface === "dapp" && !isPersonVisit(req.headers, body)) return NextResponse.json({ recorded: false });
    if (clean.surface === "business") {
      const session = await getSession(getRawSessionToken(req)); // the server's own record, never the address the caller typed
      if (!session?.email) return NextResponse.json({ recorded: false });
      clean.identityId = session.email;
    }

    await recordActivityPing(clean);
    return NextResponse.json({ recorded: true });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("activity/ping failed:", err);
    return NextResponse.json({ recorded: false });
  }
}
