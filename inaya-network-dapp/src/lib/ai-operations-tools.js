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

// --- Dec 2026 (owner decision): read-only tools for online orders, support tickets, timesheets, automations, loyalty,
// e-signatures, and WhatsApp chats (draft replies only: nothing is ever sent). Each one goes through the same access
// check as the screen it mirrors.
const lim = (v, d, m) => Math.min(Number(v) || d, m);
async function onlineOrders(args, ctx) {
  return guard(async () => {
    const { commerceAccess } = await import("./commerce/store.js");
    const denied = await commerceAccess({ orgId: ctx.orgId, membership: ctx.membership, need: "supervise" }); if (denied) return { error: denied.error, status: denied.status };
    const { getOrgCollections, toObjectId } = await import("./orgs.js"); const { salesOrders, crmContacts } = await getOrgCollections();
    const w = windowOf(args, 30);
    const q = { orgId: toObjectId(ctx.orgId), channel: { $in: ["ONLINE", "SHOPIFY", "WOOCOMMERCE"] }, deletedAt: null, orderDate: { $gte: new Date(w.from), $lte: new Date(w.to) }, ...(args.status ? { status: String(args.status).toUpperCase() } : {}) };
    const rows = await salesOrders.find(q).sort({ orderDate: -1 }).limit(500).toArray();
    const names = new Map((await crmContacts.find({ _id: { $in: rows.map((r) => r.contactId).filter(Boolean) } }, { projection: { name: 1 } }).toArray()).map((c) => [String(c._id), c.name]));
    const byStatus = {}; const byChannel = {}; let total = 0; const cur = new Set();
    for (const o of rows) { byStatus[o.status] = (byStatus[o.status] || 0) + 1; byChannel[o.channel] = (byChannel[o.channel] || 0) + 1; total += Number(o.total) || 0; if (o.currency) cur.add(o.currency); }
    const paidOf = (o) => (o.payments || []).reduce((n, p) => n + (p.kind === "REFUND" ? -p.amountMinor : p.amountMinor), 0) / 100;
    return { ...asOf(), period: w, count: rows.length, byStatus, byChannel, orderValue: r2(total), currency: [...cur].join(", ") || null,
      orders: rows.slice(0, lim(args.limit, 25, 100)).map((o) => ({ number: o.orderNumber, channel: o.channel, date: o.orderDate, customer: names.get(String(o.contactId)) || null, status: o.status, stage: o.stage || null, total: o.total, currency: o.currency, paid: r2(paidOf(o)), trackingRef: o.shipping?.trackingRef || null })) };
  });
}
async function supportTickets(args, ctx) {
  return guard(async () => {
    const { listTickets, agentSummary } = await import("./support/tickets.js"); const { getSettings } = await import("./support/settings.js");
    const settings = await getSettings(ctx.orgId);
    const r = await listTickets({ orgId: ctx.orgId, settings, membership: ctx.membership, email: ctx.email, view: args.view || "all_open", status: args.status || null, priority: args.priority || null, q: args.search || null, limit: lim(args.limit, 25, 100) });
    if (r.error) return { error: r.error, status: r.status };
    const list = (r.tickets || []).map((t) => (t.number ? t : agentSummary(t, settings)));
    const byStatus = {}; let breached = 0; for (const t of list) { byStatus[t.status] = (byStatus[t.status] || 0) + 1; if (t.sla?.state === "BREACHED") breached++; }
    return { ...asOf(), count: list.length, total: r.total ?? list.length, byStatus, slaBreached: breached,
      tickets: list.map((t) => ({ number: t.number, subject: t.subject, status: t.status, priority: t.priority, requester: t.requester?.name || t.requester?.email || null, assignee: t.assigneeEmail, createdAt: t.createdAt, sla: t.sla ? t.sla.state : null })) };
  });
}
async function timesheets(args, ctx) {
  return guard(async () => {
    const T = await import("./workforce/time.js"); const w = windowOf(args, 7);
    const r = await T.timesheet({ orgId: ctx.orgId, membership: ctx.membership, email: args.person || ctx.email, from: w.from, to: w.to });
    if (r.error) return { error: r.error, status: r.status };
    const { settings, ...rest } = r; void settings;
    let pending = null; try { const c = await T.listCorrections({ orgId: ctx.orgId, membership: ctx.membership, status: "PENDING" }); if (!c.error) pending = (c.corrections || c.items || []).length; } catch { /* managers only */ }
    return { ...asOf(), ...rest, pendingCorrections: pending };
  });
}
async function automationRuns(args, ctx) {
  return guard(async () => {
    const S = await import("./workflows/service.js");
    const wf = await S.listWorkflows({ orgId: ctx.orgId, membership: ctx.membership, email: ctx.email }); if (wf.error) return { error: wf.error, status: wf.status };
    const q = String(args.workflow || "").toLowerCase(); const pick = q ? wf.workflows.find((x) => String(x.name || "").toLowerCase().includes(q)) : null;
    if (q && !pick) return { ...asOf(), message: `No automation you can see matches "${args.workflow}".` };
    const ex = await S.listExecutions({ orgId: ctx.orgId, membership: ctx.membership, email: ctx.email, workflowId: pick?.id || null, status: args.status ? String(args.status).toUpperCase() : null, limit: lim(args.limit, 25, 100) });
    if (ex.error) return { error: ex.error, status: ex.status };
    const runs = ex.executions || ex.items || []; const byStatus = {}; for (const e of runs) byStatus[e.status] = (byStatus[e.status] || 0) + 1;
    const names = new Map(wf.workflows.map((x) => [x.id, x.name]));
    return { ...asOf(), automations: wf.workflows.map((x) => ({ name: x.name, active: x.active ?? x.status === "ACTIVE", status: x.status || null })).slice(0, 100), recentRuns: byStatus,
      runs: runs.map((e) => ({ automation: names.get(String(e.workflowId)) || e.workflowName || null, status: e.status, startedAt: e.startedAt || e.createdAt, finishedAt: e.finishedAt || null, error: e.error?.message || (typeof e.error === "string" ? e.error : null) })) };
  });
}
async function loyaltyPromotions(args, ctx) {
  return guard(async () => {
    const L = await import("./growth/loyalty.js"); const P = await import("./growth/promotions.js");
    const [liab, promos] = await Promise.all([L.loyaltyLiability({ orgId: ctx.orgId, membership: ctx.membership }), P.listPromotions({ orgId: ctx.orgId, membership: ctx.membership })]);
    if (liab?.error && promos?.error) return { error: promos.error, status: promos.status };
    const list = promos?.error ? [] : promos.promotions.filter((p) => !args.activeOnly || String(p.status).toUpperCase() === "ACTIVE");
    return { ...asOf(), loyalty: liab?.error ? null : liab, promotions: list.slice(0, lim(args.limit, 50, 300)) };
  });
}
async function signingStatus(args, ctx) {
  return guard(async () => {
    const { listSigningRequests } = await import("./signing-workflow.js");
    if (!ctx.membership) return { error: "Sign in to continue.", status: 401 };
    let rows = await listSigningRequests({ orgId: ctx.orgId });
    if (args.status) rows = rows.filter((r) => String(r.status).toUpperCase() === String(args.status).toUpperCase());
    const now = Date.now(); if (args.overdueOnly) rows = rows.filter((r) => r.deadline && Date.parse(r.deadline) < now && !["COMPLETED", "REVOKED", "REJECTED", "SUPERSEDED"].includes(String(r.status)));
    const byStatus = {}; for (const r of rows) byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    return { ...asOf(), count: rows.length, byStatus,
      requests: rows.slice(0, lim(args.limit, 25, 100)).map((r) => ({ id: String(r._id), status: r.status, createdBy: r.createdByEmail, createdAt: r.createdAt, sentAt: r.sentAt || null, deadline: r.deadline || null, completedAt: r.completedAt || null,
        signers: (r.signers || []).map((s) => ({ email: s.email || null, role: s.role || null, status: s.status, signedAt: s.signedAt || null })) })) };
  });
}
async function customerRequests(args, ctx) {
  return guard(async () => {
    const P = await import("./support/portalRequests.js");
    const r = await P.listRequests({ orgId: ctx.orgId, membership: ctx.membership, status: args.status ? String(args.status).toUpperCase() : null, customerEmail: args.customer || null, limit: lim(args.limit, 25, 100) });
    if (r.error) return { error: r.error, status: r.status };
    const now = Date.now(); let list = r.requests; if (args.overdueOnly) list = list.filter((x) => x.dueAt && Date.parse(x.dueAt) < now && !x.completedAt);
    const byStatus = {}; for (const x of list) byStatus[x.status] = (byStatus[x.status] || 0) + 1;
    return { ...asOf(), count: list.length, byStatus, requests: list.map((x) => ({ title: x.title, status: x.status, customer: x.customerEmail, dueAt: x.dueAt, createdAt: x.createdAt, completedAt: x.completedAt, progress: x.progress })) };
  });
}
async function draftWhatsappReply(args, ctx) {
  // Draft only: reads the chat (without marking it read) and hands back the context for a suggested reply.
  // It never sends anything; a person sends from the Inaya Connect inbox.
  return guard(async () => {
    const C = await import("./connect/core.js");
    const d = await C.connectAccess({ orgId: ctx.orgId, membership: ctx.membership, need: "agent" }); if (d) return { error: d.error, status: d.status };
    const c = await C.ccol(); const f = { orgId: C.oid(ctx.orgId), kind: C.K.conv };
    let conv = null;
    if (args.conversationId) { try { conv = await c.findOne({ ...f, _id: C.oid(args.conversationId) }); } catch { conv = null; } }
    if (!conv) {
      const open = await c.find({ ...f, status: "OPEN" }).sort({ lastMessageAt: -1 }).limit(50).toArray();
      const q = String(args.customer || "").toLowerCase();
      const pick = q ? open.filter((x) => String(x.profileName || "").toLowerCase().includes(q) || C.digits(x.number).endsWith(C.digits(q) || "x")) : open;
      if (!q || pick.length !== 1) return { ...asOf(), message: q ? (pick.length ? "More than one chat matches; say which one." : "No open chat matches.") : "Say which chat (customer name or conversationId).",
        openChats: (pick.length ? pick : open).slice(0, 20).map((x) => ({ conversationId: C.sid(x._id), customer: x.profileName || C.maskPhone(x.number), mode: x.mode, unread: x.unread || 0, lastMessageAt: x.lastMessageAt })) };
      conv = pick[0];
    }
    const msgs = (await c.find({ orgId: C.oid(ctx.orgId), kind: C.K.msg, convId: conv._id, direction: { $ne: "note" } }).sort({ at: -1 }).limit(20).toArray()).reverse();
    const windowOpen = !!(conv.lastInboundAt && Date.now() - new Date(conv.lastInboundAt).getTime() < 24 * 3600000);
    return { ...asOf(), draftOnly: true, conversationId: C.sid(conv._id), customer: conv.profileName || C.maskPhone(conv.number), mode: conv.mode, windowOpen,
      messages: msgs.map((m) => ({ from: m.direction === "in" || m.direction === "inbound" ? "customer" : "business", text: m.text || (m.media ? `[${m.media.mime || "file"}]` : null), at: m.at })),
      instructions: `Write a suggested reply${args.goal ? ` that ${args.goal}` : ""}. It is a DRAFT: nothing has been or will be sent. A team member reviews it and sends it from the Inaya Connect inbox.${windowOpen ? "" : " The 24-hour reply window is closed, so only an approved WhatsApp template can be sent."}` };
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
  { name: "online_orders", description: "Online store orders (own store, Shopify, WooCommerce) for a period (default: last 30 days): counts by status and channel, order value and a list. Needs commerce supervisor access.",
    parameters: { type: Type.OBJECT, properties: { from: { type: Type.STRING, description: "Start (ISO date). Default: 30 days ago." }, to: { type: Type.STRING, description: "End (ISO date). Default: now." }, status: { type: Type.STRING, description: "Only this status." }, limit: { type: Type.NUMBER, description: "Orders to list (max 100)." } } } },
  { name: "support_tickets", description: "Customer support tickets and requests the caller may see: counts by status, SLA breaches and a list. Uses the same queue and team visibility as the support console.",
    parameters: { type: Type.OBJECT, properties: { view: { type: Type.STRING, description: "all_open (default), mine, unassigned or all." }, status: { type: Type.STRING }, priority: { type: Type.STRING }, search: { type: Type.STRING, description: "Text to search for." }, limit: { type: Type.NUMBER } } } },
  { name: "timesheets", description: "A person's timesheet for a period (default: the last 7 days): hours worked, breaks, lateness and overtime. Staff see their own; managers can ask for someone in their scope.",
    parameters: { type: Type.OBJECT, properties: { person: { type: Type.STRING, description: "Email of the person. Default: the caller." }, from: { type: Type.STRING }, to: { type: Type.STRING } } } },
  { name: "automation_runs", description: "Automations (workflows) the caller may see and their recent runs: succeeded, failed or running, with errors.",
    parameters: { type: Type.OBJECT, properties: { workflow: { type: Type.STRING, description: "Automation name contains this text." }, status: { type: Type.STRING, description: "Only runs with this status, e.g. FAILED." }, limit: { type: Type.NUMBER } } } },
  { name: "loyalty_promotions", description: "Loyalty points outstanding and this month's activity, plus promotions and their status. Needs commerce access.",
    parameters: { type: Type.OBJECT, properties: { activeOnly: { type: Type.BOOLEAN, description: "Only active promotions." }, limit: { type: Type.NUMBER } } } },
  { name: "signing_status", description: "Inaya Sign e-signature requests: status counts and a list with each signer's status, optionally only overdue ones.",
    parameters: { type: Type.OBJECT, properties: { status: { type: Type.STRING }, overdueOnly: { type: Type.BOOLEAN, description: "Only unfinished requests past their deadline." }, limit: { type: Type.NUMBER } } } },
  { name: "customer_requests", description: "Customer Requests: files, forms and approvals the team asked one external customer or vendor for, with status and progress, optionally only overdue ones. Support staff only.",
    parameters: { type: Type.OBJECT, properties: { status: { type: Type.STRING }, customer: { type: Type.STRING, description: "Customer email." }, overdueOnly: { type: Type.BOOLEAN }, limit: { type: Type.NUMBER } } } },
  { name: "draft_whatsapp_reply", description: "DRAFT ONLY: reads a WhatsApp chat in the Inaya Connect inbox so you can suggest a reply. Never sends anything; a team member reviews and sends it. Needs a support role.",
    parameters: { type: Type.OBJECT, properties: { customer: { type: Type.STRING, description: "Customer name or the last digits of their number." }, conversationId: { type: Type.STRING }, goal: { type: Type.STRING, description: "What the reply should do, e.g. confirm the delivery time." } } } },
];
const IMPL = { sales_summary: salesSummary, stock_levels: stockLevels, work_orders: workOrders, payroll_summary: payrollSummary,
  online_orders: onlineOrders, support_tickets: supportTickets, timesheets, automation_runs: automationRuns, loyalty_promotions: loyaltyPromotions, signing_status: signingStatus, customer_requests: customerRequests, draft_whatsapp_reply: draftWhatsappReply };
export async function runOperationsTool(name, args, ctx) { const f = IMPL[name]; return f ? f(args || {}, ctx) : { error: `Unknown tool: ${name}` }; }
