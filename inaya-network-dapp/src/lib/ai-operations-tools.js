// src/lib/ai-operations-tools.js -- Business AI tools for Sales/POS, stock, work orders and payroll (owner request 28 Nov 2026:
// these were gaps in the native assistant). Read-only. Every tool goes through an existing permission-checked service:
// the Analytics datasets (src/lib/analytics/datasets.js: role, department and branch filters, the same rows Power BI sees)
// and Payroll (src/lib/payroll/store.js: payroll staff only). The same tools serve the native assistant and the AI Gateway (MCP).
import { Type } from "@google/genai";

const DAY = 86400000;
const iso = (d) => new Date(d).toISOString();
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const MAX_ROWS = 20000;

async function readAll({ orgId, membership, name, query = {}, cap = MAX_ROWS }) {
  const { readDataset } = await import("./analytics/datasets.js");
  const rows = []; let cursor = null; let truncated = false;
  do {
    const page = await readDataset({ orgId, membership, name, query: { ...query, limit: 5000, ...(cursor ? { cursor } : {}) } });
    rows.push(...page.rows); cursor = page.next;
    if (rows.length >= cap) { truncated = !!cursor; break; }
  } while (cursor);
  return { rows, truncated };
}
function windowOf(args, defDays = 1) {
  const to = args.to ? new Date(args.to) : new Date(); const from = args.from ? new Date(args.from) : new Date(to.getTime() - defDays * DAY);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) throw Object.assign(new Error("Give a valid date range (from before to)."), { status: 400 });
  if (to - from > 366 * DAY) throw Object.assign(new Error("Ask for at most one year at a time."), { status: 400 });
  return { from: iso(from), to: iso(to) };
}
async function branchNames(orgId, membership) {
  try { const { rows } = await readAll({ orgId, membership, name: "branches", cap: 2000 }); return new Map(rows.map((b) => [b.id, b.name || b.id])); } catch { return new Map(); }
}
const asOf = () => ({ asOf: new Date().toISOString(), source: "Inaya Business OS (live)" });
async function guard(fn) {
  try { return await fn(); } catch (e) { return { error: e.message || "Not available.", ...(e.status ? { status: e.status } : {}) }; }
}

