// The upload box on the Sovereign Vault: every missing step at once, and a short reason when an upload fails.
import test from "node:test";
import assert from "node:assert/strict";
import { missingForUpload, missingFeeToken, uploadFailureReason } from "../src/lib/uploadChecklist.js";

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

const E = 10n ** 18n;
test("an upload is stopped with the approved line when the wallet lacks the fee token", () => {
  assert.equal(missingFeeToken([{ label: "$INAYA", needed: E / 2n, balance: E / 10n }]),
    "You need 0.5 $INAYA for this upload, but your wallet has 0.1. Get free test tokens from the Faucet, then try again.");
  assert.equal(missingFeeToken([{ label: "Mock USDT", needed: 5902500001n, balance: 0n }]),
    "You need 0.000000005903 Mock USDT for this upload, but your wallet has 0. Get free test tokens from the Faucet, then try again.");
  assert.match(missingFeeToken([{ label: "Mock USDT", needed: 1234567n * E, balance: 123456789n * E / 100000n }]), /need 1234567 Mock USDT.* has 1234\.5678\./);
});
test("enough tokens, or a token with no fee, never stops an upload", () => {
  assert.equal(missingFeeToken([{ label: "Mock USDT", needed: 10n, balance: 10n }, { label: "$INAYA", needed: 0n, balance: 0n }]), "");
  assert.match(missingFeeToken([{ label: "Mock USDT", needed: 10n, balance: 10n }, { label: "$INAYA", needed: 2n, balance: 1n }]), /\$INAYA/);
});
