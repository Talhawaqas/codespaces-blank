// src/lib/erx/twin.js -- What-If Studio and the Digital Twin inside ERX.
//
// The studio already answers "what would be hit if ...?" from the company's real links between records, and changes nothing. ERX
// uses the same engine, never a second one: it picks the question that fits the record an action is about, runs it with the rights
// of the person who asks (or of whoever set the rule), and puts the answer in plain words. Every run is saved in the studio's own
// history with its integrity check. What the studio doesn't know stays "not known"; nothing is guessed here.
import { getOrgCollections } from "../orgs.js";
import { oid, sid, fail, clean } from "./store.js";
import { plural, money } from "./words.js";

const row = async (orgId, coll, id, project) => (oid(id) ? (await getOrgCollections())[coll].findOne({ _id: oid(id), orgId: oid(orgId) }, { projection: project }) : null);
const supplier = async (orgId, id) => { const s = await row(orgId, "suppliers", id, { name: 1 }); return s && { scenario: "SUPPLIER_UNAVAILABLE", entityId: sid(s._id), name: s.name, ask: `What if ${s.name} can't deliver?` }; };
const branch = async (orgId, id) => { const w = await row(orgId, "warehouses", id, { name: 1 }); return w && { scenario: "WAREHOUSE_UNAVAILABLE", entityId: sid(w._id), name: w.name, ask: `What if ${w.name} has to close?` }; };
const project = async (orgId, id) => { const p = await row(orgId, "projects", id, { name: 1 }); return p && { scenario: "PROJECT_DELAYED", entityId: sid(p._id), name: p.name, days: 14, ask: `What if ${p.name} runs two weeks late?` }; };
const receipts = () => ({ scenario: "RECEIPTS_DELAYED", entityId: "all customers", name: "All customers", days: 30, ask: "What if customers pay 30 days later?" });
const via = (coll, field, next) => async (orgId, id) => { const r = await row(orgId, coll, id, { [field]: 1 }); return r?.[field] ? next(orgId, r[field]) : null; };
/** Record type (of a built-in check, or a source of an own rule) -> the question that fits it. */
const ABOUT = {
  SUPPLIER: supplier, PURCHASE_ORDER: via("purchaseOrders", "supplierId", supplier), PURCHASE_REQUEST: via("purchaseRequests", "supplierId", supplier), WAREHOUSE: branch, STOCK_LEVEL: via("stockLevels", "warehouseId", branch), PRODUCTION_ORDER: via("productionOrders", "warehouseId", branch), ORDER: via("salesOrders", "warehouseId", branch), SALES_ORDER: via("salesOrders", "warehouseId", branch),
  PROJECT: project, TASK: via("tasks", "projectId", project), INVOICE: async () => receipts(),
  EMPLOYEE: async (orgId, id) => { const e = await row(orgId, "employees", id, { memberEmail: 1, fullName: 1 }); return e?.memberEmail ? { scenario: "EMPLOYEE_ACCESS_REMOVED", entityId: e.memberEmail, name: e.fullName, ask: `What if ${e.fullName} is gone tomorrow?` } : null; },
};
const SOURCE = { suppliers: "SUPPLIER", purchaseOrders: "PURCHASE_ORDER", purchaseRequests: "PURCHASE_REQUEST", stock: "STOCK_LEVEL", production: "PRODUCTION_ORDER", orders: "SALES_ORDER", projects: "PROJECT", tasks: "TASK", invoices: "INVOICE", employees: "EMPLOYEE" };
export const hasTwin = (type) => Object.hasOwn(ABOUT, SOURCE[type] || type || "-");
export const twinOf = async (orgId, type, id) => (hasTwin(type) ? (await ABOUT[SOURCE[type] || type](orgId, id)) || null : null);
/** The question for an open action: from what it would do, else from the record it is about. */
export async function questionFor(p) {
  const a = p.command?.args || {}; const orgId = sid(p.orgId); if (p.command?.type === "twin.check") return null;
  if (a.fromWarehouseId) return branch(orgId, a.fromWarehouseId); if (a.supplierId) return supplier(orgId, a.supplierId); if (p.command?.type === "invoice.remind") return receipts();
  const own = /^own\.(.+)$/.exec(p.workflow || ""); return own ? twinOf(orgId, own[1], String(p.caseKey).split(":")[1]) : twinOf(orgId, p.source?.type, p.source?.id);
}

