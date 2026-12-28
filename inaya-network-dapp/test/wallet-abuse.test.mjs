// test/wallet-abuse.test.mjs
//
// Bot protection for the dApp (founder decision, 28 Dec 2026): block list for wallets and IPs, automatic block when a
// wallet saves files faster than a person, Cloudflare Turnstile check on the faucet, 100 MB testnet storage, empty
// job runs not kept, demo companies never restricted. Test database only.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "../src/lib/mongodb.js";
import * as A from "../src/lib/walletAbuse.js";
import { withJobRun, pruneEmptyRuns, isEmptyResult } from "../src/lib/jobs/run.js";
import { classifyCompany } from "../src/lib/freePlanTransition.js";

const RUN = randomUUID().slice(0, 8);
const wallet = () => "0x" + randomBytes(20).toString("hex");
const ip = () => `10.${randomBytes(1)[0]}.${randomBytes(1)[0]}.${randomBytes(1)[0]}`;
const jobName = `test-empty-${RUN}`;
const db = async () => (await connectToDatabase()).db;

after(async () => {
  const d = await db();
  await d.collection("calendar_records").deleteMany({ kind: A.KIND, reason: { $regex: RUN } });
  await d.collection("calendar_records").deleteMany({ kind: A.KIND, by: `test-${RUN}` });
  await d.collection("job_runs").deleteMany({ name: jobName });
});

test("a blocked wallet is found, case does not matter, and unblocking frees it", async () => {
  const w = wallet();
  assert.equal(await A.findBlock({ wallet: w }), null);
  await A.blockTarget({ wallet: w.toUpperCase().replace("0X", "0x"), reason: `test ${RUN}`, by: `test-${RUN}` });
  assert.ok(await A.findBlock({ wallet: w }));
  assert.ok((await A.listBlocks()).some((b) => b.wallet === w));
  assert.equal(await A.unblockTarget({ wallet: w, by: `test-${RUN}` }), true);
  assert.equal(await A.findBlock({ wallet: w }), null);
});

test("an IP block covers any wallet from that IP, and stops counting once it expires", async () => {
  const i = ip(); const j = ip();
  await A.blockTarget({ ip: i, reason: `test ${RUN}`, by: `test-${RUN}`, until: new Date(Date.now() + 60_000) });
  assert.ok(await A.findBlock({ wallet: wallet(), ip: i }));
  await A.blockTarget({ ip: j, reason: `test ${RUN}`, by: `test-${RUN}`, until: new Date(Date.now() - 1000) });
  assert.equal(await A.findBlock({ wallet: wallet(), ip: j }), null);
  assert.equal(await A.findBlock({ ip: "unknown" }), null, "an unknown IP never matches");
});

test("a wallet saving files like the bots (30 in a row) is blocked automatically after 20, with its IP", async () => {
  const w = wallet(); const i = ip();
  for (let n = 0; n < A.FILE_BURST.max; n++) assert.equal(await A.noteFileSave({ wallet: w, ip: i }), null, `file ${n + 1} is allowed`);
  const blocked = await A.noteFileSave({ wallet: w, ip: i });
  assert.ok(blocked, "file 21 triggers the block");
  assert.ok(await A.findBlock({ wallet: w }));
  const viaIp = await A.findBlock({ wallet: wallet(), ip: i });
  assert.ok(viaIp, "a fresh wallet from the same IP is blocked too");
  const d = await db();
  await d.collection("calendar_records").updateMany({ kind: A.KIND, $or: [{ wallet: w }, { ip: i }] }, { $set: { by: `test-${RUN}` } });
});

test("a person saving a few files is never blocked", async () => {
  const w = wallet();
  for (let n = 0; n < 5; n++) assert.equal(await A.noteFileSave({ wallet: w, ip: ip() }), null);
  assert.equal(await A.findBlock({ wallet: w }), null);
});

