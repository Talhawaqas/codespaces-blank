// app/api/orgs/crm/sales/[[...path]]/route.js -- sales forecast, targets, areas and sales by campaign. Session + membership first;
// who may see or change what is decided in src/lib/crm/*.
//   GET forecast?start=YYYY-MM&months=6   GET options?departmentId   GET click?contactId   GET campaigns?days
//   POST areas { id?, name, leadEmail?, archived? }   POST targets { scope, ref, month, repeat?, amount }   POST campaigns { id?, name, channel, startedOn, cost }
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership, getOrgCollections, canAccessDepartment, toObjectId } from "../../../../../../lib/orgs.js";
import * as F from "../../../../../../lib/crm/forecast.js";
import * as C from "../../../../../../lib/crm/campaignSales.js";
import { badInput } from "../../../../../../lib/badInput.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });
const GETS = {
  forecast: (b, q) => F.forecast({ ...b, start: q.start, months: q.months ?? 6 }), options: (b, q) => F.salesOptions({ ...b, departmentId: q.departmentId || null }), campaigns: (b, q) => C.campaignSales({ ...b, days: q.days ?? 365 }),
  click: async (b, q) => { const { crmContacts } = await getOrgCollections(); const c = await crmContacts.findOne({ _id: toObjectId(q.contactId), orgId: toObjectId(b.orgId), deletedAt: null }); return { click: c && canAccessDepartment(b.membership, c.departmentId) ? await C.lastClick({ orgId: b.orgId, contact: c }) : null }; },
};
const POSTS = { areas: (b, input) => F.saveArea({ ...b, input }), targets: (b, input) => F.setTarget({ ...b, input }), campaigns: (b, input) => C.saveCampaign({ ...b, input }) };

async function run(req, { params }) {
  const { path = [] } = await params;
  try {
    const q = Object.fromEntries(new URL(req.url).searchParams.entries()); let body = {}; if (req.method === "POST") { try { body = (await req.json()) ?? {}; } catch { return json({ error: "The request isn't readable." }, 400); } }
    const orgId = q.orgId || body.orgId; if (!orgId || typeof orgId !== "string") return json({ error: "orgId is required." }, 400);
    await ensureOrgIndexes(); const auth = await requireMembership(req, orgId); if (auth.error) return json({ error: auth.error }, auth.status);
    const table = req.method === "POST" ? POSTS : GETS; const fn = path.length === 1 && Object.hasOwn(table, path[0]) ? table[path[0]] : null; if (!fn) return json({ error: "Not found." }, 404);
    const r = await fn({ orgId, membership: auth.membership, email: auth.session.email, actorEmail: auth.session.email }, req.method === "POST" ? body : q);
    return r?.error ? json({ error: r.error }, r.status || 400) : json(r);
  } catch (err) { const bad = badInput(err); if (bad) return bad; console.error("orgs/crm/sales failed:", path.slice(0, 2).join("/"), err?.message); return json({ error: "Something went wrong. Please try again." }, 500); }
}
export const GET = run; export const POST = run;
