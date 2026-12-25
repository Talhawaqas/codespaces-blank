// src/lib/ai-module-tools.js -- Business AI: read-only tools for the modules the business chat could not yet see
// (owner request 13 Dec 2026: "the Inaya Business AI covers all modules"). Each tool calls the module's own service
// and that module's own access check, so the assistant never sees more than the person could open on screen.
// Nothing here writes, sends or approves anything.
import { Type } from "@google/genai";

const asOf = () => ({ asOf: new Date().toISOString(), source: "Inaya Business OS (live)" });
const denied = (msg) => ({ error: msg, status: 403 });
async function guard(fn) {
  try { const r = await fn(); return r && r.error ? { error: r.error, ...(r.status ? { status: r.status } : {}) } : { ...r, ...asOf() }; }
  catch (e) { return { error: e.message || "Not available.", ...(e.status ? { status: e.status } : {}) }; }
}
const countBy = (rows, f) => rows.reduce((m, r) => { const k = f(r) || "UNKNOWN"; m[k] = (m[k] || 0) + 1; return m; }, {});

const IMPL = {
  /** The eleven ERP screens (budgets, contracts, shipments, shop jobs, quality, project hours, hiring, service, vehicles, reports, privacy). */
  async erp_records(args, ctx) { return guard(async () => (await import("./erp/assistant.js")).askRecords(args, ctx)); },
  async erp_report(args, ctx) { return guard(async () => (await import("./erp/assistant.js")).askReport(args, ctx)); },

  /** Customer growth: repeat customers going quiet, and unusual sales patterns. Commerce supervisors. */
  async customer_growth(args, { orgId, membership }) {
    return guard(async () => {
      const G = await import("./growth/assistant.js");
      if (args.view === "unusual") { const u = await G.unusualPatterns({ orgId, membership }); return u?.error ? u : { unusual: u }; }
      const r = await G.atRiskCustomers({ orgId, membership, limit: Math.min(Number(args.limit) || 10, 25) });
      if (r?.error) return r;
      return { atRisk: r.customers.map(({ name, purchases, spend, usualGapDays, silentDays, why, suggestion }) => ({ name, purchases, spend, usualGapDays, silentDays, why, suggestion })), rule: r.rule };
    });
  },

  /** Supplier payments (escrow): status counts and open milestones. Escrow access only. */
  async supplier_payments(args, { orgId, membership }) {
    return guard(async () => {
      const { canAccessEscrow } = await import("./orgs.js");
      if (!canAccessEscrow(membership)) return denied("You don't have supplier-payment (escrow) access.");
      const { listEscrows } = await import("./escrow-workflow.js");
      const rows = await listEscrows({ orgId });
      const open = rows.filter((e) => !["RELEASED", "CANCELLED", "COMPLETED", "REFUNDED"].includes(e.status));
      return {
        total: rows.length, byStatus: countBy(rows, (e) => e.status),
        open: open.slice(0, 15).map((e) => ({ id: String(e._id), currency: e.currency, totalAmount: e.totalAmount, status: e.status, expiresAt: e.expiresAt || null,
          milestonesPending: (e.milestones || []).filter((m) => m.status !== "RELEASED").length, disputes: (e.disputes || []).length })),
      };
    });
  },

  /** Production: open production orders the person's departments may see, and material shortfalls. */
  async production(args, { orgId, membership }) {
    return guard(async () => {
      const { getOrgCollections, toObjectId, canAccessDepartment } = await import("./orgs.js");
      const P = await import("./production.js");
      const { productionOrders } = await getOrgCollections();
      const orders = (await productionOrders.find({ orgId: toObjectId(orgId), deletedAt: null }).sort({ createdAt: -1 }).limit(500).toArray()).filter((o) => canAccessDepartment(membership, o.departmentId));
      const names = await P.productionNames(orgId, orders);
      const list = orders.map((o) => P.serializeProductionOrder(o, names));
      const plan = await P.materialsPlan({ orgId, membership });
      return { byStatus: countBy(list, (o) => o.status), recent: list.slice(0, 15).map((o) => ({ orderNumber: o.orderNumber, product: o.productName, quantity: o.quantity, status: o.status, dueDate: o.dueDate || null })),
        shortages: plan.slice(0, 15).map((s) => ({ product: s.productName, sku: s.sku, short: s.short, unit: s.unit, orders: s.orders })) };
    });
  },

  /** Stock control: stock movements (transfers, counts, adjustments, receipts) for a period. Uses the Analytics dataset access. */
  async stock_movements(args, { orgId, membership }) {
    return guard(async () => {
      const { readDataset } = await import("./analytics/datasets.js");
      const to = args.to ? new Date(args.to) : new Date(); const from = args.from ? new Date(args.from) : new Date(to.getTime() - 7 * 86400000);
      const page = await readDataset({ orgId, membership, name: "stock_movements", query: { from: from.toISOString(), to: to.toISOString(), limit: 5000 } });
      const rows = page.rows || [];
      return { from: from.toISOString(), to: to.toISOString(), movements: rows.length, truncated: !!page.next, byType: countBy(rows, (r) => r.type || r.reason || r.kind) };
    });
  },

  /** Time, rota and commissions: hours, shifts and commission for managers; own commission for staff. */
  async workforce(args, { orgId, membership }) {
    return guard(async () => {
      if (args.view === "commissions") {
        const { commissionSummary } = await import("./workforce/commissions.js");
        return await commissionSummary({ orgId, membership, month: args.month });
      }
      const { workforceReport } = await import("./workforce/analytics.js");
      return await workforceReport({ orgId, membership, from: args.from, to: args.to });
    });
  },

  /** Storage and IT: storage use, nodes and policies. Storage access only. */
  async storage_it(args, { orgId, membership }) {
    return guard(async () => {
      const { canAccessStorage } = await import("./orgs.js");
      if (!canAccessStorage(membership)) return denied("You don't have storage and IT access.");
      const { getOrgStorageOverview } = await import("./storage-manager.js");
      return { overview: await getOrgStorageOverview(orgId) };
    });
  },

  /** Integrations: which connections are set up, their status, last sync and errors. Managers only. */
  async integrations(args, { orgId, membership }) {
    return guard(async () => {
      const { canManageOrg } = await import("./orgs.js");
      if (!canManageOrg(membership)) return denied("Only owners and admins can see integrations.");
      const { getOrgIntegrations } = await import("./integrations.js");
      const all = await getOrgIntegrations(orgId);
      const set = all.filter((i) => i.status !== "NOT_CONFIGURED");
      return { configured: set.map((i) => ({ provider: i.name || i.id, status: i.status, lastSyncAt: i.lastSyncAt, errorCount: i.errorCount })), available: all.length };
    });
  },

  /** ERX (beta): the same actions the person sees on screen, with a link to each. Reads only: deciding happens on the screen. */
  async action_inbox(args, { orgId, membership, email }) {
    return guard(async () => {
      const { isFeatureEnabled } = await import("./featureFlags.js");
      if (!(await isFeatureEnabled("FEATURE_ERX", orgId))) return { error: "ERX isn't switched on for this company.", status: 403 };
      const I = await import("./erx/inbox.js"); const m = { ...membership, email: membership?.email || email }; const url = (id) => `/business?view=actionInbox&record=${id}`;
      const slim = (a) => ({ number: a.number, title: a.title, summary: a.summary, state: a.stateLabel, module: a.module, record: a.receipt?.number || null, youMayDecide: !!a.canApprove, link: url(a.id) });
      if (args.number) { const r = await I.findByReceipt({ orgId, membership: m, q: args.number }); if (r.error) return r; if (!r.items.length) return { error: "No action or record with that number that you can see.", status: 404 }; const d = await I.detail({ orgId, membership: m, proposalId: r.items[0].id }); const a = d.action; return { action: { ...slim(a), sum: a.workings, evidence: a.evidence.map(({ label, value, detail }) => ({ label, value, detail })), options: a.alternatives, missing: a.missing.map((x) => x.text), expected: a.expected, outcome: a.outcome?.detail || null }, note: "To let the person approve it here, call mod_action_prepare. Changing or dismissing happens on the action's own screen." }; }
      const r = await I.inbox({ orgId, membership: m, tab: ["waiting", "tracking", "done"].includes(args.view) ? args.view : "waiting", limit: 10 });
      return { actions: r.items.map(slim), counts: r.counts, stopped: r.stopped, note: "Approving, changing or dismissing happens on the action's own screen." };
    });
  },

  /**
   * "Approve the milk transfer": puts the exact action with an Approve button in the chat. The assistant itself can't approve
   * anything: the person presses the button, and their own request goes through the same check as the button on the screen
   * (role, version, records looked at again). So text in a record or a document can never talk the assistant into approving.
   */
  async action_prepare(args, { orgId, membership, email, cards }) {
    return guard(async () => {
      const { isFeatureEnabled } = await import("./featureFlags.js"); if (!(await isFeatureEnabled("FEATURE_ERX", orgId))) return { error: "ERX isn't switched on for this company.", status: 403 };
      const I = await import("./erx/inbox.js"); const m = { ...membership, email: membership?.email || email }; if (!args.number) return { error: "Say which action, by its number (ACT-00012). mod_action_inbox lists them.", status: 400 };
      const r = await I.findByReceipt({ orgId, membership: m, q: args.number }); if (r.error) return r; if (!r.items.length) return { error: "No action with that number that you can see.", status: 404 }; const { action: a } = await I.detail({ orgId, membership: m, proposalId: r.items[0].id }); const link = `/business?view=actionInbox&record=${a.id}`;
      if (!a.canApprove) return { ready: false, number: a.number, title: a.title, state: a.stateLabel, why: a.whyNot || (a.missing.length ? a.missing.map((x) => x.text).join(" ") : a.receipt ? `Already done: ${a.receipt.number}.` : "There is nothing to approve."), link };
      if (!cards) return { ready: false, number: a.number, title: a.title, why: "It can be approved on its own screen.", link };
      if (!cards.some((c) => c.id === a.id)) cards.push({ kind: "erx.approve", id: a.id, number: a.number, version: a.version, contentHash: a.contentHash, title: a.title, button: `${a.action.label}${a.action.amount ? ` for ${a.action.amount}` : ""}`, now: a.preview?.before || [], after: a.preview?.after || [], message: a.preview?.message || null, warnings: a.cautions || [], link });
      return { ready: true, number: a.number, title: a.title, does: a.preview?.after || [], warnings: a.cautions || [], link, note: "Nothing is approved yet. A box with an Approve button is shown under your answer. Say in one sentence what it does, name any warning, and ask the person to press the button. Never say it was approved." };
    });
  },

  /** Customization Studio: whether a draft is waiting, what is live and recent versions. Owners and admins. */
  async studio(args, { orgId, membership }) {
    return guard(async () => {
      const { getStudio } = await import("./customization/studio.js");
      const s = await getStudio({ orgId, membership });
      return { draftWaiting: !!s.draft, publishedVersion: s.published?.version ?? null, history: s.history.slice(0, 5).map((h) => ({ version: h.version, at: h.at, note: h.note })),
        howToPublish: "Save draft & preview first; Publish turns on once a draft is saved and makes it live for everyone." };
    });
  },
};

