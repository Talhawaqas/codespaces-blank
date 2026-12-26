// src/lib/erx/scan.js -- the background pass over every company that switched a workflow on (ERX SOW 4.1, 4.7).
// Bounded by time: companies are taken oldest-checked first, so a long run continues where the last one stopped. One company
// can't be scanned twice at the same moment (job lease), and a failure in one never stops the others.
import { ccol, K, sid, nowIso } from "./store.js";
import { scanCompany } from "./engine.js";
import { withJobRun } from "../jobs/run.js";
import { getOrgCollections } from "../orgs.js";

const QUIET_MS = 55 * 60000; // a company where nothing happened since its last pass is looked at once an hour (dates still move on)
async function quiet(s, at) {
  if (!s.lastFullAt || at - Date.parse(s.lastFullAt) > QUIET_MS || (s.updatedAt || "") > s.lastFullAt) return false;
  const { orgActivity } = await getOrgCollections(); return !(await orgActivity.findOne({ orgId: s.orgId, timestamp: { $gt: s.lastFullAt }, actorEmail: { $not: /^(system:|inaya-actions$)/ } }, { projection: { _id: 1 } }));
}

/** Several companies side by side (`width`): they share nothing, and most of a pass is waiting for the database. */
export async function scanAll({ budgetMs = 240000, now = () => Date.now(), width = 6 } = {}) {
  const c = await ccol(); const t0 = now(); const out = { companies: 0, scanned: 0, quiet: 0, skipped: 0, failed: 0, created: 0, executed: 0, recovered: 0 };
  const list = await c.find({ kind: K.settings, active: true }, { projection: { orgId: 1, lastFullAt: 1, updatedAt: 1 } }).sort({ lastScanAt: 1 }).limit(5000).toArray(); out.companies = list.length; let next = 0;
  const one = async (s) => {
    const started = nowIso(); if (await quiet(s, now())) { out.quiet++; await c.updateOne({ _id: s._id }, { $set: { lastScanAt: started } }); return; }
    const orgId = sid(s.orgId); const r = await withJobRun({ name: "action-scan", orgId, staleSeconds: 300, retries: 0, fn: ({ heartbeat }) => scanCompany({ orgId, heartbeat }) });
    if (r.status === "succeeded") { if (r.result?.skipped) out.skipped++; else { out.scanned++; out.created += r.result?.created || 0; out.executed += r.result?.executed || 0; out.recovered += (r.result?.recovered?.found || 0) + (r.result?.recovered?.retried || 0); } } else if (r.status === "failed") out.failed++; else out.skipped++;
    await c.updateOne({ _id: s._id }, { $set: { lastScanAt: nowIso(), ...(r.status === "succeeded" ? { lastFullAt: started } : {}) } });
  };
  const worker = async () => { while (next < list.length) { if (now() - t0 > budgetMs) { out.continues = true; return; } const s = list[next++]; try { await one(s); } catch (e) { out.failed++; console.error("action scan failed for a company:", e?.name || "error"); } } };
  await Promise.all(Array.from({ length: Math.min(width, list.length) }, worker)); return out;
}
