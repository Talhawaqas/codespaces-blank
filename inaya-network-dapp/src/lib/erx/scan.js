// src/lib/erx/scan.js -- the background pass over every company that switched a workflow on (ERX SOW 4.1, 4.7).
// Bounded by time: companies are taken oldest-checked first, so a long run continues where the last one stopped. One company
// can't be scanned twice at the same moment (job lease), and a failure in one never stops the others.
import { ccol, K, sid, nowIso } from "./store.js";
import { scanCompany } from "./engine.js";
import { withJobRun } from "../jobs/run.js";

export async function scanAll({ budgetMs = 240000, now = () => Date.now() } = {}) {
  const c = await ccol(); const t0 = now(); const out = { companies: 0, scanned: 0, skipped: 0, failed: 0, created: 0, executed: 0, recovered: 0 };
  const list = await c.find({ kind: K.settings, active: true }, { projection: { orgId: 1 } }).sort({ lastScanAt: 1 }).limit(5000).toArray(); out.companies = list.length;
  for (const s of list) {
    if (now() - t0 > budgetMs) { out.continues = true; break; }
    const orgId = sid(s.orgId); const r = await withJobRun({ name: "action-scan", orgId, staleSeconds: 300, retries: 0, fn: ({ heartbeat }) => scanCompany({ orgId, heartbeat }) });
    if (r.status === "succeeded") { if (r.result?.skipped) out.skipped++; else { out.scanned++; out.created += r.result?.created || 0; out.executed += r.result?.executed || 0; out.recovered += (r.result?.recovered?.found || 0) + (r.result?.recovered?.retried || 0); } } else if (r.status === "failed") out.failed++; else out.skipped++;
    await c.updateOne({ _id: s._id }, { $set: { lastScanAt: nowIso() } });
  }
  return out;
}
