// app/api/orgs/payroll-tax/[[...path]]/route.js -- Payroll & Tax Integration Gateway (src/lib/payrollTax/*). Session +
// membership; package, release switch and role checks live in the library.
//   GET  overview | exceptions | runs?providerId | runs/{providerId}/{runId}/reconcile | vat/drafts | vat/drafts/{id}/export?format=csv|json
//   POST connect { providerId, apiKey|accountId+licenseKey, host?, businessId?, legalEntity? }   POST disconnect { providerId }   POST sync { providerId }
//   POST map { providerId, externalId, employeeId }   POST runs/{providerId}/{runId}/post
//   POST hmrc/start { vrn }   POST vat/drafts { from, to, periodKey?, adjustments? }   POST vat/drafts/{id}/request-approval { periodKey }
//   POST vat/drafts/{id}/approve-and-file { client }   POST vat/drafts/{id}/reject { reason }   POST vat/drafts/{id}/check-status
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../../lib/orgs.js";
import * as G from "../../../../../lib/payrollTax/gateway.js";
import * as V from "../../../../../lib/payrollTax/vat.js";
import { badInput } from "../../../../../lib/badInput.js";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });
const out = (r, ok = 200) => (r?.error ? json({ error: r.error, ...(r.code ? { code: r.code } : {}) }, r.status || 400) : json(r, ok));
async function handle(req, ctx) {
  try {
    const { path = [] } = await ctx.params; const method = req.method; const q = Object.fromEntries(new URL(req.url).searchParams.entries()); let body = {};
    if (method === "POST") { try { body = (await req.json()) ?? {}; } catch { body = {}; } }
    const orgId = q.orgId || body.orgId; if (!orgId) return json({ error: "orgId is required." }, 400);
    await ensureOrgIndexes(); const auth = await requireMembership(req, orgId); if (auth.error) return json({ error: auth.error }, auth.status);
    const ent = await G.entitled(orgId); if (ent.error) return out(ent);
    const base = { orgId, membership: auth.membership, actorEmail: auth.session.email }; const [a, b, c, d] = path;
    if (method === "GET") {
      if (a === "overview") return out(await G.overview(base));
      if (a === "exceptions") return out(await G.exceptions(base));
      if (a === "runs" && !b) return out(await G.providerPayRuns({ ...base, providerId: q.providerId || null }));
      if (a === "runs" && b && c && d === "reconcile") return out(await G.reconcileRun({ ...base, providerId: b, runId: c }));
      if (a === "vat" && b === "drafts" && !c) return out(await V.listDrafts(base));
      if (a === "vat" && b === "drafts" && c && d === "export") { const r = await V.exportDraft({ ...base, draftId: c, format: q.format === "json" ? "json" : "csv" }); if (r.error) return out(r); return new NextResponse(r.content, { headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.filename}"`, "Cache-Control": "no-store" } }); }
    }
    if (method === "POST") {
      if (a === "connect") return out(await G.connectWithKey({ ...base, providerId: body.providerId, input: body }));
      if (a === "disconnect") return out(await G.disconnect({ ...base, providerId: body.providerId }));
      if (a === "sync") return out(await G.sync({ ...base, providerId: body.providerId }));
      if (a === "map") return out(await G.mapEmployee({ ...base, providerId: body.providerId, externalId: body.externalId, employeeId: body.employeeId }));
      if (a === "runs" && b && c && d === "post") return out(await G.postRunToLedger({ ...base, providerId: b, runId: c }));
      if (a === "hmrc" && b === "start") return out(await V.startHmrc({ ...base, vrn: body.vrn }));
      if (a === "vat" && b === "drafts" && !c) return out(await V.prepareVatDraft({ ...base, from: body.from, to: body.to, periodKey: body.periodKey || null, adjustments: body.adjustments }), 201);
      if (a === "vat" && b === "drafts" && c && d === "request-approval") return out(await V.requestFilingApproval({ ...base, draftId: c, periodKey: body.periodKey }));
      if (a === "vat" && b === "drafts" && c && d === "approve-and-file") return out(await V.approveAndFile({ ...base, draftId: c, client: body.client || {}, req }));
      if (a === "vat" && b === "drafts" && c && d === "reject") return out(await V.rejectFiling({ ...base, draftId: c, reason: body.reason }));
      if (a === "vat" && b === "drafts" && c && d === "check-status") return out(await V.checkFilingStatus({ ...base, draftId: c }));
    }
    return json({ error: "Not found." }, 404);
  } catch (e) { const bad = badInput(e); if (bad) return bad; console.error("payroll-tax failed:", e?.message?.slice(0, 160)); return json({ error: "Request failed." }, 500); }
}
export const GET = handle; export const POST = handle;
