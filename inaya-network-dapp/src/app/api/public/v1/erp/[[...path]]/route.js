// app/api/public/v1/erp -- open API (ERP completion SOW, item 65). See src/lib/erp/openApi.js and /docs/api.
import { publicRoute } from "../../_lib.js";
import { erpApi } from "../../../../../../lib/erp/openApi.js";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const run = (req, ctx) => publicRoute(req, ctx, {}, async (a) => { const r = await erpApi({ orgId: a.orgId, membership: a.membership, actorEmail: a.email }, req.method, a.params.path || [], a.query, a.body && typeof a.body === "object" && !Array.isArray(a.body) ? a.body : {}); if (r?.error) throw Object.assign(new Error(r.error), { status: r.status || 400, code: r.code, errors: r.errors }); return r; });
export const GET = run; export const POST = run; export const PUT = run; export const DELETE = run;
