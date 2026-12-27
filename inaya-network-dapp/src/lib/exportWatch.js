// src/lib/exportWatch.js -- a warning when somebody takes a lot of the company's records out of Inaya.
//
// Every download of records writes one line in the audit log. Counted per person over the last 24 hours, so many small files
// count like one big one. Above the limit, or for a copy of the whole company, the owner and the admins get an email and a
// notice: once per person per day for downloads, and for every full copy. Nothing is blocked: people need their data.
import { randomBytes } from "node:crypto";
import { getOrgCollections, toObjectId, normalizeEmail } from "./orgs.js";
import { logOrgActivity } from "./org-activity-log.js";
import { managersOf, securityNotice } from "./securityNotice.js";
import { finishLater } from "./finishLater.js";

export const EXPORT_LIMIT = 500; // records per person in 24 hours
const DAY = 86400000;

/** The records in a CSV file: its lines without the heading. */
export const csvRows = (csv) => Math.max(0, String(csv || "").split("\n").filter((l) => l.trim()).length - 1);

export async function recordExport({ orgId, actorEmail, what, rows, full = false, now = new Date() }) {
  const who = normalizeEmail(actorEmail); const n = Math.max(0, Math.round(Number(rows) || 0)); if (!n && !full) return { warned: false };
  const { db } = await getOrgCollections(); const c = db.collection("calendar_records"); const kind = "export_watch"; const o = toObjectId(orgId); // an existing collection: the database is at its limit
  await c.insertOne({ orgId: o, kind, email: who, what, rows: n, at: now });
  await c.deleteMany({ orgId: o, kind, at: { $lt: new Date(now.getTime() - 30 * DAY) } });
  // The whole-company copy keeps its own older audit line (DATA_EXPORTED), written by its route.
  if (!full) await logOrgActivity({ orgId, recordType: "EXPORT", recordId: null, actorEmail: who, action: "RECORDS_DOWNLOADED", metadata: { what, records: n } });
  const [sum] = await c.aggregate([{ $match: { orgId: o, kind, email: who, at: { $gt: new Date(now.getTime() - DAY), $lte: now } } }, { $group: { _id: null, rows: { $sum: "$rows" }, files: { $sum: 1 } } }]).toArray();
  if (!full) {
    if (sum.rows < EXPORT_LIMIT) return { warned: false, rows: sum.rows };
    const { slidingWindowCheck } = await import("./rateLimit.js"); if (!(await slidingWindowCheck({ action: "export-warning", key: `${orgId}:${who}`, max: 1, windowMs: DAY })).allowed) return { warned: false, rows: sum.rows };
  }
  // An owner is told about their own export too: the person at the keyboard may not be them.
  const owners = await managersOf(orgId, { ownerOnly: true }); const others = await managersOf(orgId, { not: [who] }); const count = (full ? n : sum.rows).toLocaleString("en-US");
  await securityNotice({ orgId, to: [...owners, ...others], type: "large_export", key: randomBytes(9).toString("hex"), view: "auditTrail", title: full ? "A copy of your whole company was downloaded" : "Many records were downloaded", lines: [
    full ? `${who} downloaded a copy of all company records (${count} records).` : `${who} downloaded ${count} records in ${sum.files === 1 ? "one file" : `${sum.files} files`} within 24 hours. The last one was: ${what}.`,
    "If you expected this, you don't have to do anything.", `If not, ask ${who} about it today. You can end their sign-ins at once under Security > Sign-ins in your company.`] });
  return { warned: true, rows: sum.rows };
}
/** For routes: never slows the download and never fails it. */
export const noteExport = (x) => finishLater(recordExport(x));
