// The upload box on the Sovereign Vault: every missing step at once, and a short reason when an upload fails.
import test from "node:test";
import assert from "node:assert/strict";
import { missingForUpload, uploadFailureReason } from "../src/lib/uploadChecklist.js";

const ready = { connected: true, signedUp: true, trackingId: "A-1", passkey: "secret", overSize: false };
test("nothing is listed when the upload can start", () => assert.deepEqual(missingForUpload(ready), []));
test("each missing step adds its own line, and all of them show together", () => {
  for (const change of [{ connected: false }, { signedUp: false }, { trackingId: "" }, { passkey: "" }, { overSize: true }, { humanCheck: true }]) {
    assert.equal(missingForUpload({ ...ready, ...change }).length, 1);
  }
  assert.equal(missingForUpload({ connected: false, signedUp: false, trackingId: "", passkey: "", overSize: true, humanCheck: true }).length, 6);
});
test("a failure reason is one short line", () => {
  assert.equal(uploadFailureReason({ shortMessage: "user rejected action", message: "user rejected action (action=...)" }), "user rejected action");
  assert.equal(uploadFailureReason({ reason: "Paused" }), "Paused");
  assert.ok(uploadFailureReason(new Error("x".repeat(5000))).length <= 201);
  assert.equal(uploadFailureReason(undefined), "Unknown error");
});
