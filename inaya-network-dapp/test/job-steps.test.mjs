import test from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { runSteps } from "../src/lib/jobs/steps.js";
import { withJobRun } from "../src/lib/jobs/run.js";
import { getOrgCollections } from "../src/lib/orgs.js";

test("a failed step doesn't stop the others", async () => {
  const r = await runSteps([["a", async () => 1], ["b", async () => { throw new Error("mail server silent"); }], ["c", async () => 3]]);
  assert.deepEqual(r, { a: 1, b: { error: "mail server silent" }, c: 3 });
});
test("when the time is used up, the rest waits for the next pass", async () => {
  let t = 0; const ran = [];
  const r = await runSteps([["a", async () => { t += 40000; ran.push("a"); }], ["b", async () => { ran.push("b"); }]], { now: () => t });
  assert.deepEqual(ran, ["a"]); assert.deepEqual(r.b, { skipped: "next pass" });
});
test("a mail server that never answers is given up on", async (t) => {
  const old = process.env.HOSTINGER_MAIL_API_TOKEN; process.env.HOSTINGER_MAIL_API_TOKEN = "test"; let signal = null;
  t.mock.method(globalThis, "fetch", (_u, o) => { signal = o.signal; return Promise.reject(new Error("stop")); });
  try { const { fileActivationRequests } = await import("../src/lib/mailboxFiling.js"); await assert.rejects(() => fileActivationRequests(), /stop/); }
  finally { if (old === undefined) delete process.env.HOSTINGER_MAIL_API_TOKEN; else process.env.HOSTINGER_MAIL_API_TOKEN = old; }
  assert.ok(signal instanceof AbortSignal, "the request has a time limit");
});
test("a run that was cut off is replaced after two minutes, not fifteen", async () => {
  const { db } = await getOrgCollections(); const c = db.collection("job_runs"); const name = `steps-test-${Date.now()}`; const at = (s) => new Date(Date.now() - s * 1000).toISOString();
  const dead = (s) => c.insertOne({ _id: new ObjectId(), name, orgId: null, status: "running", startedAt: at(s), heartbeatAt: at(s), attempts: 1, leaseKey: `${name}:platform` });
  await withJobRun({ name, retries: 0, fn: async () => 1 }); // creates the indexes
  await dead(60); assert.equal((await withJobRun({ name, retries: 0, staleSeconds: 120, fn: async () => 1 })).status, "skipped");
  await c.deleteMany({ name, status: "running" });
  await dead(150); assert.equal((await withJobRun({ name, retries: 0, staleSeconds: 120, fn: async () => 1 })).status, "succeeded");
  await c.deleteMany({ name });
});