async function salesSummary(args, ctx) {
  return guard(async () => {
    const w = windowOf(args, 1); const names = await branchNames(ctx.orgId, ctx.membership);
    const { rows, truncated } = await readAll({ ...ctx, name: "sales_lines", query: w });
    const by = String(args.groupBy || "branch"); const groups = new Map(); const totals = { netSales: 0, grossSales: 0, discounts: 0, tax: 0, units: 0, sales: new Set(), currency: new Set() };
    const branchQ = String(args.branch || "").toLowerCase();
    for (const r of rows) {
      if (r.isVoided) continue;
      const bname = names.get(r.branchId) || r.branchId || "Unknown branch"; if (branchQ && !String(bname).toLowerCase().includes(branchQ)) continue;
      const key = by === "day" ? String(r.completedAt).slice(0, 10) : by === "product" ? (r.productName || r.sku || "Unnamed product") : by === "cashier" ? (r.cashierEmail || "Unknown") : bname;
      const g = groups.get(key) || { key, netSales: 0, grossSales: 0, discounts: 0, tax: 0, units: 0, sales: new Set() };
      for (const t of [g, totals]) { t.netSales += r.netSales || 0; t.grossSales += r.grossSales || 0; t.discounts += r.discounts || 0; t.tax += r.tax || 0; t.units += r.quantity || 0; t.sales.add(r.saleId); }
      if (r.currency) totals.currency.add(r.currency); groups.set(key, g);
    }
    let refunds = 0; try { const rf = await readAll({ ...ctx, name: "sales_refunds", query: w, cap: 5000 }); refunds = rf.rows.reduce((n, x) => n + (x.refundTotal ?? x.total ?? 0), 0); } catch { /* refunds need the same access; skip if not allowed */ }
    const list = [...groups.values()].map((g) => ({ [by]: g.key, netSales: r2(g.netSales), grossSales: r2(g.grossSales), discounts: r2(g.discounts), tax: r2(g.tax), units: r2(g.units), transactions: g.sales.size })).sort((a, b) => b.netSales - a.netSales).slice(0, Math.min(Number(args.limit) || 25, 100));
    return { ...asOf(), period: w, currency: [...totals.currency].join(", ") || null, totals: { netSales: r2(totals.netSales), grossSales: r2(totals.grossSales), discounts: r2(totals.discounts), tax: r2(totals.tax), units: r2(totals.units), transactions: totals.sales.size, refunds: r2(refunds) }, groupedBy: by, groups: list, note: truncated ? "Very large period: only the first 20,000 sale lines were counted. Ask for a shorter range." : "Point-of-sale sales, excluding voided sales; net sales exclude tax." };
  });
}
async function stockLevels(args, ctx) {
  return guard(async () => {
    const names = await branchNames(ctx.orgId, ctx.membership);
    const [{ rows: bal }, { rows: prods }] = await Promise.all([readAll({ ...ctx, name: "stock_balances" }), readAll({ ...ctx, name: "products" })]);
    const pmap = new Map(prods.map((p) => [p.id, p])); const q = String(args.product || "").toLowerCase(); const branchQ = String(args.branch || "").toLowerCase();
    let out = bal.map((b) => { const p = pmap.get(b.productId) || {}; return { product: p.name || "Unknown product", sku: p.sku || null, branch: names.get(b.branchId) || b.branchId, onHand: b.quantity, reorderAt: p.reorderAt ?? p.reorderPoint ?? null }; })
      .filter((x) => (!q || `${x.product} ${x.sku || ""}`.toLowerCase().includes(q)) && (!branchQ || String(x.branch).toLowerCase().includes(branchQ)));
    if (args.lowStockOnly) out = out.filter((x) => (x.reorderAt !== null && x.onHand <= x.reorderAt) || x.onHand <= 0);
    out.sort((a, b) => a.onHand - b.onHand);
    return { ...asOf(), items: out.slice(0, Math.min(Number(args.limit) || 50, 200)), matched: out.length, note: args.lowStockOnly ? "Items at or below their reorder point, or out of stock." : "Units on hand now, per branch." };
  });
}
async function workOrders(args, ctx) {
  return guard(async () => {
    const names = await branchNames(ctx.orgId, ctx.membership);
    const { rows } = await readAll({ ...ctx, name: "work_orders", query: windowOf(args, 365) });
    const now = Date.now(); const open = (s) => !["COMPLETED", "CLOSED", "DELIVERED", "CANCELLED"].includes(String(s));
    let list = rows.filter((r) => !r.isArchived);
    if (args.status) list = list.filter((r) => String(r.status).toUpperCase() === String(args.status).toUpperCase());
    if (args.overdueOnly) list = list.filter((r) => open(r.status) && r.dueAt && Date.parse(r.dueAt) < now);
    if (args.unassignedOnly) list = list.filter((r) => open(r.status) && !r.assignees);
    const byStatus = {}; for (const r of list) byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    return { ...asOf(), count: list.length, byStatus, orders: list.sort((a, b) => String(a.dueAt || "9").localeCompare(String(b.dueAt || "9"))).slice(0, Math.min(Number(args.limit) || 25, 100)).map((r) => ({ number: r.number, type: r.type, status: r.status, priority: r.priority, branch: names.get(r.branchId) || r.branchId, assignees: r.assignees, dueAt: r.dueAt, overdue: !!(r.dueAt && open(r.status) && Date.parse(r.dueAt) < now) })) };
  });
}
async function payrollSummary(args, ctx) {
  return guard(async () => {
    const P = await import("./payroll/store.js");
    const list = await P.listRuns({ orgId: ctx.orgId, membership: ctx.membership }); if (list.error) return { error: list.error };
    const runs = list.runs.filter((r) => r.status !== "CANCELLED");
    const pick = args.period ? runs.find((r) => r.period === args.period) : runs[0];
    if (!pick) return { ...asOf(), message: args.period ? `No payroll for ${args.period}.` : "No payroll has been prepared yet." };
    const full = await P.getRun({ orgId: ctx.orgId, membership: ctx.membership, runId: pick.id }); if (full.error) return { error: full.error };
    const prev = runs.find((r) => r.period < pick.period);
    const exceptions = [...(pick.warnings || []), ...full.slips.filter((s) => s.attendance?.unpaidDays).map((s) => `${s.employeeName}: ${s.attendance.unpaidDays} unpaid day(s)`), ...full.slips.filter((s) => s.net < 0).map((s) => `${s.employeeName}: negative net pay`)];
    const liab = {}; for (const s of full.slips) { for (const d of s.deductions) if (!["LOAN", "DED", "ADJ_D", "UNPAID"].includes(d.code)) liab[d.label] = r2((liab[d.label] || 0) + d.amount); for (const e of s.employer) liab[e.label] = r2((liab[e.label] || 0) + e.amount); }
    return { ...asOf(), period: pick.period, status: pick.status, employees: pick.employees, currency: full.slips[0]?.currency || null, totals: pick.totals, liabilities: liab, exceptions,
      previous: prev ? { period: prev.period, totals: prev.totals, change: prev.totals && pick.totals ? { gross: r2(pick.totals.gross - prev.totals.gross), net: r2(pick.totals.net - prev.totals.net), tax: r2(pick.totals.tax - prev.totals.tax), employerCost: r2(pick.totals.employerCost - prev.totals.employerCost) } : null } : null,
      ...(args.includeEmployees ? { perEmployee: full.slips.map((s) => ({ name: s.employeeName, gross: s.gross, tax: s.tax, deductions: s.totalDeductions, net: s.net })) } : {}),
      note: "Payroll figures follow the rules the company confirmed; bank details are never included." };
  });
}

