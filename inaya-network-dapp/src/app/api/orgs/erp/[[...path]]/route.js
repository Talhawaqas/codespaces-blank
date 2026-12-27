// app/api/orgs/erp/[[...path]]/route.js -- ERP completion SOW: one route for budgets, buying, stock planning, manufacturing, quality,
// projects, people, service, assets, privacy and reports. Session + membership first (license and package gates included); roles,
// departments, branches and states are checked in src/lib/erp/kit.js.
//   GET    {area}/me   {area}/records/{type}[/{id}]   {area}/lookup/{kind}?q   {area}/report/{name}   {area}/export/{type} (CSV)
//   POST   {area}/records/{type} { values, opId }   {area}/records/{type}/{id}/{action} { values, opId }   {area}/do/{name}
//   PUT    {area}/records/{type}/{id} { values, rev }      DELETE {area}/records/{type}/{id}
import { csvRows, noteExport } from "../../../../../lib/exportWatch.js";
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../../lib/orgs.js";
import { handle } from "../../../../../lib/erp/index.js";
import { forViewer, costsHidden, dropCostInput, NO_COSTS } from "../../../../../lib/costVisibility.js";
import { badInput } from "../../../../../lib/badInput.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });

async function run(req, { params }) {
  const seg = (await params).path || [];
  try {
    const qs = Object.fromEntries(new URL(req.url).searchParams.entries()); let body = {};
    if (req.method !== "GET") { const t = await req.text(); if (t.length > 2_000_000) return json({ error: "That is too large." }, 413); try { body = t ? JSON.parse(t) : {}; } catch { return json({ error: "The request isn't readable." }, 400); } if (!body || typeof body !== "object" || Array.isArray(body)) body = {}; }
    const orgId = typeof body.orgId === "string" ? body.orgId : qs.orgId; if (!orgId) return json({ error: "orgId is required." }, 400);
    await ensureOrgIndexes(); const auth = await requireMembership(req, orgId); if (auth.error) return json({ error: auth.error, ...(auth.code ? { code: auth.code } : {}) }, auth.status);
    // Making and shipping goods: people without a view of costs work there too (lib/costVisibility.js).
    const hidden = (seg[0] === "make" || seg[0] === "logistics") && (await costsHidden(orgId, auth.membership));
    if (hidden) { if (seg[1] === "export") return json({ error: NO_COSTS.error, code: NO_COSTS.code }, 403); if (body.values && typeof body.values === "object" && !Array.isArray(body.values)) body = { ...body, values: dropCostInput(body.values) }; }
    const r = await handle({ orgId, membership: auth.membership, actorEmail: auth.session.email }, req.method, seg, qs, body);
    if (r?.error) return json({ error: r.error, ...(r.code ? { code: r.code } : {}) }, r.status || 400);
    if (typeof r?.csv === "string") noteExport({ orgId, actorEmail: auth.session.email, what: r.name, rows: csvRows(r.csv) });
    if (typeof r?.csv === "string") return new NextResponse(r.csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${r.name}"`, "Cache-Control": "no-store" } });
    if (Buffer.isBuffer(r?.file)) { noteExport({ orgId, actorEmail: auth.session.email, what: r.name, rows: r.rows }); return new NextResponse(r.file, { headers: { "Content-Type": r.type, "Content-Disposition": `attachment; filename="${r.name}"`, "Cache-Control": "no-store" } }); }
    return json(hidden ? await forViewer(orgId, auth.membership, r ?? { ok: true }) : r ?? { ok: true });
  } catch (err) { const bad = badInput(err); if (bad) return bad; console.error("orgs/erp failed:", seg.slice(0, 3).join("/"), err?.message); return json({ error: "Something went wrong. Please try again." }, 500); }
}
export const GET = run; export const POST = run; export const PUT = run; export const DELETE = run;
