import { test } from "node:test";
import assert from "node:assert/strict";
import { GET } from "../src/app/api/nodes/daemon-release/route.js";
import { approvedVersion, APPROVED_DAEMON_VERSION } from "../src/lib/daemonRelease.js";

test("daemon-release returns the approved version; bad override falls back", async () => {
  const r = await GET(); const j = await r.json();
  assert.equal(j.version, APPROVED_DAEMON_VERSION);
  assert.equal(approvedVersion({ NODE_DAEMON_APPROVED_VERSION: "0.3.1" }), "0.3.1");
  assert.equal(approvedVersion({ NODE_DAEMON_APPROVED_VERSION: "latest; rm" }), APPROVED_DAEMON_VERSION);
});
