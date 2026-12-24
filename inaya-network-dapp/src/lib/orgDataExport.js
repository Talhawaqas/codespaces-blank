// src/lib/orgDataExport.js
//
// "Download all company data" (founder request, 16 Nov 2026): a ZIP of every record the company owns,
// one JSON file per collection, for owners/admins who decide not to continue before free accounts are
// removed on 1 January 2027. Scans every collection for documents with this orgId (records of every
// module and industry edition, without a hand-kept list), skips collections that hold credentials or
// sign-in state, and blanks secret-looking fields. Files are stored client-side encrypted, so the
// export lists them; the readable files are downloaded from the Documents page.

import { BSON } from "mongodb";
import { connectToDatabase } from "./mongodb.js";
import { toObjectId } from "./orgs.js";
import { zip } from "./bookkeeper/exportFormats.js";
import { createDeflateRaw, crc32 } from "node:zlib";

const { EJSON } = BSON;

const SKIP_COLLECTION = /(^system\.|^_meta$|session|magic|token|secret|credential|api_?key|password|otp|nonce|webauthn|passkey|oauth|mfa|^rag_|embedding|integration_connections|gateway_nonces|share_email_codes|drm_sessions)/i;
const SECRET_FIELD = /^(.*(password|secret|token|apiKey|api_key|privateKey|private_key|tokenHash|keyHash|hashedKey|encryptedKey|wrappedKey|clientSecret|refreshToken|accessToken|otp|nonce).*)$/i;

function redact(value, depth = 0) {
  if (depth > 12 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value._bsontype || value instanceof Date || Buffer.isBuffer(value)) return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = SECRET_FIELD.test(k) ? "[removed]" : redact(v, depth + 1);
  return out;
}

async function pool(items, size, fn) {
  const results = [];
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const idx = i++; results[idx] = await fn(items[idx]); } }));
  return results;
}

// Company license records (License Manager SOW 12.3 / 7.1): the company gets its payments and subscription periods,
// never Inaya's internal admin notes, reasons or admin names, nor the internal audit and notice rows.
const LICENSE_INTERNAL_FIELDS = ["notes", "overrideReason", "manualSuspensionReason", "needsReview", "createdBy", "updatedBy", "confirmedBy", "rejectedBy", "reversedBy", "adjustmentReason", "rejectReason", "reason", "note", "changeReason", "activatedBy", "previousLicense"];
const stripInternal = (d) => { const o = { ...d }; for (const f of LICENSE_INTERNAL_FIELDS) delete o[f]; return o; };
function sanitizeCollection(name, docs) {
  if (name === "org_subscriptions") return docs.map(stripInternal);
  if (name === "billing_requests") return docs.filter((d) => !["license_event", "license_notice"].includes(d.kind)).map(stripInternal);
  return docs;
}

// One kind of record as a ZIP entry, read and packed a piece at a time: a company with years of records is never cut
// short and never has to fit in memory unpacked. One record per line, still one standard JSON array.
const PIECE = 256 * 1024;
async function packCollection(db, name, filter) {
  const gz = createDeflateRaw({ level: 5 }); const parts = []; let crc = 0, size = 0, records = 0, text = "";
  const done = new Promise((ok, no) => { gz.on("data", (d) => parts.push(d)); gz.on("end", ok); gz.on("error", no); });
  done.catch(() => {}); // reported by the await below
  const flush = async () => { if (!text) return; const b = Buffer.from(text, "utf8"); text = ""; crc = crc32(b, crc); size += b.length; if (!gz.write(b)) await new Promise((ok, no) => { gz.once("drain", ok); gz.once("error", no); }); };
  try {
    for await (const doc of db.collection(name).find(filter).batchSize(1000)) {
      const [kept] = sanitizeCollection(name, [doc]); if (!kept) continue;
      text += `${records ? "," : "["}\n${EJSON.stringify(redact(kept), { relaxed: true })}`; records++;
      if (text.length > PIECE) await flush();
    }
    if (!records) { gz.destroy(); return null; }
    text += "\n]\n"; await flush(); gz.end(); await done;
  } catch (e) { gz.destroy(); throw e; }
  return { name: `records/${name}.json`, packed: Buffer.concat(parts), crc, size, records };
}

/** Every record the company owns, as ZIP entries: records/<collection>.json plus company.json. A read that fails fails the export: a copy with something missing must never look complete. */
export async function collectOrgRecordFiles(orgId) {
  const { db } = await connectToDatabase();
  const oid = toObjectId(orgId);
  const filter = { $or: [{ orgId: oid }, { orgId: String(orgId) }] };
  const names = (await db.listCollections({ type: "collection" }, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !SKIP_COLLECTION.test(n)).sort();
  const org = await db.collection("orgs").findOne({ _id: oid });
  const found = (await pool(names, 8, (name) => packCollection(db, name, filter))).filter(Boolean);
  const company = { name: "company.json", data: EJSON.stringify(redact(org || { _id: oid }), null, 2, { relaxed: true }) };
  return { org, files: [company, ...found], records: found.reduce((n, f) => n + f.records, 0), collections: found.length };
}

/** Builds the ZIP. Returns { buffer, filename, collections, records }. */
export async function buildOrgDataExport(orgId) {
  const { org, files, records } = await collectOrgRecordFiles(orgId);
  const exportedAt = new Date().toISOString();
  files.unshift({
    name: "README.txt",
    data: [
      `Inaya Business OS - company data export`,
      `Company: ${org?.name || orgId}`,
      `Exported: ${exportedAt}`,
      ``,
      `records/<name>.json holds every record of one kind (for example crm_contacts, invoices, employees, tasks).`,
      `Each file is standard JSON (MongoDB extended JSON for ids and dates) and opens in any text editor or spreadsheet tool that reads JSON.`,
      `Passwords, sign-in tokens, API keys and integration credentials are not included.`,
      ``,
      `Documents: files in the Documents module are encrypted on your own device before upload, so the server cannot read them.`,
      `Their names and details are listed in records/org_documents.json; download the files themselves from the Documents page while signed in.`,
      ``,
      `Questions: contact@inayanetwork.com`,
    ].join("\r\n"),
  });
  const safeName = String(org?.name || "company").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 40) || "company";
  return { buffer: zip(files), filename: `inaya-${safeName}-data-${exportedAt.slice(0, 10)}.zip`, collections: files.length - 2, records };
}
