// src/migrate.js
//
// Orchestrates one migration run: enumerate the source, skip anything the
// manifest already recorded as MIGRATED (SOW §4.8 idempotency/resume),
// stream each remaining object into Inaya with retry+backoff (§4.9
// failure handling), verify it landed with the right byte size (§4.7
// integrity), and record a full result row either way.

import { OBJECT_STATUS } from "./manifest.js";

const DEFAULT_MAX_RETRIES = 4;
const DEFAULT_BASE_DELAY_MS = 500;
// Objects at or above this size go through the resumable multipart path:
// each part is checkpointed, so an interrupted transfer continues from
// the next missing part instead of re-sending the whole object.
// 4 MB keeps every request under the hosting platform's ~4.5 MB request
// body cap (the server itself accepts parts up to 8 MB); objects below it
// go up in a single PutObject, which also stays under that cap.
export const RESUMABLE_THRESHOLD_BYTES = 4 * 1024 * 1024;
export const DEFAULT_PART_SIZE_BYTES = 4 * 1024 * 1024;
const PROGRESS_INTERVAL_MS = 250;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withRetry(fn, { maxRetries = DEFAULT_MAX_RETRIES, baseDelayMs = DEFAULT_BASE_DELAY_MS, onRetry } = {}) {
  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt++;
      if (attempt > maxRetries) throw err;
      const delay = baseDelayMs * 2 ** (attempt - 1);
      onRetry?.(err, attempt, delay);
      await sleep(delay);
    }
  }
}

