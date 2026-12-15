// The Founder's Journey (founders-only history archive), P0. Synthetic fixtures only: no real conversations, keys or
// people. Runs on the in-memory adapter; the Supabase schema itself is checked separately against Postgres.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { zipSync, unzipSync, strToU8 } from "fflate";
import { memoryAdapter, setArchiveDbForTests } from "../src/lib/foundersJourney/db.js";
import { redact } from "../src/lib/foundersJourney/redact.js";
import { safeUnzip, parseConversation, previewConversations, parseGitLog, parseDocument, redactPayload } from "../src/lib/foundersJourney/sources.js";
import * as A from "../src/lib/foundersJourney/archive.js";
import { founderAccess, setMfaCheckForTests, setReaderGrant } from "../src/lib/foundersJourney/access.js";
import { exportArchive, restoreArchive, decryptArchive, runBackup, setBackupUploaderForTests } from "../src/lib/foundersJourney/backup.js";
import { computeAdminSessionCookieValue, ADMIN_SESSION_COOKIE } from "../src/lib/admin-auth.js";

let db;
beforeEach(() => { db = memoryAdapter(); setArchiveDbForTests(db); });
const CUR = "founder@example.test";

// ---- synthetic fixtures
const conversation = () => ({
  conversation_id: "conv-1", title: "Storage design", create_time: 1783000000, current_node: "n4",
  mapping: {
    root: { id: "root", parent: null, message: null },
    n0: { parent: "root", message: { id: "m0", author: { role: "system" }, create_time: 1783000000, content: { parts: ["You are a helpful assistant"] } } },
    n1: { parent: "n0", message: { id: "m1", author: { role: "user" }, create_time: 1783000001, content: { parts: ["How should we shard files? my key is sk-abcdefghijklmnopqrstuvwx"] } } },
    n2: { parent: "n1", message: { id: "m2", author: { role: "assistant" }, create_time: 1783000002, content: { parts: ["First answer (regenerated later)"] } } },
    n3: { parent: "n1", message: { id: "m3", author: { role: "assistant" }, create_time: 1783000003, content: { parts: ["Use binary midpoint sharding."] } } },
    n4: { parent: "n3", message: { id: "m4", author: { role: "user" }, create_time: null, content: { parts: ["Thanks"] } } },
  },
});
const gitText = ["aaaaaaa1\x1f2026-07-06T06:22:29+00:00\x1ffirst commit", "bbbbbbb2\x1f2026-07-06T20:00:00+00:00\x1fLate-night fix (07 Jul in Pakistan)", "ccccccc3\x1f2026-09-01T10:00:00+00:00\x1fShip proof of storage", "not a commit line", "ddddddd4\x1fnot-a-date\x1fUndated commit"].join("\n");

async function importGit() { return A.importSource({ payload: redactPayload(parseGitLog(gitText, { repo: "demo" })), actor: CUR }); }
async function publishSource(id) { await A.curateSource({ sourceId: id, action: "review", note: "checked", actor: CUR }); return A.curateSource({ sourceId: id, action: "publish", actor: CUR }); }
const excerptBy = async (sourceId, locator) => (await db.select("fj_excerpts", { where: { source_id: sourceId, locator } }))[0];

test("redaction catches secrets and personal details, and never stores what it found", () => {
  const s = "key sk-abcdefghijklmnopqrstuvwx AKIAABCDEFGHIJKLMNOP mail a.b@corp.example call +92 300 1234567 cnic 12345-1234567-1 db mongodb+srv://u:p@h/x STRIPE_SECRET=abcdef123456 -----BEGIN PRIVATE KEY-----\nMIIx\n-----END PRIVATE KEY-----";
  const r = redact(s);
  for (const leak of ["sk-abc", "AKIA", "a.b@corp", "1234567", "12345-", "mongodb+srv", "abcdef123456", "MIIx"]) assert.ok(!r.text.includes(leak), `leaked ${leak}`);
  assert.ok(r.text.includes("STRIPE_SECRET=[REDACTED:SECRET]"));
  assert.ok(r.findings.every((f) => Object.keys(f).sort().join() === "kind,length,start"), "findings carry no matched text");
  assert.equal(redact("me@inaya.test", { keepEmails: ["me@inaya.test"] }).text, "me@inaya.test");
});

