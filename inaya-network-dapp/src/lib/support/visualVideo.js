// src/lib/support/visualVideo.js
//
// AI Visual Support, Phase 2 (founder approved 13 Dec 2026): short videos a signed-in customer shares with support.
// Same record kind ("visual", mediaType "video") and the same rules as screenshots: private storage, malware scan,
// owner-only access, separate opt-in for the AI, retention 24 h unsent / 90 days after the ticket closes.
//
// Hosting limits each request to ~4.5 MB, so the browser sends the file in 3 MB pieces:
//   start  -> record state UPLOADING (nothing usable yet)
//   part   -> each piece is stored privately under the record's own keys
//   finish -> pieces are joined, the container is checked (MP4/MOV/WebM by its bytes, not its name), the length is
//             checked, metadata boxes (location, camera, XMP) are blanked in MP4/MOV without moving any media data,
//             the result is scanned and stored, and the pieces are deleted. Only then can it be sent or read by the AI.

import { toObjectId } from "../orgs.js";
import { checkRateLimit } from "../rateLimit.js";
import { getSupportCollections, ensureSupportIndexes } from "./db.js";
import { fail, nowIso, sha256 } from "./common.js";
import { audit } from "./record.js";
import { storeSupportObject, BUCKET } from "./attachments.js";
import { scanBuffer } from "./scanner.js";
import { getS3ObjectBody, deleteS3Object } from "../s3-compat/store.js";
import { visualVideoEnabled, visualView, purgeObject, VIDEO_CHUNK_BYTES, ownVisual } from "./visual.js";

export const VIDEO_TYPES = { mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" };
const isId = (id) => /^[0-9a-f]{24}$/i.test(String(id || ""));

/** Container type from the first bytes: "mp4", "mov", "webm" or null. */
export function sniffVideo(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  if (buf.toString("ascii", 4, 8) === "ftyp") {
    const brand = buf.toString("ascii", 8, 12);
    if (brand === "qt  ") return "mov";
    if (/^(isom|iso[2-9]|mp4[12]|avc1|M4V |M4VP|dash|mmp4|MSNV|3gp[4-9]|3g2[a-c])$/.test(brand)) return "mp4";
    return null;
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3 && buf.subarray(0, 64).includes(Buffer.from("webm"))) return "webm";
  return null;
}

const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "edts", "dinf", "mvex", "moof", "traf"]);
const STRIP = new Set(["udta", "meta", "uuid", "XMP_"]); // user data (GPS "©xyz", device make/model), metadata, XMP

/**
 * Walks an ISO-BMFF (MP4/MOV) file. Metadata boxes are renamed "free" and zeroed IN PLACE (same size, so every media
 * offset stays valid). Returns { buffer, durationSec, stripped } or { error, reasonCode }.
 */
export function cleanIsoBmff(input) {
  const buf = Buffer.from(input); // work on a copy
  let durationSec = null; let stripped = 0; let hasMoov = false; let hasMdat = false;
  const walk = (start, end, depth) => {
    let p = start;
    while (p + 8 <= end) {
      let size = buf.readUInt32BE(p); const type = buf.toString("latin1", p + 4, p + 8); let header = 8;
      if (size === 1) { if (p + 16 > end) return false; const big = buf.readBigUInt64BE(p + 8); if (big > BigInt(end - p)) return false; size = Number(big); header = 16; }
      else if (size === 0) size = end - p;
      if (size < header || p + size > end) return false;
      if (depth === 0 && type === "moov") hasMoov = true;
      if (depth === 0 && type === "mdat") hasMdat = true;
      if (STRIP.has(type)) { buf.write("free", p + 4, "latin1"); buf.fill(0, p + header, p + size); stripped++; }
      else if (type === "mvhd" && size >= header + 32) {
        const v = buf[p + header];
        const ts = v === 1 ? buf.readUInt32BE(p + header + 20) : buf.readUInt32BE(p + header + 12);
        const du = v === 1 ? Number(buf.readBigUInt64BE(p + header + 24)) : buf.readUInt32BE(p + header + 16);
        if (ts > 0 && du > 0 && du !== 0xffffffff) durationSec = du / ts;
      } else if (CONTAINERS.has(type) && depth < 8) { if (!walk(p + header, p + size, depth + 1)) return false; }
      p += size;
    }
    return true;
  };
  if (!walk(0, buf.length, 0) || !hasMoov || !hasMdat) return { error: "That video could not be read. It may be damaged; please record it again.", reasonCode: "CORRUPT" };
  return { buffer: buf, durationSec, stripped };
}

