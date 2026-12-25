// Byte-level resume and progress/ETA, against in-memory fakes of a
// source adapter and the Inaya destination (no network needed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { Manifest } from "../src/manifest.js";
import { runMigration } from "../src/migrate.js";
import { progressLine, formatDuration } from "../src/format.js";

const PART = 1024;

function fakeSource(objects) {
  const reads = [];
  return {
    kind: "aws",
    reads,
    async *listObjects() {
      for (const [key, buf] of Object.entries(objects)) yield { key, sizeBytes: buf.length, etag: "e-" + key };
    },
    async getObject({ key, range }) {
      const buf = objects[key];
      reads.push({ key, range: range ? [range.start, range.end] : null });
      const slice = range ? buf.subarray(range.start, range.end + 1) : buf;
      return { body: Readable.from([slice]), contentType: "application/octet-stream", sizeBytes: slice.length };
    },
  };
}

function fakeDestination({ failOnPart } = {}) {
  const stored = new Map();
  const uploads = new Map();
  let n = 0;
  const state = { failOnPart, partsUploaded: [] };
  return {
    state,
    stored,
    async ensureBucket() {},
    async putObject({ key, body }) {
      const chunks = [];
      for await (const c of body) chunks.push(c);
      stored.set(key, Buffer.concat(chunks));
    },
    async createMultipartUpload() {
      const id = "up-" + ++n;
      uploads.set(id, new Map());
      return id;
    },
    async uploadPart({ uploadId, partNumber, body }) {
      if (state.failOnPart === partNumber) {
        state.failOnPart = null; // the connection "drops" once
        throw new Error("socket hang up");
      }
      const up = uploads.get(uploadId);
      if (!up) {
        const e = new Error("NoSuchUpload");
        e.name = "NoSuchUpload";
        throw e;
      }
      up.set(partNumber, Buffer.from(body));
      state.partsUploaded.push(partNumber);
      return "etag-" + partNumber;
    },
    async completeMultipartUpload({ key, uploadId, parts }) {
      const up = uploads.get(uploadId);
      stored.set(key, Buffer.concat(parts.map((p) => up.get(p.partNumber))));
      uploads.delete(uploadId);
    },
    async abortMultipartUpload({ uploadId }) {
      uploads.delete(uploadId);
    },
    async headObject({ key }) {
      const b = stored.get(key);
      return b ? { sizeBytes: b.length } : null;
    },
  };
}

const opts = { partSize: PART, resumableThreshold: 2 * PART, retry: { maxRetries: 0, baseDelayMs: 1 } };

