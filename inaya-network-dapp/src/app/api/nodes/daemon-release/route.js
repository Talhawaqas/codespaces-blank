// app/api/nodes/daemon-release/route.js
//
// GET /api/nodes/daemon-release -- public. The node daemon (custody-sdk packages/node-daemon/src/autoUpdate.js) asks
// this once a day which version is approved, and installs it from npm only if it is newer (same first number) and npm
// really has that exact version. Approving a new version = change APPROVED_DAEMON_VERSION in lib/daemonRelease.js (or set the
// NODE_DAEMON_APPROVED_VERSION environment variable) after that version is published and tested.
// Holds no secrets and writes nothing, so it needs no session.
import { NextResponse } from "next/server";
import { approvedVersion } from "../../../../lib/daemonRelease.js";

export const dynamic = "force-dynamic";
export async function GET() {
  return NextResponse.json(
    { package: "@inaya-network/node-daemon", version: approvedVersion() },
    { headers: { "Cache-Control": "public, max-age=300" } },
  );
}
