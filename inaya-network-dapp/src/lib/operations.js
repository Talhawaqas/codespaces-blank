// src/lib/operations.js -- operation identity for commands started by an action (ERX SOW 4.5).
//
// A caller that may have to retry (a queued approval, a recovering worker) passes a stable `operationId` to the domain
// command. The record that command creates stores it, and a partial unique index makes a second record with the same id
// impossible. So a double click, a repeated event, two workers, or a restart after the write always end with ONE record,
// and the caller can find that record again before it decides to retry.
//
// Records created without an operationId (every existing caller) are not indexed and behave exactly as before.
import { getOrgCollections } from "./orgs.js";

const PARTIAL = { operationId: { $type: "string" } };
let ready = null;
export async function ensureOperationIndexes() {
  if (ready) return ready;
  ready = (async () => {
    const { db, tasks, purchaseRequests, purchaseOrders } = await getOrgCollections();
    await Promise.all([db.collection("calendar_records"), tasks, purchaseRequests, purchaseOrders].map((c) =>
      c.createIndex({ orgId: 1, operationId: 1 }, { unique: true, partialFilterExpression: PARTIAL, name: "operation_unique" })));
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

/** null when absent; { error } when malformed; otherwise the id. Only letters, digits and : . _ - up to 120 characters. */
export function cleanOperationId(v) {
  if (v === undefined || v === null || v === "") return null;
  const s = String(v);
  return /^[A-Za-z0-9:._-]{8,120}$/.test(s) ? s : { error: "operationId is not valid.", status: 400 };
}
export const isDuplicateOperation = (e) => e?.code === 11000 && /operation/.test(String(e?.message || ""));