test("Turnstile: skipped without a secret; with one, only a successful answer passes", async () => {
  const saved = process.env.TURNSTILE_SECRET_KEY;
  try {
    delete process.env.TURNSTILE_SECRET_KEY;
    assert.deepEqual(await A.verifyTurnstile("", "1.2.3.4"), { ok: true, skipped: true });
    process.env.TURNSTILE_SECRET_KEY = "dummy-test-secret";
    let sent = null;
    const ok = async (url, init) => { sent = { url, body: String(init.body) }; return { json: async () => ({ success: true }) }; };
    const no = async () => ({ json: async () => ({ success: false, "error-codes": ["invalid-input-response"] }) });
    const down = async () => { throw new Error("network"); };
    assert.equal((await A.verifyTurnstile("", "1.2.3.4", { fetchImpl: ok })).ok, false, "no answer, no tokens");
    assert.equal((await A.verifyTurnstile("x".repeat(2049), "1.2.3.4", { fetchImpl: ok })).ok, false, "over-long answer refused");
    assert.equal((await A.verifyTurnstile("good", "1.2.3.4", { fetchImpl: ok })).ok, true);
    assert.equal(sent.url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
    assert.match(sent.body, /response=good/); assert.match(sent.body, /remoteip=1\.2\.3\.4/);
    assert.equal((await A.verifyTurnstile("bad", "1.2.3.4", { fetchImpl: no })).ok, false);
    assert.equal((await A.verifyTurnstile("any", "1.2.3.4", { fetchImpl: down })).ok, false, "fails closed when Cloudflare is unreachable");
  } finally {
    if (saved === undefined) delete process.env.TURNSTILE_SECRET_KEY; else process.env.TURNSTILE_SECRET_KEY = saved;
  }
});

test("testnet storage is 100 MB", () => {
  assert.equal(A.TESTNET_STORAGE_BYTES, 104857600);
  assert.equal(A.TESTNET_TIER, "Testnet 100 MB");
});

test("job runs that found nothing to do leave no record; runs that did work, or failed, are kept", async () => {
  assert.equal(isEmptyResult({ delivered: 0, failed: 0, dead: 0 }), true);
  assert.equal(isEmptyResult({ delivered: 1, failed: 0, dead: 0 }), false);
  assert.equal(isEmptyResult({}), false); assert.equal(isEmptyResult(null), false);
  const d = await db();
  const empty = await withJobRun({ name: jobName, dropEmpty: true, fn: async () => ({ delivered: 0, failed: 0, dead: 0 }) });
  assert.equal(empty.dropped, true);
  const busy = await withJobRun({ name: jobName, dropEmpty: true, fn: async () => ({ delivered: 2, failed: 0, dead: 0 }) });
  assert.equal(busy.status, "succeeded");
  assert.equal(await d.collection("job_runs").countDocuments({ name: jobName }), 1, "only the run that did work is stored");
});

test("old empty runs are pruned in batches; failed runs and runs that did work stay", async () => {
  const d = await db(); const old = new Date(Date.now() - 3 * 3600_000).toISOString(); const recent = new Date().toISOString();
  const base = { name: jobName, orgId: null, attempts: 1, error: null };
  await d.collection("job_runs").insertMany([
    ...Array.from({ length: 7 }, () => ({ _id: new ObjectId(), ...base, status: "succeeded", startedAt: old, result: { delivered: 0, failed: 0, dead: 0 } })),
    { _id: new ObjectId(), ...base, status: "succeeded", startedAt: recent, result: { delivered: 0, failed: 0, dead: 0 } },
    { _id: new ObjectId(), ...base, status: "succeeded", startedAt: old, result: { delivered: 0, failed: 1, dead: 0 } },
    { _id: new ObjectId(), ...base, status: "failed", startedAt: old, error: "x" },
  ]);
  assert.equal(await pruneEmptyRuns({ name: jobName, batch: 5 }), 5);
  assert.equal(await pruneEmptyRuns({ name: jobName, batch: 5 }), 2);
  assert.equal(await pruneEmptyRuns({ name: jobName, batch: 5 }), 0);
  const left = await d.collection("job_runs").find({ name: jobName }).toArray();
  assert.equal(left.filter((r) => r.status === "failed").length, 1);
  assert.ok(left.some((r) => r.result?.failed === 1), "a run that had a failure is kept");
  assert.ok(left.some((r) => r.startedAt === recent), "the last hour is kept");
});

test("sales demo companies are never restricted when free access ends", () => {
  const c = classifyCompany({ org: { _id: new ObjectId(), ownerEmail: "rep@fixture-shop.co", plan: null, demoPresenter: "rep@fixture-shop.co" } });
  assert.equal(c.category, "internal");
  assert.deepEqual(c.reasons, ["demo_company"]);
});
