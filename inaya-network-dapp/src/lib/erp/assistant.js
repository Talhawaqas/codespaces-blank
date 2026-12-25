// src/lib/erp/assistant.js -- what Inaya's assistant may read from the eleven ERP screens (docs/erp-completion/SOW.md).
// It asks the same place as the screens (lib/erp/index.js `handle`, GET only) as the person who asks, so roles, departments,
// branches and the company's package decide what comes back. Secrets and private links never leave.
import { handle, TYPES } from "./index.js";
import { moduleGate } from "../moduleGate.js";

const VIEW = { finance: "finPlan", sourcing: "sourcing", logistics: "logistics", make: "manufacturing", quality: "qualitySafety", projects: "projectControl", people: "talent", service: "serviceContracts", assets: "fleet", reports: "reportBuilder", privacy: "privacyDesk" };
export const RECORDS = Object.entries(TYPES).filter(([, d]) => VIEW[d.area]).map(([k]) => k);
/** Reports the assistant can read, in words. Those that need a choice first (one project, one form) aren't here. */
export const ASK = { budget: ["finance", "budget compared with reality"], cash_forecast: ["finance", "expected cash per week"], cash_flow: ["finance", "cash flow statement"], month_end: ["finance", "which months are closed"], assets: ["finance", "book value and depreciation of fixed assets"], tax_dates: ["finance", "tax dates"], credit: ["finance", "customers and their credit limits"], group: ["finance", "accounts of all companies together"], contract_dates: ["sourcing", "contracts that need a decision"], spending: ["sourcing", "spending per supplier and category"], on_the_way: ["logistics", "goods on the way"], branch_stock: ["logistics", "which branch should send stock to which"], abc: ["logistics", "important and dead stock"], make_plan: ["make", "what to make and buy, and when"], schedule: ["make", "jobs per machine"], machine_performance: ["make", "how well machines did (OEE)"], quality: ["quality", "quality problems, costs and tools"], projects: ["projects", "all projects: budget, profit, state"], workload: ["projects", "who has time"], hiring: ["people", "applicants per stage"], reviews: ["people", "performance reviews"], staff_plan: ["people", "planned and real staff"], service: ["service", "service contracts and answer times"], equipment_outlook: ["assets", "equipment likely to fail or due for service"], vehicles: ["assets", "cost per vehicle"], predictions: ["reports", "sales and stock predictions"], privacy: ["privacy", "privacy requests, breaches and checked names"] };
const REPORT = { cash_forecast: "forecast", cash_flow: "cashflow", month_end: "months", tax_dates: "taxCalendar", contract_dates: "contracts", spending: "spend", on_the_way: "tower", branch_stock: "branches", make_plan: "plan", machine_performance: "oee", quality: "summary", projects: "portfolio", workload: "people", staff_plan: "staffPlan", service: "summary", equipment_outlook: "outlook", vehicles: "fleet", privacy: "summary" };

const HIDE = /token|secret|password|key$|url$|^link|^_/i; const LONG = 25;
/** Cuts lists short and leaves out keys and private links. `cut` says so, so the assistant doesn't call it the whole list. */
export function trim(v, st = { cut: false }, depth = 0) {
  if (Array.isArray(v)) { if (v.length > LONG) st.cut = true; return v.slice(0, LONG).map((x) => trim(x, st, depth + 1)); }
  if (v && typeof v === "object") { if (depth > 5) return undefined; return Object.fromEntries(Object.entries(v).filter(([k, x]) => !HIDE.test(k) && x !== null && x !== "" && x !== undefined).map(([k, x]) => [k, trim(x, st, depth + 1)])); }
  return typeof v === "string" ? v.slice(0, 400) : v;
}
const gate = async (ctx, area) => { const g = await moduleGate({ url: `https://inaya.local/api/orgs/erp/${area}` }, ctx.orgId); return g ? { error: g.error, status: 403 } : null; };
const as = ({ orgId, membership, email }) => ({ orgId, membership, actorEmail: String(membership?.email || email || "").toLowerCase() });

export async function askRecords(args, ctx) {
  const d = Object.hasOwn(TYPES, String(args.type)) ? TYPES[args.type] : null; if (!d || !VIEW[d.area]) return { error: `Choose a type: ${RECORDS.join(", ")}.` }; const g = await gate(ctx, d.area); if (g) return g;
  const r = await handle(as(ctx), "GET", [d.area, "records", args.type], { q: args.search, status: args.status, limit: LONG }); if (r.error) return r; const st = { cut: r.total > LONG }; const link = (id) => `/business?view=${VIEW[d.area]}&record=${id}`;
  const items = r.items.map((x) => { const { id, log, rev, ops, names, ...rest } = x; void log; void rev; void ops; void names; for (const f of d.f) if (f.t === "ref" && rest[f.k]) rest[f.k] = r.names[rest[f.k]] || rest[f.k]; return { ...trim(rest, st), open: link(id) }; });
  return { what: d.plural, total: r.total, byStatus: r.counts, items, ...(st.cut ? { note: "Only a part is shown." } : {}), screen: `/business?view=${VIEW[d.area]}` };
}
export async function askReport(args, ctx) {
  const a = Object.hasOwn(ASK, String(args.report)) ? ASK[args.report] : null; if (!a) return { error: `Choose a report: ${Object.keys(ASK).join(", ")}.` }; const g = await gate(ctx, a[0]); if (g) return g; const q = Object.fromEntries(["from", "to", "year"].filter((k) => args[k]).map((k) => [k, String(args[k])]));
  const r = await handle(as(ctx), "GET", [a[0], "report", REPORT[args.report] || args.report], q); if (r.error) return r; const st = { cut: false }; const out = trim(r, st); return { report: a[1], ...out, ...(st.cut ? { note: "Long lists are cut to 25 lines." } : {}), screen: `/business?view=${VIEW[a[0]]}` };
}
