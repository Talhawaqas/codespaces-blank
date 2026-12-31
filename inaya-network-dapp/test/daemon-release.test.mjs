import { test } from "node:test";
import assert from "node:assert/strict";
import { GET } from "../src/app/api/nodes/daemon-release/route.js";
import { approvedVersion, isOutdatedDaemon, APPROVED_DAEMON_VERSION } from "../src/lib/daemonRelease.js";

test("daemon-release returns the approved version; bad override falls back", async () => {
  const r = await GET(); const j = await r.json();
  assert.equal(j.version, APPROVED_DAEMON_VERSION);
  assert.equal(approvedVersion({ NODE_DAEMON_APPROVED_VERSION: "0.3.1" }), "0.3.1");
  assert.equal(approvedVersion({ NODE_DAEMON_APPROVED_VERSION: "latest; rm" }), APPROVED_DAEMON_VERSION);
});

test("only a node that reports an older version is told to update", () => {
  for (const v of ["0.1.0", "0.1.3", "0.1.3-desktop.0.1.0"]) assert.equal(isOutdatedDaemon(v, "0.2.0"), true, v);
  for (const v of ["0.2.0", "0.2.0-desktop.0.2.0", "0.10.0", "1.0.0", null, "", "aa-vault-heartbeat-1.0", "0.1", "0.1.3.4"]) assert.equal(isOutdatedDaemon(v, "0.2.0"), false, String(v));
});