test("ChatGPT conversation: canonical branch kept apart from regenerated answers, ids and missing dates preserved", () => {
  const p = parseConversation(conversation());
  assert.equal(p.sourceKey, "chatgpt:conv-1");
  const by = Object.fromEntries(p.excerpts.map((e) => [e.locator, e]));
  assert.equal(by["message:m0"], undefined, "system messages are not imported");
  assert.equal(by["message:m1"].branch, "canonical");
  assert.equal(by["message:m3"].branch, "canonical");
  assert.equal(by["message:m2"].branch, "alternate", "the regenerated answer is kept, marked alternate");
  assert.equal(by["message:m3"].parentLocator, "message:m1");
  assert.equal(by["message:m4"].eventAt, null); assert.equal(by["message:m4"].datePrecision, "unknown");
  const pv = previewConversations([conversation()], { match: ["shard"] });
  assert.deepEqual(pv[0].matches, ["shard"]); assert.equal(pv[0].messages, 5);
  const red = redactPayload(p);
  assert.ok(!JSON.stringify(red.excerpts).includes("sk-abcdef")); assert.equal(red.redactions.byKind.api_key, 1);
});

test("ZIP import: malformed, unsafe paths and oversized archives are refused before decompressing", () => {
  assert.throws(() => safeUnzip(Buffer.from("hello"), unzipSync), /not a ZIP/);
  assert.throws(() => safeUnzip(Buffer.alloc(0), unzipSync), /empty/);
  const good = Buffer.from(zipSync({ "export/conversations.json": strToU8(JSON.stringify([conversation()])), "export/chat.html": strToU8("<html>") }));
  const r = safeUnzip(good, unzipSync);
  assert.deepEqual(Object.keys(r.files), ["export/conversations.json"], "only the file we need is extracted");
  const evil = Buffer.from(zipSync({ "../../etc/conversations.json": strToU8("[]") }));
  assert.throws(() => safeUnzip(evil, unzipSync), /unsafe path/);
  const bomb = (b, { filter }) => { filter({ name: "conversations.json", originalSize: 700 * 1024 * 1024 }); return {}; };
  assert.deepEqual(safeUnzip(Buffer.from([0x50, 0x4b, 1]), bomb).files, {}, "an oversized entry is skipped, not extracted");
  const truncated = good.subarray(0, 40);
  assert.throws(() => safeUnzip(truncated, unzipSync), /could not be read|refused/);
});

test("git history and documents: locators, Pakistan dates, no invented dates", () => {
  const g = parseGitLog(gitText, { repo: "demo" });
  assert.equal(g.excerpts.length, 4, "the non-commit line is skipped");
  assert.equal(g.sourceDate, "2026-07-06");
  const undated = g.excerpts.find((e) => e.locator === "commit:ddddddd4");
  assert.equal(undated.eventAt, null); assert.equal(undated.datePrecision, "unknown");
  assert.equal(A.karachiDate("2026-07-06T20:00:00.000Z"), "2026-07-07", "a late-night UTC commit is the next day in Pakistan");
  const d = parseDocument("# Report\n**Date:** 13 December 2026\n\nIntro\n## Results\n203/203 passed", { path: "docs/report.md" });
  assert.equal(d.sourceDate, "2026-12-13");
  assert.deepEqual(d.excerpts.map((e) => e.locator), ["docs/report.md#L1 Report", "docs/report.md#L5 Results"]);
  assert.equal(parseDocument("no date here", { path: "x.md" }).sourceDate, null);
  assert.throws(() => parseDocument("bin\u0000ary", { path: "x.bin" }), /text document/);
});

test("import: only redacted payloads; duplicates skipped; changed content becomes a new version", async () => {
  await assert.rejects(A.importSource({ payload: parseGitLog(gitText, { repo: "demo" }), actor: CUR }), /redacted/);
  const r1 = await importGit();
  assert.equal(r1.status, "created"); assert.equal(r1.excerpts, 4);
  assert.equal((await importGit()).status, "duplicate");
  assert.equal((await db.select("fj_excerpts")).length, 4, "a duplicate import writes nothing");
  const r3 = await A.importSource({ payload: redactPayload(parseGitLog(gitText + "\neeeeeee5\x1f2026-10-01T00:00:00Z\x1fnew", { repo: "demo" })), actor: CUR });
  assert.equal(r3.status, "new_version"); assert.equal(r3.version, 2);
  assert.equal((await db.select("fj_excerpts", { where: { version: 1 } })).length, 4, "version 1 is kept, not overwritten");
  const [s] = await db.select("fj_sources"); assert.equal(s.review_status, "needs_review");
});