export const OPERATIONS_TOOL_DECLARATIONS = [
  { name: "sales_summary", description: "Point-of-sale sales for a period (default: the last 24 hours): net and gross sales, discounts, tax, units, transactions and refunds, grouped by branch, day, product or cashier. Only branches the caller may see.",
    parameters: { type: Type.OBJECT, properties: { from: { type: Type.STRING, description: "Start (ISO date/time). Default: 24 hours ago." }, to: { type: Type.STRING, description: "End (ISO date/time). Default: now." }, groupBy: { type: Type.STRING, enum: ["branch", "day", "product", "cashier"], description: "How to group. Default branch." }, branch: { type: Type.STRING, description: "Only branches whose name contains this text." }, limit: { type: Type.INTEGER, description: "Max groups, default 25, max 100." } } } },
  { name: "stock_levels", description: "Current stock on hand per product and branch, optionally only items at or below their reorder point. Only branches the caller may see.",
    parameters: { type: Type.OBJECT, properties: { product: { type: Type.STRING, description: "Product name or SKU contains this text." }, branch: { type: Type.STRING, description: "Branch name contains this text." }, lowStockOnly: { type: Type.BOOLEAN, description: "Only low or out-of-stock items." }, limit: { type: Type.INTEGER, description: "Max items, default 50, max 200." } } } },
  { name: "work_orders", description: "Work and repair orders (Manage Orders): counts by status and a list, optionally only overdue or unassigned open orders. Needs Manage Orders access.",
    parameters: { type: Type.OBJECT, properties: { status: { type: Type.STRING, description: "Only this status." }, overdueOnly: { type: Type.BOOLEAN, description: "Only open orders past their due date." }, unassignedOnly: { type: Type.BOOLEAN, description: "Only open orders with no technician." }, from: { type: Type.STRING, description: "Created on/after (ISO). Default: a year ago." }, to: { type: Type.STRING, description: "Created before (ISO). Default: now." }, limit: { type: Type.INTEGER, description: "Max orders, default 25, max 100." } } } },
  { name: "payroll_summary", description: "The latest (or a given month's) payroll run: status, totals, tax and contribution liabilities, exceptions (unpaid leave, negative net pay, warnings) and the change from the previous run. Payroll staff only.",
    parameters: { type: Type.OBJECT, properties: { period: { type: Type.STRING, description: "Month as YYYY-MM. Default: the latest run." }, includeEmployees: { type: Type.BOOLEAN, description: "Also list each employee's gross, tax, deductions and net." } } } },
];
const IMPL = { sales_summary: salesSummary, stock_levels: stockLevels, work_orders: workOrders, payroll_summary: payrollSummary };
export async function runOperationsTool(name, args, ctx) { const f = IMPL[name]; return f ? f(args || {}, ctx) : { error: `Unknown tool: ${name}` }; }
