// desktop/runner.mjs -- turns the form in the desktop window into the same
// source adapter, Inaya destination and manifest the CLI uses, then runs
// the shared engine (src/migrate.js). Credentials live only in memory for
// the run; nothing secret is written to disk.
import path from "node:path";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createAwsSource } from "../src/adapters/aws.js";
import { createAzureSource } from "../src/adapters/azure.js";
import { createGcsSource } from "../src/adapters/gcs.js";
import { createInayaDestination } from "../src/destination.js";
import { Manifest } from "../src/manifest.js";
import { runMigration } from "../src/migrate.js";
import { reportMigrationEvent } from "../src/report.js";

export const DEFAULT_ENDPOINT = "https://www.inayanetwork.com/api/s3";

const req = (v, label) => {
  const s = String(v ?? "").trim();
  if (!s) throw new Error(`${label} is required.`);
  return s;
};

export function buildSource(f) {
  if (f.provider === "aws") {
    return createAwsSource({
      region: String(f.awsRegion || "").trim() || "us-east-1",
      accessKeyId: req(f.awsAccessKeyId, "AWS access key ID"),
      secretAccessKey: req(f.awsSecretAccessKey, "AWS secret access key"),
      sessionToken: String(f.awsSessionToken || "").trim() || undefined,
      bucket: req(f.sourceBucket, "Bucket name"),
    });
  }
  if (f.provider === "azure") {
    const cs = String(f.azureConnectionString || "").trim();
    return createAzureSource({
      connectionString: cs || undefined,
      accountName: cs ? undefined : req(f.azureAccount, "Storage account name"),
      accountKey: cs ? undefined : req(f.azureKey, "Storage account key"),
      container: req(f.sourceBucket, "Container name"),
    });
  }
  if (f.provider === "gcs") {
    return createGcsSource({
      hmacAccessId: req(f.gcsAccessId, "HMAC access ID"),
      hmacSecret: req(f.gcsSecret, "HMAC secret"),
      bucket: req(f.sourceBucket, "Bucket name"),
    });
  }
  throw new Error("Choose where the files are now.");
}

export function buildDestination(f) {
  return createInayaDestination({
    endpoint: String(f.destEndpoint || "").trim() || DEFAULT_ENDPOINT,
    accessKeyId: req(f.destAccessKeyId, "Inaya access key ID"),
    secretAccessKey: req(f.destSecretAccessKey, "Inaya secret access key"),
    bucket: req(f.destBucket, "Inaya bucket name"),
  });
}

/** One progress file per (source, prefix, destination) so running the same
 *  move again resumes it automatically. */
export function manifestPathFor(dir, f) {
  const id = [f.provider, f.sourceBucket, f.sourcePrefix || "", f.destEndpoint || DEFAULT_ENDPOINT, f.destBucket].join("|");
  const slug = `${f.provider}-${f.sourceBucket}-to-${f.destBucket}`.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(0, 60);
  return path.join(dir, `${slug}-${createHash("sha256").update(id).digest("hex").slice(0, 8)}.jsonl`);
}

export async function openManifest(dir, f) {
  await mkdir(dir, { recursive: true });
  const p = manifestPathFor(dir, f);
  return { path: p, manifest: await Manifest.load(p) };
}

/** Checks both sides answer with the given keys, without copying anything. */
export async function testConnection(f, { source = buildSource(f), destination = buildDestination(f) } = {}) {
  const out = { source: null, destination: null };
  try {
    await source.assertReachable?.();
    out.source = { ok: true };
  } catch (e) {
    out.source = { ok: false, error: e?.message || String(e) };
  }
  try {
    await destination.ensureBucket();
    out.destination = { ok: true };
  } catch (e) {
    out.destination = { ok: false, error: e?.message || String(e) };
  }
  return out;
}

export async function startRun(f, { dir, dryRun = false, signal, onEvent, source, destination, report = true }) {
  source ||= buildSource(f);
  destination ||= buildDestination(f);
  const { path: manifestPath, manifest } = await openManifest(dir, f);
  onEvent({ type: "manifest", path: manifestPath, prior: manifest.records.size });
  const jobId = createHash("sha256").update(manifestPath + Date.now()).digest("hex").slice(0, 16);
  const audit = (event, summary) =>
    report && !dryRun
      ? reportMigrationEvent({
          endpoint: String(f.destEndpoint || "").trim() || DEFAULT_ENDPOINT,
          accessKeyId: f.destAccessKeyId,
          secretAccessKey: f.destSecretAccessKey,
          bucket: f.destBucket,
          jobId,
          event,
          summary,
        })
      : Promise.resolve();
  await audit("STARTED", { source: f.provider, sourceBucket: f.sourceBucket, destBucket: f.destBucket, app: "desktop" });
  const summary = await runMigration({
    source,
    destination,
    manifest,
    prefix: String(f.sourcePrefix || ""),
    dryRun,
    signal,
    onEvent,
  });
  await audit(summary.FAILED > 0 ? "FAILED" : "COMPLETED", { ...summary, app: "desktop" });
  return { ...summary, manifestPath };
}