test("curation: nothing is visible until reviewed and published; a new version stays hidden until republished", async () => {
  const { sourceId } = await importGit();
  await assert.rejects(A.sourceView({ sourceId }), /Not found/);
  await assert.rejects(A.curateSource({ sourceId, action: "publish", actor: CUR }), /Review the redaction/);
  await publishSource(sourceId);
  assert.equal((await A.sourceView({ sourceId })).excerpts.length, 4);
  await A.importSource({ payload: redactPayload(parseGitLog(gitText + "\neeeeeee5\x1f2026-10-01T00:00:00Z\x1fnew", { repo: "demo" })), actor: CUR });
  const v = await A.sourceView({ sourceId });
  assert.equal(v.source.version, 1); assert.equal(v.excerpts.length, 4, "readers still see the published version");
  await assert.rejects(A.curateSource({ sourceId, action: "publish", actor: CUR }), /Review/);
});

test("milestones need published evidence, keep revision history, and follow the chronological cutoff", async () => {
  await A.seedChapters({ actor: CUR });
  const [ch1] = await db.select("fj_chapters", { where: { number: 1 } });
  assert.match(ch1.title, /^July 2026/);
  await A.updateChapter({ chapterId: ch1.id, patch: { status: "published" }, actor: CUR });
  const { sourceId } = await importGit();
  const m1 = await A.createMilestone({ input: { chapter_id: ch1.id, title: "First commit", event_start: "2026-07-06", date_precision: "day", evidence_status: "contemporaneous" }, actor: CUR });
  const m2 = await A.createMilestone({ input: { chapter_id: ch1.id, title: "Proof of storage ships", event_start: "2026-09-01", date_precision: "day" }, actor: CUR });
  const m3 = await A.createMilestone({ input: { chapter_id: ch1.id, title: "Undated idea", date_precision: "unknown" }, actor: CUR });
  await assert.rejects(A.curateMilestone({ milestoneId: m1.id, action: "publish", actor: CUR }), /published evidence/);
  await A.linkEvidence({ milestoneId: m1.id, excerptId: (await excerptBy(sourceId, "commit:aaaaaaa1")).id, actor: CUR });
  await assert.rejects(A.curateMilestone({ milestoneId: m1.id, action: "publish", actor: CUR }), /published evidence/, "evidence from an unpublished source does not count");
  await publishSource(sourceId);
  await A.linkEvidence({ milestoneId: m1.id, excerptId: (await excerptBy(sourceId, "commit:bbbbbbb2")).id, relation: "context", actor: CUR });
  await A.linkEvidence({ milestoneId: m2.id, excerptId: (await excerptBy(sourceId, "commit:ccccccc3")).id, actor: CUR });
  await A.linkEvidence({ milestoneId: m3.id, excerptId: (await excerptBy(sourceId, "commit:ddddddd4")).id, actor: CUR });
  for (const m of [m1, m2, m3]) await A.curateMilestone({ milestoneId: m.id, action: "publish", actor: CUR });

  await A.updateMilestone({ milestoneId: m1.id, input: { summary: "The repository starts." }, actor: CUR });
  const revs = await db.select("fj_milestone_revisions", { where: { milestone_id: m1.id } });
  assert.equal(revs.length, 1); assert.equal(revs[0].snapshot.summary, undefined, "the old state is kept before the edit");

  const all = await A.timeline({ mode: "archive" });
  assert.equal(all.chapters[0].milestones.length, 3);
  const jul = await A.timeline({ mode: "chronological", cutoff: "2026-07-06" });
  assert.deepEqual(jul.chapters[0].milestones.map((m) => m.title), ["First commit"]);
  assert.equal(jul.hiddenLater, 1); assert.equal(jul.hiddenUndated, 1);
  const d = await A.milestoneDetail({ milestoneId: m1.id, mode: "chronological", cutoff: "2026-07-06" });
  assert.deepEqual(d.evidence.map((e) => e.locator), ["commit:aaaaaaa1"], "the 07 Jul (PKT) commit is after the cutoff");
  assert.equal((await A.milestoneDetail({ milestoneId: m1.id, mode: "archive" })).evidence.length, 2);
  await assert.rejects(A.milestoneDetail({ milestoneId: m2.id, mode: "chronological", cutoff: "2026-08-31" }), /Not found/, "no future milestone in historical mode");
  await assert.rejects(A.timeline({ mode: "chronological" }), /cutoff/);
  await assert.rejects(A.timeline({ mode: "chronological", cutoff: "July" }), /cutoff/);

  const s1 = await A.search({ q: "proof storage", mode: "chronological", cutoff: "2026-08-01" });
  assert.equal(s1.excerpts.length, 0, "search never returns material after the cutoff");
  assert.equal((await A.search({ q: "proof storage", mode: "archive" })).excerpts.length, 1);
});

