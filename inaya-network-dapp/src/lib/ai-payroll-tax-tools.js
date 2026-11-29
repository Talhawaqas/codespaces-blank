// src/lib/ai-payroll-tax-tools.js -- Business AI tools for the Payroll & Tax Integration Gateway (SOW 1 section 8.4). They call
// the gateway's application services (src/lib/payrollTax/*), never a provider API directly, and never see credentials. Same
// tools serve the native assistant and the AI Gateway (MCP, prefix pt_). Tiers: read; pt_draft_vat_return prepares a draft
// (files nothing); pt_propose_vat_filing creates the Inaya approval request: a second authorised person files it in Inaya.
import { Type } from "@google/genai";

async function svc(ctx) {
  const G = await import("./payrollTax/gateway.js"); const e = await G.entitled(ctx.orgId); if (e.error) return { error: e.error };
  return { G, V: await import("./payrollTax/vat.js") };
}
const guard = (fn) => async (args, ctx) => { try { const s = await svc(ctx); if (s.error) return s; const r = await fn(args || {}, ctx, s); return r?.error ? { error: r.error } : r; } catch (e) { return { error: e.message || "Not available." }; } };
const base = (ctx) => ({ orgId: ctx.orgId, membership: ctx.membership, actorEmail: ctx.email });

const IMPL = {
  connections: guard(async (_a, ctx, { G }) => { const o = await G.overview(base(ctx)); if (o.error) return o; return { asOf: new Date().toISOString(), providers: o.providers.map((p) => ({ provider: p.name, category: p.category, available: p.available, status: p.connection ? p.connection.status : "NOT_CONNECTED", lastSyncAt: p.connection?.lastSyncAt || null, lastError: p.connection?.lastError?.message || null, note: p.status })), openExceptions: o.openExceptions, recentSyncs: o.syncHistory.slice(0, 5) }; }),
  provider_payroll_runs: guard(async (a, ctx, { G }) => G.providerPayRuns({ ...base(ctx), providerId: a.providerId || null, limit: a.limit || 6 })),
  payroll_reconciliation: guard(async (a, ctx, { G }) => G.reconcileRun({ ...base(ctx), providerId: a.providerId, runId: a.runId })),
  integration_exceptions: guard(async (_a, ctx, { G }) => G.exceptions(base(ctx))),
  tax_periods: guard(async (_a, ctx) => { const { ccol, oid } = await import("./commerce/store.js"); const c = await ccol(); const { canAccessFinance } = await import("./orgGates.js"); if (!canAccessFinance(ctx.membership)) return { error: "Tax information needs finance access." };
    const rows = await c.find({ orgId: oid(ctx.orgId), kind: "pt_rec", providerId: "hmrc_vat", resource: "obligation" }).sort({ "data.end": -1 }).limit(12).toArray(); return { asOf: new Date().toISOString(), source: "HMRC (last sync)", periods: rows.map((r) => ({ ...r.data, syncedAt: r.syncedAt })) }; }),
  tax_liabilities: guard(async (_a, ctx) => { const { ccol, oid } = await import("./commerce/store.js"); const c = await ccol(); const { canAccessFinance } = await import("./orgGates.js"); if (!canAccessFinance(ctx.membership)) return { error: "Tax information needs finance access." };
    const rows = await c.find({ orgId: oid(ctx.orgId), kind: "pt_rec", providerId: "hmrc_vat", resource: { $in: ["liability", "payment"] } }).sort({ syncedAt: -1 }).limit(40).toArray(); return { asOf: new Date().toISOString(), source: "HMRC (last sync)", liabilities: rows.filter((r) => r.resource === "liability").map((r) => r.data), payments: rows.filter((r) => r.resource === "payment").map((r) => r.data) }; }),
  vat_return_status: guard(async (_a, ctx, { V }) => { const r = await V.listDrafts(base(ctx)); if (r.error) return r; return { asOf: new Date().toISOString(), returns: r.drafts.slice(0, 10).map((d) => ({ id: d.id, period: `${d.from} to ${d.to}`, periodKey: d.periodKey, status: d.status, netVatDue: d.boxes.netVatDue, approval: d.approval?.status || null, filing: d.submission?.status || null, receipt: d.submission?.receipt?.formBundleNumber || null })) }; }),
  draft_vat_return: guard(async (a, ctx, { V }) => V.prepareVatDraft({ ...base(ctx), from: a.from, to: a.to, periodKey: a.periodKey || null })),
  propose_vat_filing: guard(async (a, ctx, { V }) => V.requestFilingApproval({ ...base(ctx), draftId: a.draftId, periodKey: a.periodKey })),
};
export const PAYROLL_TAX_TOOL_DECLARATIONS = [
  { name: "connections", description: "Status of the company's connected payroll and tax providers (Employment Hero, Deel, HMRC VAT, Avalara): connected or not, last sync, last error, open exceptions.", parameters: { type: Type.OBJECT, properties: {} } },
  { name: "provider_payroll_runs", description: "Pay runs synced from the external payroll provider, with gross, net, tax and employer totals. Payroll staff only.", parameters: { type: Type.OBJECT, properties: { providerId: { type: Type.STRING, enum: ["employment_hero", "deel"] }, limit: { type: Type.INTEGER, description: "Max runs, default 6." } } } },
  { name: "payroll_reconciliation", description: "Compares one provider pay run's totals with what Inaya posted to its books, and lists differences. Payroll staff only.", parameters: { type: Type.OBJECT, properties: { providerId: { type: Type.STRING, enum: ["employment_hero", "deel"] }, runId: { type: Type.STRING, description: "Provider pay run id (from provider_payroll_runs)." } }, required: ["providerId", "runId"] } },
  { name: "integration_exceptions", description: "Open problems from payroll/tax provider syncs (unmapped employees, possible double payroll, failed totals).", parameters: { type: Type.OBJECT, properties: {} } },
  { name: "tax_periods", description: "The company's UK VAT periods from HMRC: start, end, due date and whether a return was filed (as of the last sync).", parameters: { type: Type.OBJECT, properties: {} } },
  { name: "tax_liabilities", description: "UK VAT liabilities and payments reported by HMRC (as of the last sync).", parameters: { type: Type.OBJECT, properties: {} } },
  { name: "vat_return_status", description: "Inaya's VAT return drafts and filings: status, net VAT, approval and HMRC receipt.", parameters: { type: Type.OBJECT, properties: {} } },
  { name: "draft_vat_return", description: "Prepares a UK VAT return DRAFT (the nine boxes) from Inaya's sales, invoices and expenses for a period, with exceptions to review. Files nothing.", parameters: { type: Type.OBJECT, properties: { from: { type: Type.STRING, description: "Period start (YYYY-MM-DD)." }, to: { type: Type.STRING, description: "Day after the period end (YYYY-MM-DD)." }, periodKey: { type: Type.STRING, description: "HMRC period key, if known." } }, required: ["from", "to"] } },
  { name: "propose_vat_filing", description: "Asks for approval to file a VAT return draft to HMRC for a period. A different authorised person must approve and file it in Inaya; the assistant can't.", parameters: { type: Type.OBJECT, properties: { draftId: { type: Type.STRING }, periodKey: { type: Type.STRING, description: "HMRC period key (from tax_periods)." } }, required: ["draftId", "periodKey"] } },
];
export async function runPayrollTaxTool(name, args, ctx) { const f = IMPL[name]; return f ? f(args, ctx) : { error: `Unknown tool: ${name}` }; }