test("an interrupted large object resumes from the next missing part", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "inaya-resume-"));
  try {
    const big = Buffer.alloc(5 * PART + 100);
    for (let i = 0; i < big.length; i++) big[i] = i % 251;
    const small = Buffer.from("hello");
    const source = fakeSource({ "big.bin": big, "small.txt": small });
    const dest = fakeDestination({ failOnPart: 4 });
    const manifestPath = path.join(dir, "m.jsonl");

    // Run 1: part 4 fails (no retries) -> big.bin FAILED, parts 1-3 kept.
    let m = await Manifest.load(manifestPath);
    const r1 = await runMigration({ source, destination: dest, manifest: m, ...opts });
    assert.equal(r1.MIGRATED, 1);
    assert.equal(r1.FAILED, 1);
    assert.deepEqual(dest.state.partsUploaded, [1, 2, 3]);
    assert.equal(m.getCheckpoint("big.bin").parts.size, 3);

    // Run 2 from a fresh load of the files on disk, as after a restart.
    source.reads.length = 0;
    m = await Manifest.load(manifestPath);
    assert.equal(m.getCheckpoint("big.bin").parts.size, 3, "checkpoint survives a restart");
    const events = [];
    const r2 = await runMigration({ source, destination: dest, manifest: m, ...opts, onEvent: (e) => events.push(e) });
    assert.equal(r2.MIGRATED, 2);
    assert.equal(r2.FAILED, 0);
    assert.deepEqual(dest.state.partsUploaded, [1, 2, 3, 4, 5, 6], "only parts 4-6 were sent again");
    // The source was read only from part 4 onward -- never from byte 0.
    const bigReads = source.reads.filter((r) => r.key === "big.bin").map((r) => r.range[0]);
    assert.deepEqual(bigReads, [3 * PART, 4 * PART, 5 * PART]);
    assert.ok(dest.stored.get("big.bin").equals(big), "reassembled bytes match the source exactly");
    assert.ok(events.some((e) => e.type === "resume" && e.partsReused === 3 && e.totalParts === 6));
    assert.equal(m.getCheckpoint("big.bin"), undefined, "checkpoint cleared once verified");
    m = await Manifest.load(manifestPath);
    assert.equal(m.getCheckpoint("big.bin"), undefined, "clear is persisted");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a changed source object restarts instead of mixing old and new parts", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "inaya-resume-"));
  try {
    const v1 = Buffer.alloc(4 * PART, 1);
    const dest = fakeDestination({ failOnPart: 3 });
    const manifestPath = path.join(dir, "m.jsonl");
    let m = await Manifest.load(manifestPath);
    await runMigration({ source: fakeSource({ "f.bin": v1 }), destination: dest, manifest: m, ...opts });
    const v2 = Buffer.alloc(4 * PART + 7, 2);
    m = await Manifest.load(manifestPath);
    const r = await runMigration({ source: fakeSource({ "f.bin": v2 }), destination: dest, manifest: m, ...opts });
    assert.equal(r.FAILED, 0);
    assert.ok(dest.stored.get("f.bin").equals(v2));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("progress events carry totals, percent, rate and ETA", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "inaya-progress-"));
  try {
    const source = fakeSource({ "a.bin": Buffer.alloc(3 * PART), "b.txt": Buffer.alloc(10) });
    const m = await Manifest.load(path.join(dir, "m.jsonl"));
    const events = [];
    await runMigration({ source, destination: fakeDestination(), manifest: m, ...opts, onEvent: (e) => events.push(e) });
    const scanned = events.find((e) => e.type === "scanned");
    assert.equal(scanned.totalObjects, 2);
    assert.equal(scanned.totalBytes, 3 * PART + 10);
    const prog = events.filter((e) => e.type === "progress");
    assert.ok(prog.length >= 2);
    const last = prog.at(-1);
    assert.equal(last.bytesDone, 3 * PART + 10);
    assert.equal(last.objectsDone, 2);
    assert.equal(last.percent, 100);
    assert.ok("etaSeconds" in last && "rateBytesPerSec" in last);
    assert.match(progressLine({ ...last, etaSeconds: 75 }), /100\.0%.*2\/2 objects.*ETA 1m 15s/);
    assert.equal(formatDuration(3725), "1h 02m");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a stop signal ends the run after the object in flight", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "inaya-stop-"));
  try {
    const source = fakeSource({ "1": Buffer.from("a"), "2": Buffer.from("b"), "3": Buffer.from("c") });
    const m = await Manifest.load(path.join(dir, "m.jsonl"));
    const ac = new AbortController();
    const r = await runMigration({
      source, destination: fakeDestination(), manifest: m, ...opts, signal: ac.signal,
      onEvent: (e) => { if (e.type === "migrated") ac.abort(); },
    });
    assert.equal(r.MIGRATED, 1);
    assert.equal(r.stopped, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a caller's own small manifest, without checkpoints, still works (the website's scheduled cloud backup)", async () => {
  const destination = fakeDestination(); const recorded = [];
  const manifest = { isDone: () => false, record: async (r) => { recorded.push(r); }, summary: () => ({}) };
  await runMigration({ source: fakeSource({ "small.txt": Buffer.alloc(10, 1), "large.bin": Buffer.alloc(PART * 3, 2) }), destination, manifest, partSize: PART, resumableThreshold: PART * 2 });
  assert.deepEqual(recorded.map((r) => [r.sourceKey, r.status]), [["small.txt", "MIGRATED"], ["large.bin", "MIGRATED"]]); assert.deepEqual(destination.state.partsUploaded, []);
  recorded.length = 0; const broken = fakeDestination(); broken.putObject = async () => { throw new Error("no room"); };
  await runMigration({ source: fakeSource({ "small.txt": Buffer.alloc(10, 1) }), destination: broken, manifest, retry: { retries: 0, maxAttempts: 1, attempts: 1, baseDelayMs: 1 } });
  assert.equal(recorded[0].status, "FAILED"); assert.equal(recorded[0].failureReason, "no room"); assert.equal(recorded[0].resumable, false);
});
