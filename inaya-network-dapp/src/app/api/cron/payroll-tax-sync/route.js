// GET /api/cron/payroll-tax-sync -- daily: syncs every connected payroll/tax provider whose company still has the package and
// switch. One company's failure never stops the others; each attempt is a sync-run row (recordSyncRun).
import { NextResponse } from "next/server";
import { isAuthorizedCron } from "../../../../lib/cronAuth.js";
import { getOrgCollections } from "../../../../lib/orgs.js";
import { sync, entitled, PROVIDERS } from "../../../../lib/payrollTax/gateway.js";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export async function GET(req) {
  if (!isAuthorizedCron(req.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { integrationConnections } = await getOrgCollections();
  const rows = await integrationConnections.find({ providerId: { $in: Object.keys(PROVIDERS) }, status: { $in: ["ACTIVE", "AWAITING_CREDENTIALS", "ERROR"] }, credentialEnc: { $ne: null } }).limit(500).toArray();
  const res = { attempted: 0, ok: 0, failed: 0, skipped: 0 };
  for (const c of rows) {
    if (!PROVIDERS[c.providerId].available) { res.skipped++; continue; }
    const e = await entitled(String(c.orgId)); if (e.error) { res.skipped++; continue; }
    res.attempted++; const r = await sync({ orgId: String(c.orgId), providerId: c.providerId }).catch(() => ({ error: true }));
    if (r.error) res.failed++; else res.ok++;
  }
  return NextResponse.json(res);
}