async function streamToBuffer(body) {
  if (!body) return Buffer.alloc(0);
  if (Buffer.isBuffer(body)) return body;
  if (typeof body.transformToByteArray === "function") return Buffer.from(await body.transformToByteArray());
  const chunks = [];
  for await (const chunk of body) chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

function isNoSuchUpload(err) {
  return err?.name === "NoSuchUpload" || err?.Code === "NoSuchUpload" || /NoSuchUpload/i.test(err?.message || "");
}

/** Tracks bytes and objects across a run and turns them into progress
 *  events with a transfer rate and an ETA. Bytes that were already on
 *  Inaya before this run (skipped objects, resumed parts) count toward
 *  "done" but not toward the rate, so the ETA reflects real throughput. */
class Progress {
  constructor(onEvent, now = () => Date.now()) {
    this.onEvent = onEvent;
    this.now = now;
    this.startedAt = now();
    this.totalBytes = null;
    this.totalObjects = null;
    this.bytesDone = 0;
    this.bytesThisRun = 0;
    this.objectsDone = 0;
    this.currentKey = null;
    this.lastEmit = 0;
  }
  setTotals(totalObjects, totalBytes) {
    this.totalObjects = totalObjects;
    this.totalBytes = totalBytes;
  }
  alreadyThere(bytes) {
    this.bytesDone += bytes || 0;
  }
  transferred(bytes) {
    this.bytesDone += bytes || 0;
    this.bytesThisRun += bytes || 0;
    this.emit();
  }
  objectFinished() {
    this.objectsDone++;
    this.emit(true);
  }
  snapshot() {
    const elapsedMs = Math.max(1, this.now() - this.startedAt);
    const rateBytesPerSec = (this.bytesThisRun / elapsedMs) * 1000;
    const remaining = this.totalBytes != null ? Math.max(0, this.totalBytes - this.bytesDone) : null;
    const etaSeconds = remaining != null && rateBytesPerSec > 0 ? Math.round(remaining / rateBytesPerSec) : null;
    return {
      type: "progress",
      key: this.currentKey,
      bytesDone: this.bytesDone,
      totalBytes: this.totalBytes,
      objectsDone: this.objectsDone,
      totalObjects: this.totalObjects,
      percent: this.totalBytes ? Math.min(100, (this.bytesDone / this.totalBytes) * 100) : null,
      rateBytesPerSec,
      etaSeconds,
      elapsedSeconds: Math.round(elapsedMs / 1000),
    };
  }
  emit(force = false) {
    const t = this.now();
    if (!force && t - this.lastEmit < PROGRESS_INTERVAL_MS) return;
    this.lastEmit = t;
    this.onEvent(this.snapshot());
  }
}

/** Large-object path: multipart upload with a per-part checkpoint. On a
 *  re-run, parts already recorded are skipped and the source is read from
 *  the first missing byte with a ranged GET. */
async function migrateResumable({ source, destination, manifest, entry, sizeBytes, contentType, partSize, onEvent, progress, retryOpts }) {
  const key = entry.key;
  let cp = manifest.getCheckpoint(key);
  // A checkpoint is only valid for the same source bytes: if the object
  // changed (size or ETag) since the interrupted run, start it again.
  if (cp && (cp.sizeBytes !== sizeBytes || (cp.sourceEtag && entry.etag && cp.sourceEtag !== entry.etag))) {
    await destination.abortMultipartUpload({ key, uploadId: cp.uploadId });
    await manifest.clearCheckpoint(key);
    cp = undefined;
  }
  const resumed = !!cp;
  if (!cp) {
    const uploadId = await withRetry(() => destination.createMultipartUpload({ key, contentType }), retryOpts("create"));
    await manifest.beginCheckpoint(key, { uploadId, partSize, sizeBytes, sourceEtag: entry.etag || null });
    cp = manifest.getCheckpoint(key);
  }

  const totalParts = Math.max(1, Math.ceil(sizeBytes / cp.partSize));
  let partsReused = 0;
  for (let n = 1; n <= totalParts; n++) {
    const start = (n - 1) * cp.partSize;
    const end = Math.min(sizeBytes, start + cp.partSize) - 1;
    if (cp.parts.has(n)) {
      partsReused++;
      progress.alreadyThere(end - start + 1);
      continue;
    }
    const buf = await withRetry(async () => {
      const slice = await source.getObject({ key, range: { start, end } });
      const b = await streamToBuffer(slice.body);
      if (b.length !== end - start + 1) throw new Error(`Short read for part ${n}: expected ${end - start + 1} bytes, got ${b.length}`);
      return b;
    }, retryOpts("read"));
    let etag;
    try {
      etag = await withRetry(() => destination.uploadPart({ key, uploadId: cp.uploadId, partNumber: n, body: buf }), retryOpts("write"));
    } catch (err) {
      if (isNoSuchUpload(err)) {
        // The server no longer has this upload (expired or aborted): drop
        // the checkpoint so the next attempt starts the object cleanly.
        await manifest.clearCheckpoint(key);
      }
      throw err;
    }
    await manifest.recordPart(key, cp.uploadId, n, etag);
    progress.transferred(buf.length);
  }
  if (resumed && partsReused) onEvent({ type: "resume", key, partsReused, totalParts });

  const parts = [...cp.parts.entries()].sort((a, b) => a[0] - b[0]).map(([partNumber, etag]) => ({ partNumber, etag }));
  try {
    await withRetry(() => destination.completeMultipartUpload({ key, uploadId: cp.uploadId, parts }), retryOpts("complete"));
  } catch (err) {
    if (isNoSuchUpload(err)) await manifest.clearCheckpoint(key);
    throw err;
  }
}

/** Inaya puts a ransomware trap file in every bucket. The destination has its own, so a move between two Inaya buckets leaves it behind. */
async function* ownFiles(objects) {
  for await (const o of objects) if (!(o.key ?? "").startsWith(".inaya-canary/")) yield o;
}

/**
 * @param {object} opts
 * @param {object} opts.source - one of the adapters in src/adapters/*.js
 * @param {object} opts.destination - createInayaDestination() result
 * @param {import('./manifest.js').Manifest} opts.manifest
 * @param {string} [opts.prefix] - restrict to this key prefix (SOW §4.6 selected prefix/folder migration)
 * @param {string[]} [opts.objectKeys] - restrict to exactly these keys (§4.6 selected object migration)
 * @param {boolean} [opts.dryRun] - inventory only, no reads or writes (§4.6 dry-run inventory mode)
 * @param {boolean} [opts.scan] - list the source first so progress has totals and an ETA (default true)
 * @param {number} [opts.partSize] - multipart part size for resumable uploads
 * @param {number} [opts.resumableThreshold] - objects at or above this size use the resumable path
 * @param {AbortSignal} [opts.signal] - stop after the object in flight (the desktop app's Stop button)
 * @param {(event: object) => void} [opts.onEvent] - per-object events, "progress" events and a final "summary"
 */
export async function runMigration({
  source,
  destination,
  manifest,
  prefix = "",
  objectKeys,
  dryRun = false,
  scan = true,
  partSize = DEFAULT_PART_SIZE_BYTES,
  resumableThreshold = RESUMABLE_THRESHOLD_BYTES,
  retry = {},
  signal,
  onEvent = () => {},
}) {
  const keepsCheckpoints = typeof manifest.getCheckpoint === "function";
  if (!dryRun) await destination.ensureBucket();

  const progress = new Progress(onEvent);
  let candidates;
  if (objectKeys) {
    candidates = objectKeys.map((key) => ({ key }));
  } else if (scan) {
    onEvent({ type: "scanning" });
    candidates = [];
    for await (const entry of ownFiles(source.listObjects({ prefix }))) candidates.push(entry);
    const known = candidates.every((c) => c.sizeBytes != null);
    progress.setTotals(candidates.length, known ? candidates.reduce((n, c) => n + c.sizeBytes, 0) : null);
    onEvent({ type: "scanned", totalObjects: candidates.length, totalBytes: progress.totalBytes });
  } else {
    candidates = ownFiles(source.listObjects({ prefix }));
  }

  let seen = 0;
  let stopped = false;
  for await (const entry of candidates) {
    if (signal?.aborted) {
      stopped = true;
      break;
    }
    seen++;
    const { key } = entry;
    progress.currentKey = key;

    if (manifest.isDone(key)) {
      onEvent({ type: "skip", key, reason: "already-migrated" });
      progress.alreadyThere(manifest.records.get(key)?.byteSize ?? entry.sizeBytes ?? 0);
      progress.objectFinished();
      continue;
    }

    if (dryRun) {
      onEvent({ type: "inventory", key, sizeBytes: entry.sizeBytes });
      continue;
    }

    const startedAt = new Date().toISOString();
    let retries = 0;
    const retryOpts = (phase) => ({
      ...retry,
      onRetry: (err, attempt, delay) => {
        retries++;
        onEvent({ type: "retry", key, phase, attempt, delay, error: err.message });
      },
    });
    try {
      let expectedSize = entry.sizeBytes;
      // Only with a manifest that keeps checkpoints: the website's scheduled cloud backup passes its own small one, without them.
      const useResumable = keepsCheckpoints && expectedSize != null && expectedSize >= resumableThreshold;

      if (useResumable) {
        await migrateResumable({
          source,
          destination,
          manifest,
          entry,
          sizeBytes: expectedSize,
          contentType: entry.contentType || "application/octet-stream",
          partSize,
          onEvent,
          progress,
          retryOpts,
        });
      } else {
        const obj = await withRetry(() => source.getObject({ key }), retryOpts("read"));
        expectedSize = obj.sizeBytes ?? expectedSize;
        await withRetry(() => destination.putObject({ key, body: obj.body, contentType: obj.contentType }), retryOpts("write"));
        progress.transferred(expectedSize ?? 0);
      }

      // Integrity check (SOW §4.7): verify the object genuinely landed
      // and its byte size matches what was read from the source. ETags
      // are recorded for reference but NOT used as the sole pass/fail
      // signal -- different providers compute ETags differently for
      // multipart-uploaded objects (they are not always a plain MD5), so
      // an ETag mismatch alone is a known false-positive risk. Size match
      // is the reliable, honest signal this check actually relies on.
      const head = await destination.headObject({ key });
      if (!head) {
        throw new Error("Object was written but HEAD on the destination returned nothing.");
      }
      if (expectedSize != null && head.sizeBytes !== expectedSize) {
        throw new Error(`Size mismatch after upload: source=${expectedSize} destination=${head.sizeBytes}`);
      }

      const rec = {
        sourceKey: key,
        sourceProvider: source.kind,
        destinationKey: key,
        byteSize: head.sizeBytes,
        sourceEtag: entry.etag || null,
        destinationVerified: true,
        status: OBJECT_STATUS.MIGRATED,
        startedAt,
        completedAt: new Date().toISOString(),
        retries,
      };
      await manifest.record(rec);
      if (keepsCheckpoints) await manifest.clearCheckpoint(key);
      onEvent({ type: "migrated", ...rec });
    } catch (err) {
      const rec = {
        sourceKey: key,
        sourceProvider: source.kind,
        destinationKey: key,
        byteSize: entry.sizeBytes ?? null,
        sourceEtag: entry.etag || null,
        destinationVerified: false,
        status: OBJECT_STATUS.FAILED,
        startedAt,
        completedAt: new Date().toISOString(),
        retries,
        failureReason: err.message,
        resumable: keepsCheckpoints && !!manifest.getCheckpoint(key),
      };
      await manifest.record(rec);
      onEvent({ type: "failed", ...rec });
    }
    progress.objectFinished();
  }

  const summary = { ...manifest.summary(), seen, stopped };
  onEvent({ type: "summary", ...summary });
  return summary;
}
