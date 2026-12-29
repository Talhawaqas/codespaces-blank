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

// ---- Stronger bot block (29 Dec 2026) ----------------------------------------------------------------------------------

test("the bots' file pattern is recognised, and real files are not", () => {
  assert.equal(A.isBotFilePattern("sample-20.txt", 3960), true);
  assert.equal(A.isBotFilePattern("SAMPLE-1.TXT", 41), true);
  assert.equal(A.isBotFilePattern("sample-20.txt", 50_000), false);
  assert.equal(A.isBotFilePattern("sample.txt", 100), false);
  assert.equal(A.isBotFilePattern("report-2026.csv", 3960), false);
});

test("never-seen wallets are admitted up to the hourly cap, then refused as busy; known wallets always pass", async () => {
  const d = await db();
  const base = Date.now() + 10 * 365 * 24 * 3600 * 1000; // a clock far ahead, so live wallet_seen rows never count
  const ws = Array.from({ length: 4 }, wallet);
  try {
    for (const w of ws.slice(0, 3)) assert.deepEqual(await A.admitWallet(w, { now: base, perHour: 3 }), { ok: true, isNew: true });
    assert.deepEqual(await A.admitWallet(ws[3], { now: base, perHour: 3 }), { ok: false, busy: true });
    assert.deepEqual(await A.admitWallet(ws[0], { now: base, perHour: 3 }), { ok: true, isNew: true }, "an admitted wallet is not refused later");
    assert.deepEqual(await A.admitWallet(ws[0], { now: base + A.NEW_WALLET_MS + 1, perHour: 3 }), { ok: true, isNew: false });
    assert.deepEqual(await A.admitWallet(ws[3], { now: base + 61 * 60 * 1000, perHour: 3 }), { ok: true, isNew: true }, "after an hour there is room again");
  } finally { await d.collection("calendar_records").deleteMany({ kind: A.SEEN_KIND, wallet: { $in: ws } }); }
});

test("a wallet with storage use older than a day counts as known, not new", async () => {
  const d = await db(); const w = wallet();
  await d.collection("user_subscriptions").insertOne({ walletAddress: w, lastReset: new Date(Date.now() - 3 * 24 * 3600 * 1000), testRun: RUN });
  try {
    assert.deepEqual(await A.admitWallet(w, { perHour: 0 }), { ok: true, isNew: false }, "known even when the hourly cap is full");
  } finally {
    await d.collection("user_subscriptions").deleteMany({ walletAddress: w });
    await d.collection("calendar_records").deleteMany({ kind: A.SEEN_KIND, wallet: w });
  }
});

test("the daily human check: required only when Turnstile is configured, and lasts 24 hours", async () => {
  const d = await db(); const w = wallet(); const now = Date.now();
  try {
    assert.equal(await A.hasHumanPass(w, { required: false }), true);
    assert.equal(await A.hasHumanPass(w, { required: true }), false);
    await A.grantHumanPass(w.toUpperCase().replace("0X", "0x"), { now });
    assert.equal(await A.hasHumanPass(w, { required: true, now: now + 1000 }), true);
    assert.equal(await A.hasHumanPass(w, { required: true, now: now + A.HUMAN_PASS_MS + 1 }), false);
  } finally { await d.collection("calendar_records").deleteMany({ kind: A.SEEN_KIND, wallet: w }); }
});

test("a new wallet is blocked after 10 quick saves, an older one only after 20", async () => {
  const fresh = wallet(); const old = wallet(); const i = ip();
  let blockedAt = null;
  for (let n = 1; n <= 11 && !blockedAt; n++) if (await A.noteFileSave({ wallet: fresh, ip: i, isNew: true })) blockedAt = n;
  assert.equal(blockedAt, 11);
  for (let n = 1; n <= 11; n++) assert.equal(await A.noteFileSave({ wallet: old, ip: ip(), isNew: false }), null);
  const d = await db();
  await d.collection("calendar_records").deleteMany({ kind: A.KIND, wallet: { $in: [fresh, old] } });
  await d.collection("calendar_records").deleteMany({ kind: A.KIND, ip: i, wallet: null });
});