// ---------------------------------------------------------------- the answer, as a person says it
const usd = (n) => money(n, "USD"); const list = (a, n = 5) => { const v = a.filter(Boolean); return v.length ? `: ${v.slice(0, n).join(", ")}${v.length > n ? " and more" : ""}` : ""; };
const LINES = {
  SUPPLIER_UNAVAILABLE: (d, i) => [d.affectedPurchaseOrders.length && `${plural(d.affectedPurchaseOrders.length, "open purchase order")} would be hit`, d.affectedPurchaseRequests.length && `${plural(d.affectedPurchaseRequests.length, "purchase request")} would need another supplier`, i?.affectedProducts?.length && `${plural(new Set(i.affectedProducts).size, "product")} on those orders`],
  WAREHOUSE_UNAVAILABLE: (d) => { const q = d.affectedStockLevels.filter((s) => Number(s.quantity) > 0); return [q.length && `${plural(q.length, "product")} in stock there couldn't be used`]; },
  PROJECT_DELAYED: (d) => [d.openTaskCount && `${plural(d.openTaskCount, "open task")} would be hit`, d.tasksWithComputedShift?.length && `${plural(d.tasksWithComputedShift.length, "due date")} would move`, d.tasksWithNoDueDate && `${plural(d.tasksWithNoDueDate, "task")} without a due date`],
  EMPLOYEE_ACCESS_REMOVED: (d) => [d.tasksAffected.length && `${plural(d.tasksAffected.length, "task")} would need someone else${list(d.tasksAffected.map((t) => t.title), 3)}`, d.projectMembershipsAffected.length && `${plural(d.projectMembershipsAffected.length, "project")} would lose a member${list(d.projectMembershipsAffected.map((p) => p.name), 3)}`],
  RECEIPTS_DELAYED: (d) => [d.invoicesConsidered && `${plural(d.invoicesConsidered, "open invoice")} looked at`, d.receiptsPushedOutsideHorizonUsd > 0 && `${usd(d.receiptsPushedOutsideHorizonUsd)} would come in later than the next 60 days`, d.invoicesConsidered && `${usd(d.receiptsDueWithinHorizonIfDelayedUsd)} would still come in within 60 days`],
};
export function answerOf(sim) { const d = sim.directImpact || {}; const hit = d.status === "IMPACT_DETECTED"; const lines = (LINES[sim.scenario?.type]?.(d, sim.indirectImpact) || []).filter(Boolean); return { impact: hit, lines: lines.length ? lines : [hit ? "Records would be hit. Open What-If Studio to see them." : "No linked record would be hit"], unknown: (sim.unknowns || []).length }; }

/** Runs one question with this person's rights. Reads only; the run itself is kept in What-If Studio. */
export async function runTwin({ orgId, membership, actorEmail, scenario, entityId, days = null }) {
  const { simulateDigitalTwinScenario } = await import("../digitalTwinSimulate.js"); const r = await simulateDigitalTwinScenario({ orgId: sid(orgId), scenarioType: scenario, entityId, membership, actorEmail, params: days ? { delayDays: days } : {} });
  return r.error ? fail(r.error, r.status || 409) : { simulationId: r.simulation.simulationId, ...answerOf(r.simulation) };
}
/** The button on an action. */
export async function askTwin({ orgId, membership, email, proposal }) {
  const q = await questionFor(proposal); if (!q) return fail("There is no What-If question for this record.", 404); const r = await runTwin({ orgId, membership, actorEmail: email, ...q }); return r.error ? r : { ask: q.ask, ...r };
}
export const twinCommand = (q, place) => ({ type: "twin.check", args: { scenario: q.scenario, entityId: q.entityId, name: clean(q.name, 200), ask: clean(q.ask, 200), days: q.days || null, ...place } });
export const SCENARIOS = Object.keys(LINES);