export const MODULE_TOOL_DECLARATIONS = [
  { name: "customer_growth", description: "Customer growth: repeat customers who have gone quiet (with why and a suggested action), or unusual sales patterns. Needs commerce supervisor access. Suggests only; sends nothing.",
    parameters: { type: Type.OBJECT, properties: { view: { type: Type.STRING, enum: ["at_risk", "unusual"] }, limit: { type: Type.INTEGER, description: "Max customers, default 10." } } } },
  { name: "supplier_payments", description: "Supplier payments (escrow): counts by status and open payments with pending milestones and disputes. Needs supplier-payment access.", parameters: { type: Type.OBJECT, properties: {} } },
  { name: "production", description: "Production: production orders by status, recent orders and material shortfalls for open orders. Only the caller's departments.", parameters: { type: Type.OBJECT, properties: {} } },
  { name: "stock_movements", description: "Stock control: stock movements (transfers, counts, adjustments, receipts) in a period, default the last 7 days, grouped by type.",
    parameters: { type: Type.OBJECT, properties: { from: { type: Type.STRING, description: "ISO date." }, to: { type: Type.STRING, description: "ISO date." } } } },
  { name: "workforce", description: "Time, rota and commissions. view 'hours' (default): managers' report of hours, shifts and sales per person for a period. view 'commissions': a month's commission (managers see their branches, staff see their own).",
    parameters: { type: Type.OBJECT, properties: { view: { type: Type.STRING, enum: ["hours", "commissions"] }, from: { type: Type.STRING }, to: { type: Type.STRING }, month: { type: Type.STRING, description: "YYYY-MM for commissions." } } } },
  { name: "storage_it", description: "Storage and IT: storage used, storage nodes and storage policies. Needs storage access.", parameters: { type: Type.OBJECT, properties: {} } },
  { name: "integrations", description: "Integrations the company has set up (accounting, payroll, shop platforms and others): status, last sync and error counts. Owners and admins.", parameters: { type: Type.OBJECT, properties: {} } },
  { name: "action_inbox", description: "ERX: what Inaya found in the company's records and proposes (for example a branch running out of stock), what waits for a decision, what is in progress and what it led to. Pass a number (ACT-00012, TR-00003) for one action with its sum and evidence. Returns a link that opens the same action on screen. Reads only.",
    parameters: { type: Type.OBJECT, properties: { view: { type: Type.STRING, enum: ["waiting", "tracking", "done"] }, number: { type: Type.STRING, description: "An action or record number." } } } },
  { name: "action_prepare", description: "ERX: when the person asks to approve or do one proposed action, shows that action with an Approve button in the chat. It approves nothing itself: the person presses the button. Find the number with mod_action_inbox first; when several fit, ask which one.",
    parameters: { type: Type.OBJECT, properties: { number: { type: Type.STRING, description: "The action's number, like ACT-00012." } }, required: ["number"] } },
  { name: "erp_records", description: "Records of the ERP screens. type is one of: budget, company, revrec (income over time), taxreturn, asset (fixed asset) | rfq (request for quotes), contract | shipment, trip, carrier, consign, dropship, tradeDoc (customs papers) | workcentre (machine), mjob (shop job), subcon (outside work), eco (design change) | ncr (quality problem), capa (corrective action), gauge, safetyplan | plan (project plan), ptime (project hours), pcost, psub (subcontract) | benefit, job (open position), candidate, goal, review, course | svc (service contract), chat (Facebook and Instagram) | equipment, vehicle | form, answer | dsar (privacy request), breach, screening (checked names). Reads only; shows what this person may see.",
    parameters: { type: Type.OBJECT, properties: { type: { type: Type.STRING }, search: { type: Type.STRING, description: "Words or a number to look for." }, status: { type: Type.STRING, description: "Only this status, as an earlier answer spelled it." } }, required: ["type"] } },
  { name: "erp_report", description: "A ready report of the ERP screens. report is one of: budget, cash_forecast, cash_flow, month_end, assets, tax_dates, credit, group | contract_dates, spending | on_the_way, branch_stock, abc | make_plan, schedule, machine_performance | quality | projects, workload | hiring, reviews, staff_plan | service | equipment_outlook, vehicles | predictions | privacy. Reads only.",
    parameters: { type: Type.OBJECT, properties: { report: { type: Type.STRING }, from: { type: Type.STRING, description: "YYYY-MM-DD" }, to: { type: Type.STRING, description: "YYYY-MM-DD" }, year: { type: Type.STRING } }, required: ["report"] } },
  { name: "studio", description: "Customization Studio: whether a draft is waiting to be published, the live version and recent versions. Owners and admins.", parameters: { type: Type.OBJECT, properties: {} } },
];

export async function runModuleTool(name, args, ctx) { const f = IMPL[name]; return f ? f(args || {}, ctx) : { error: `Unknown tool: ${name}` }; }

export const MODULE_TOOL_INSTRUCTION = `You ALSO have module tools (prefixed mod_) for the rest of Inaya Business OS: mod_customer_growth (quiet repeat customers, unusual patterns), mod_supplier_payments (escrow), mod_production (production orders, shortfalls), mod_stock_movements (stock control), mod_workforce (time, rota, commissions), mod_storage_it, mod_integrations, mod_action_inbox (proposed actions, their evidence and results; always give the link), mod_action_prepare (shows one of them with an Approve button when the person asks to approve it; the person presses it, so never say you approved or created anything), mod_studio (Customization Studio), and mod_erp_records with mod_erp_report for budgets, cash forecast, fixed assets, tax dates, contracts, quotes, shipments, shop jobs, quality problems, project hours and profit, hiring, reviews, service contracts, equipment, vehicles and privacy requests (use a report for totals and a list for single records; give the link; a forecast or prediction is an estimate: say so). None of them changes anything; each applies that module's own access rules, so if a tool says the person lacks access, tell them which access they need instead of guessing.`;