/** WebM: reads Segment/Info/Duration when present (browser recordings often leave it out). */
export function webmDurationSec(buf) {
  const scaleAt = buf.indexOf(Buffer.from([0x2a, 0xd7, 0xb1]));
  let scale = 1e6;
  if (scaleAt > 0 && scaleAt < 65536) { const len = buf[scaleAt + 3] & 0x7f; if (len > 0 && len <= 8) { let v = 0; for (let i = 0; i < len; i++) v = v * 256 + buf[scaleAt + 4 + i]; if (v) scale = v; } }
  const d = buf.indexOf(Buffer.from([0x44, 0x89]));
  if (d < 0 || d > 65536) return null;
  const sz = buf[d + 2];
  const ticks = sz === 0x84 ? buf.readFloatBE(d + 3) : sz === 0x88 ? buf.readDoubleBE(d + 3) : NaN;
  return Number.isFinite(ticks) && ticks > 0 ? (ticks * scale) / 1e9 : null;
}

/** Checks, cleans and measures a whole video. Returns { buffer, ext, contentType, durationSec } or { error, reasonCode }. */
export function sanitizeVideo(buffer, { maxBytes, maxSeconds }) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return { error: "The video is empty.", reasonCode: "EMPTY" };
  if (buffer.length > maxBytes) return { error: `The video is larger than ${Math.round(maxBytes / 1048576)} MB. Please record a shorter one.`, reasonCode: "TOO_LARGE" };
  const ext = sniffVideo(buffer);
  if (!ext) return { error: "Only MP4, MOV or WebM videos can be sent.", reasonCode: "UNSUPPORTED_TYPE" };
  let out = buffer; let durationSec = null;
  if (ext === "webm") durationSec = webmDurationSec(buffer);
  else { const c = cleanIsoBmff(buffer); if (c.error) return c; out = c.buffer; durationSec = c.durationSec; }
  if (durationSec !== null && durationSec > maxSeconds + 1) return { error: `The video is longer than ${maxSeconds} seconds. Please send a shorter clip.`, reasonCode: "TOO_LONG" };
  return { buffer: out, ext, contentType: VIDEO_TYPES[ext], durationSec: durationSec === null ? null : Math.round(durationSec * 10) / 10 };
}

const partCount = (size) => Math.ceil(size / VIDEO_CHUNK_BYTES);

/** Starts a video upload. uploader = { email, customerOrgId?, surface }. */
export async function startVideo({ deskOrgId, settings, uploader, filename, sizeBytes, now = Date.now() }) {
  if (!visualVideoEnabled(settings)) return fail("Sending videos is not available right now. You can send screenshots or describe the problem in words.", 403, { reasonCode: "VIDEO_DISABLED" });
  await ensureSupportIndexes();
  const v = settings.visual; const email = String(uploader?.email || "").toLowerCase();
  if (!email) return fail("Please sign in.", 401);
  const size = Number(sizeBytes);
  if (!Number.isInteger(size) || size <= 0) return fail("The video is empty.", 400, { reasonCode: "EMPTY" });
  if (size > v.maxVideoBytes) return fail(`The video is larger than ${Math.round(v.maxVideoBytes / 1048576)} MB. Please record a shorter one.`, 413, { reasonCode: "TOO_LARGE" });
  try { await checkRateLimit({ action: "support:visual:upload", key: `${deskOrgId}:${email}`, max: v.uploadsPerHour, windowMs: 3600000 }); }
  catch { return fail("You've sent a lot of files in the last hour. Please wait a little, or describe the problem in words.", 429, { reasonCode: "QUOTA" }); }
  const { supportAttachments } = await getSupportCollections();
  const open = await supportAttachments.countDocuments({ orgId: toObjectId(deskOrgId), kind: "visual", mediaType: "video", "uploadedBy.email": email, state: "UPLOADING", expiresAt: { $gte: new Date(now).toISOString() } });
  if (open >= 3) return fail("Finish or remove the videos you are already sending first.", 429, { reasonCode: "QUOTA" });
  const doc = {
    orgId: toObjectId(deskOrgId), kind: "visual", mediaType: "video", ticketId: null, messageId: null, state: "UPLOADING", surface: String(uploader.surface || "help").slice(0, 30),
    filename: null, originalName: String(filename || "").slice(0, 120) || null, contentType: null, expectedBytes: size, partsExpected: partCount(size), partKeys: [], parts: [],
    sizeBytes: 0, sanitized: false, visibility: "PUBLIC", uploadedBy: { type: "customer", email }, customerOrgId: uploader.customerOrgId && isId(uploader.customerOrgId) ? toObjectId(uploader.customerOrgId) : null,
    createdAt: new Date(now).toISOString(), expiresAt: new Date(now + v.pendingHours * 3600000).toISOString(), scan: null, storage: null, consent: null, analysis: null,
  };
  const r = await supportAttachments.insertOne(doc);
  return { uploadId: String(r.insertedId), chunkBytes: VIDEO_CHUNK_BYTES, parts: doc.partsExpected };
}

async function uploading({ deskOrgId, id, email }) {
  const a = await ownVisual({ deskOrgId, id, email });
  return a && a.mediaType === "video" && a.state === "UPLOADING" ? a : null;
}