test("withdrawal hides at once, unpublishes milestones that lost their evidence, and purges after 90 days", async () => {
  const { sourceId } = await importGit();
  await publishSource(sourceId);
  const m = await A.createMilestone({ input: { title: "First commit", event_start: "2026-07-06", date_precision: "day" }, actor: CUR });
  await A.linkEvidence({ milestoneId: m.id, excerptId: (await excerptBy(sourceId, "commit:aaaaaaa1")).id, actor: CUR });
  await A.curateMilestone({ milestoneId: m.id, action: "publish", actor: CUR });
  const t0 = new Date("2026-12-15T00:00:00Z");
  const w = await A.curateSource({ sourceId, action: "withdraw", actor: CUR, now: t0 });
  assert.equal(w.purge_after, "2027-03-15T00:00:00.000Z");
  await assert.rejects(A.sourceView({ sourceId }), /Not found/);
  assert.equal((await A.search({ q: "first commit" })).excerpts.length, 0);
  assert.equal((await db.select("fj_milestones", { where: { id: m.id } }))[0].status, "draft", "milestone unpublished when its evidence goes");
  assert.equal((await A.purgeWithdrawn({ now: new Date("2027-03-14T00:00:00Z") })).purged, 0);
  assert.equal((await A.purgeWithdrawn({ now: new Date("2027-03-15T00:00:01Z") })).purged, 1);
  assert.equal((await db.select("fj_excerpts")).length, 0); assert.equal((await db.select("fj_links")).length, 0);
  const auditText = JSON.stringify(await db.select("fj_audit"));
  assert.ok(!auditText.includes("first commit"), "the audit log never holds content");
  assert.ok(auditText.includes("source.purge"));
});

test("access boundary: deny by default across every case", async () => {
  process.env.ADMIN_DASHBOARD_PASSPHRASE = "test-passphrase-not-real";
  process.env.ADMIN_EMAILS = `${CUR},other-admin@example.test,reader@example.test`;
  process.env.FOUNDER_HISTORY_CURATORS = CUR;
  const reqFor = (email) => ({ cookies: { get: (n) => (n === ADMIN_SESSION_COOKIE ? { value: computeAdminSessionCookieValue({ startedAt: Date.now(), email }) } : undefined) } });
  const noCookie = { cookies: { get: () => undefined } };
  let mfa = new Set([CUR, "other-admin@example.test", "reader@example.test"]);
  setMfaCheckForTests(async (e) => mfa.has(e));

  process.env.FEATURE_FOUNDERS_JOURNEY = "0";
  assert.equal((await founderAccess(reqFor(CUR))).status, 404, "switched off: the feature does not exist");
  process.env.FEATURE_FOUNDERS_JOURNEY = "1";
  assert.equal((await founderAccess(noCookie)).status, 401, "unauthenticated");
  assert.equal((await founderAccess({ cookies: { get: () => ({ value: "forged" }) } })).status, 401);
  delete process.env.ADMIN_EMAILS;
  assert.equal((await founderAccess(reqFor(null))).status, 403, "shared passphrase alone is not enough");
  process.env.ADMIN_EMAILS = `${CUR},other-admin@example.test,reader@example.test`;
  assert.equal((await founderAccess(reqFor("other-admin@example.test"))).status, 403, "an unrelated admin is refused");
  assert.equal((await founderAccess(reqFor("customer@example.test"))).status, 401, "someone not on the admin list has no session at all");
  mfa = new Set(); assert.equal((await founderAccess(reqFor(CUR))).status, 403, "no MFA, no access");
  mfa = new Set([CUR, "reader@example.test"]);
  assert.deepEqual(await founderAccess(reqFor(CUR), { need: "curator" }), { ok: true, email: CUR, role: "curator" });
  await setReaderGrant({ email: "reader@example.test", grant: true, actor: CUR });
  assert.equal((await founderAccess(reqFor("reader@example.test"))).role, "reader");
  assert.equal((await founderAccess(reqFor("reader@example.test"), { need: "curator" })).status, 403, "a reader cannot curate");
  await setReaderGrant({ email: "reader@example.test", grant: false, actor: CUR });
  assert.equal((await founderAccess(reqFor("reader@example.test"))).status, 403, "a revoked reader is refused on the next request");
  delete process.env.FEATURE_FOUNDERS_JOURNEY;
});