test("clean-up: preview counts only blocked wallets' files, then deletes exactly those", async () => {
  const d = await db(); const bad = wallet(); const good = wallet();
  const files = d.collection("metadata_files");
  await files.insertMany([
    { fileHash: `0x${RUN}a`, owner: bad, filename: "sample-1.txt" },
    { fileHash: `0x${RUN}b`, owner: bad, filename: "sample-2.txt" },
    { fileHash: `0x${RUN}c`, owner: good, filename: "real.pdf" },
  ]);
  try {
    const before = await A.cleanBlockedWalletFiles({ preview: true });
    await A.blockTarget({ wallet: bad, reason: `test ${RUN}`, by: `test-${RUN}` });
    const after = await A.cleanBlockedWalletFiles({ preview: true });
    assert.equal(after.files - before.files, 2);
    await A.cleanBlockedWalletFiles({ preview: false });
    assert.equal(await files.countDocuments({ owner: bad }), 0);
    assert.equal(await files.countDocuments({ owner: good }), 1);
  } finally { await files.deleteMany({ owner: { $in: [bad, good] } }); }
});

// Inaya Firewall (29 Dec 2026): an IP confirmed as a threat by the Security Layer is refused like a blocked IP.
test("findBlock: a confirmed Security Layer threat IP is refused; unconfirmed or cleared ones are not", async () => {
  const { findBlock, confirmedThreatIps } = await import("../src/lib/walletAbuse.js");
  const { connectToDatabase } = await import("../src/lib/mongodb.js");
  const threats = (await connectToDatabase()).db.collection("security_threats");
  const [bad, maybe] = ["203.0.113.201", "203.0.113.202"];
  await threats.insertMany([
    { _id: "test-threat-ip-1", indicator: bad, status: 1, category: "botnet_c2" },
    { _id: "test-threat-ip-2", indicator: maybe, status: 0, category: "botnet_c2" },
  ]);
  try {
    await confirmedThreatIps({ fresh: true });
    const b = await findBlock({ ip: bad });
    assert.ok(b && /Security Layer/.test(b.reason));
    assert.equal(await findBlock({ ip: maybe }), null, "unverified is not blocked");
    await threats.updateOne({ _id: "test-threat-ip-1" }, { $set: { status: 3 } });
    await confirmedThreatIps({ fresh: true });
    assert.equal(await findBlock({ ip: bad }), null, "cleared is not blocked");
  } finally {
    await threats.deleteMany({ _id: { $in: ["test-threat-ip-1", "test-threat-ip-2"] } });
    await confirmedThreatIps({ fresh: true });
  }
});

test("only a wallet that once passed the human check, and is not blocked, counts as verified for the upload reward", async () => {
  const passed = wallet(), never = wallet(), old = wallet(), bot = wallet();
  const c = (await db()).collection("calendar_records");
  try {
    await A.grantHumanPass(passed);
    await A.grantHumanPass(old, { now: Date.now() - 90 * 86_400_000 });
    await A.grantHumanPass(bot);
    await A.admitWallet(never, { perHour: 1_000_000 });
    await A.blockTarget({ wallet: bot, reason: `test ${RUN}`, by: `test-${RUN}` });
    const got = await A.verifiedWallets([passed.toUpperCase().replace("0X", "0x"), never, old, bot]);
    assert.deepEqual([...got].sort(), [passed, old].sort());
    await A.unblockTarget({ wallet: bot, by: `test-${RUN}` });
    assert.ok((await A.verifiedWallets([bot])).has(bot), "a wallet blocked by mistake qualifies again once unblocked");
    assert.equal((await A.verifiedWallets([])).size, 0);
  } finally { await c.deleteMany({ kind: A.SEEN_KIND, wallet: { $in: [passed, never, old, bot] } }); }
});