/** Stores one piece (index from 0). Each piece except the last must be exactly chunkBytes long. */
export async function putVideoPart({ deskOrgId, settings, id, email, index, buffer }) {
  if (!visualVideoEnabled(settings)) return fail("Sending videos is not available right now.", 403, { reasonCode: "VIDEO_DISABLED" });
  const a = await uploading({ deskOrgId, id, email });
  if (!a) return fail("Video upload not found. Start it again.", 404);
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= a.partsExpected) return fail("That piece is not part of this video.", 400);
  const want = i === a.partsExpected - 1 ? a.expectedBytes - VIDEO_CHUNK_BYTES * i : VIDEO_CHUNK_BYTES;
  if (!Buffer.isBuffer(buffer) || buffer.length !== want) return fail("That piece has the wrong size. Start the upload again.", 400, { reasonCode: "BAD_PART" });
  const key = `visual/${a._id}.part${i}`;
  try { await storeSupportObject({ orgId: deskOrgId, key, buffer, contentType: "application/octet-stream", actorEmail: email }); }
  catch (err) { console.error("visual video: part storage failed:", String(err?.message || err).slice(0, 120)); return fail("The video could not be stored right now. Please try again.", 502, { reasonCode: "STORAGE_FAILED" }); }
  const { supportAttachments } = await getSupportCollections();
  await supportAttachments.updateOne({ _id: a._id }, { $addToSet: { parts: i, partKeys: key } });
  return { received: i };
}

/** Joins the pieces and runs every check. On success the video is PENDING, exactly like a screenshot. */
export async function finishVideo({ deskOrgId, settings, id, email, now = Date.now() }) {
  if (!visualVideoEnabled(settings)) return fail("Sending videos is not available right now.", 403, { reasonCode: "VIDEO_DISABLED" });
  const a = await uploading({ deskOrgId, id, email });
  if (!a) return fail("Video upload not found. Start it again.", 404);
  if ((a.parts || []).length !== a.partsExpected) return fail("Some of the video is missing. Please try again.", 409, { reasonCode: "INCOMPLETE" });
  const v = settings.visual; const { supportAttachments } = await getSupportCollections();
  const reject = async (msg, status, reasonCode) => {
    await purgeObject(a, "REMOVED");
    await audit({ orgId: deskOrgId, action: "VISUAL_REJECTED", actorEmail: email, metadata: { reasonCode, sizeBytes: a.expectedBytes, mediaType: "video" } });
    return fail(msg, status, { reasonCode });
  };
  const pieces = [];
  for (let i = 0; i < a.partsExpected; i++) {
    const obj = await getS3ObjectBody({ orgId: String(a.orgId), bucket: BUCKET, key: `visual/${a._id}.part${i}` }).catch(() => null);
    if (!obj) return fail("Some of the video is missing. Please try again.", 409, { reasonCode: "INCOMPLETE" });
    pieces.push(obj.buffer);
  }
  const whole = Buffer.concat(pieces);
  if (whole.length !== a.expectedBytes) return reject("The video did not arrive complete. Please send it again.", 400, "INCOMPLETE");
  const clean = sanitizeVideo(whole, { maxBytes: v.maxVideoBytes, maxSeconds: v.maxVideoSeconds });
  if (clean.error) return reject(clean.error, 400, clean.reasonCode);
  const name = `video-${new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${clean.ext}`;
  const scan = await scanBuffer({ filename: name, buffer: clean.buffer, mode: settings?.scan?.mode || "static" });
  if (scan.status !== "CLEAN") return reject(scan.status === "ERROR" ? "The safety check is unavailable right now. Please try again shortly." : "This file did not pass the safety check.", scan.status === "ERROR" ? 503 : 400, scan.status === "ERROR" ? "SCAN_UNAVAILABLE" : "MALWARE_DETECTED");
  const key = `visual/${a._id}.${clean.ext}`;
  let obj;
  try { obj = await storeSupportObject({ orgId: deskOrgId, key, buffer: clean.buffer, contentType: clean.contentType, actorEmail: email }); }
  catch (err) { console.error("visual video: storage failed:", String(err?.message || err).slice(0, 120)); return fail("The video could not be stored right now. Please try again.", 502, { reasonCode: "STORAGE_FAILED" }); }
  for (const k of a.partKeys || []) await deleteS3Object({ orgId: String(a.orgId), bucket: BUCKET, key: k, actorEmail: email }).catch(() => {});
  const set = { state: "PENDING", filename: name, contentType: clean.contentType, sizeBytes: clean.buffer.length, durationSec: clean.durationSec, sha256: sha256(clean.buffer), sanitized: true, scan, storage: { bucket: BUCKET, key, versionId: obj?.versionId || null }, partKeys: [], parts: [] };
  await supportAttachments.updateOne({ _id: a._id }, { $set: set });
  await audit({ orgId: deskOrgId, action: "VISUAL_UPLOADED", actorEmail: email, metadata: { attachmentId: String(a._id), sizeBytes: set.sizeBytes, surface: a.surface, mediaType: "video", durationSec: clean.durationSec } });
  return { attachment: visualView({ ...a, ...set }) };
}