test("encrypted backup restores into an isolated empty store; wrong key, tampering and non-empty targets are refused", async () => {
  const key = "k".repeat(40);
  const { sourceId } = await importGit(); await publishSource(sourceId); await A.seedChapters({ actor: CUR });
  const { blob, manifest } = await exportArchive({ secret: key });
  assert.ok(!blob.toString("latin1").includes("first commit"), "the backup is not readable without the key");
  const target = memoryAdapter();
  const r = await restoreArchive(blob, { target, secret: key, manifest });
  assert.equal(r.restored.fj_excerpts, 4); assert.equal(r.restored.fj_chapters, 12);
  assert.deepEqual(await target.select("fj_sources"), await db.select("fj_sources"));
  assert.throws(() => decryptArchive(blob, { secret: "w".repeat(40) }), /could not be decrypted/);
  const bad = Buffer.from(blob); bad[bad.length - 1] ^= 1;
  assert.throws(() => decryptArchive(bad, { secret: key }), /could not be decrypted/);
  await assert.rejects(restoreArchive(blob, { target: memoryAdapter(), secret: key, manifest: { ...manifest, sha256: "x" } }), /Integrity/);
  await assert.rejects(restoreArchive(blob, { target, secret: key }), /not empty/);
  assert.throws(() => decryptArchive(blob, { secret: "short" }), /FOUNDER_HISTORY_KEY/);
  process.env.FOUNDER_HISTORY_KEY = key;
  const put = []; setBackupUploaderForTests(async (k, body) => put.push([k, body.length]));
  const b = await runBackup({ now: new Date("2026-12-15T21:00:00Z") });
  assert.deepEqual(put.map((p) => p[0]), ["founders-journey/backups/2026-12-15.fjb", "founders-journey/backups/2026-12-15.fjb.manifest.json"]);
  assert.equal(b.manifest.counts.fj_excerpts, 4);
  setBackupUploaderForTests(null); delete process.env.FOUNDER_HISTORY_KEY;
});

test("curator overview reports coverage gaps and duplicate candidates", async () => {
  const { sourceId } = await importGit();
  await A.importSource({ payload: redactPayload(parseGitLog("fffffff6\x1f2026-07-06T06:22:29Z\x1fShip proof of storage", { repo: "other" })), actor: CUR });
  await A.createMilestone({ input: { title: "No evidence, no date" }, actor: CUR });
  const o = await A.curatorOverview();
  assert.equal(o.sources.length, 2); assert.equal(o.coverage.sourcesNeedingReview, 2);
  assert.equal(o.coverage.milestonesWithoutEvidence, 1); assert.equal(o.coverage.milestonesWithoutDate, 1);
  const dups = await A.duplicateCandidates();
  assert.equal(dups.length, 1); assert.ok(dups[0].some((e) => e.sourceId === sourceId));
});

test("Supabase adapter maps queries to the right filters and surfaces errors without content", async () => {
  const { supabaseAdapter } = await import("../src/lib/foundersJourney/db.js");
  const calls = [];
  const builder = (result) => {
    const b = new Proxy({}, { get: (_, op) => (op === "then" ? (res, rej) => Promise.resolve(result).then(res, rej) : (...args) => { calls.push([op, ...args]); return b; }) });
    return b;
  };
  let result = { data: [{ id: "1" }], error: null };
  const client = { from: (t) => { calls.push(["from", t]); return builder(result); } };
  const a = supabaseAdapter(client);
  await a.select("fj_sources", { where: { status: "published", id: { in: ["a"] }, local_date: { lte: "2026-07-31" }, revoked_at: { is: null }, content_hash: { not: null } }, order: ["number", "desc"], limit: 5 });
  assert.deepEqual(calls.map((c) => c[0]), ["from", "select", "eq", "in", "lte", "is", "not", "order", "limit"]);
  assert.deepEqual(calls.find((c) => c[0] === "order"), ["order", "number", { ascending: false }]);
  calls.length = 0;
  await a.textSearch("fj_excerpts", "body", "sharding", { where: { version: 1 } });
  assert.deepEqual(calls.find((c) => c[0] === "textSearch"), ["textSearch", "fts", "sharding", { type: "websearch", config: "english" }]);
  result = { data: null, error: { message: "relation missing" } };
  await assert.rejects(a.select("fj_sources"), (e) => e.status === 502 && /Archive database error/.test(e.message));
});
