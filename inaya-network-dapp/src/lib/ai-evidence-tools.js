// src/lib/ai-evidence-tools.js -- AI tools for the Evidence Graph and the What-If Studio (owner decision 8 Dec 2026).
// Read-only over business records: every call goes through the same permission-checked services as the screens
// (businessEvents.js canViewEvent, the dependency graph's role filters). The two simulation tools never change a
// business record; like the screens, they write only an audit entry saying a simulation was run.
import { Type } from "@google/genai";

const asOf = () => ({ asOf: new Date().toISOString(), source: "Inaya Business OS (live)" });
async function guard(fn) { try { return await fn(); } catch (e) { return { error: e.message || "Not available.", ...(e.status ? { status: e.status } : {}) }; } }
const lim = (v, d, m) => Math.min(Number(v) || d, m);
const eventView = (e) => ({ id: String(e._id), subjectType: e.subjectType, subjectId: String(e.subjectId), title: e.title || e.summary || null, status: e.status, createdAt: e.createdAt, updatedAt: e.updatedAt || null, relationships: (e.relationships || []).length });

async function listEvents(args, ctx) {
  return guard(async () => {
    const B = await import("./businessEvents.js");
    const rows = await B.listBusinessEvents({ orgId: ctx.orgId, membership: ctx.membership, status: args.status, subjectType: args.subjectType });
    if (rows?.error) return { error: rows.error, status: rows.status };
    const byStatus = {}; for (const e of rows) byStatus[e.status] = (byStatus[e.status] || 0) + 1;
    return { ...asOf(), count: rows.length, byStatus, events: rows.slice(0, lim(args.limit, 25, 100)).map(eventView) };
  });
}
async function eventDetail(args, ctx) {
  return guard(async () => {
    const B = await import("./businessEvents.js"); const X = await import("./businessEventExplain.js");
    const got = await B.getBusinessEvent({ orgId: ctx.orgId, eventId: args.eventId, membership: ctx.membership }); if (got.error) return { error: got.error, status: got.status };
    const [timeline, why] = await Promise.all([B.getBusinessEventTimeline({ orgId: ctx.orgId, eventId: args.eventId, membership: ctx.membership }), X.explainBusinessEvent({ orgId: ctx.orgId, eventId: args.eventId, membership: ctx.membership })]);
    return { ...asOf(), event: eventView(got.event), relationships: (got.event.relationships || []).map((r) => ({ type: r.type, targetType: r.targetType, targetId: String(r.targetId), note: r.note || null })),
      timeline: timeline?.error ? null : (timeline.timeline || timeline.entries || timeline), why: why?.error ? null : (why.why || why.explanation || why) };
  });
}
async function eventWhatIf(args, ctx) {
  return guard(async () => {
    const S = await import("./businessEventSimulate.js");
    const r = await S.simulateBusinessEventDecision({ orgId: ctx.orgId, eventId: args.eventId, action: String(args.action || ""), membership: ctx.membership, actorEmail: `${ctx.email} (AI assistant)` });
    if (r.error) return { error: r.error, status: r.status };
    return { ...asOf(), ...r, note: "Simulation only: nothing was changed." };
  });
}
async function runScenario(args, ctx) {
  return guard(async () => {
    const T = await import("./digitalTwinSimulate.js");
    if (!T.SCENARIO_TYPES.includes(args.scenarioType)) return { error: `scenarioType must be one of: ${T.SCENARIO_TYPES.join(", ")}.`, status: 400 };
    const params = {}; if (args.delayDays !== undefined) params.delayDays = Number(args.delayDays);
    const r = await T.simulateDigitalTwinScenario({ orgId: ctx.orgId, scenarioType: args.scenarioType, entityId: String(args.entityId || ""), membership: ctx.membership, actorEmail: `${ctx.email} (AI assistant)`, params });
    if (r.error) return { error: r.error, status: r.status };
    return { ...asOf(), ...r, note: "Simulation only: nothing was changed. Results marked UNKNOWN have no stored data behind them." };
  });
}
async function pastScenarios(args, ctx) {
  return guard(async () => {
    const T = await import("./digitalTwinSimulate.js");
    if (args.simulationId) { const r = await T.getDigitalTwinSimulation({ orgId: ctx.orgId, simulationId: args.simulationId, membership: ctx.membership, email: ctx.email }); return r.error ? { error: r.error, status: r.status } : { ...asOf(), ...r }; }
    const r = await T.listDigitalTwinSimulations({ orgId: ctx.orgId, limit: lim(args.limit, 20, 50) });
    return r?.error ? { error: r.error, status: r.status } : { ...asOf(), ...(Array.isArray(r) ? { simulations: r } : r) };
  });
}

export const EVIDENCE_TOOL_DECLARATIONS = [
  { name: "list_events", description: "Business events in the Evidence Graph (invoices, purchase orders, purchase requests and AI action requests with their evidence links), with counts by status. Only events the caller may see.",
    parameters: { type: Type.OBJECT, properties: { status: { type: Type.STRING }, subjectType: { type: Type.STRING, description: "INVOICE, PURCHASE_ORDER, PURCHASE_REQUEST or AI_ACTION_REQUEST." }, limit: { type: Type.NUMBER } } } },
  { name: "event_detail", description: "One business event: its evidence links, its timeline and the 'Why?' explanation (who approved what, and on what basis).",
    parameters: { type: Type.OBJECT, properties: { eventId: { type: Type.STRING } }, required: ["eventId"] } },
  { name: "event_what_if", description: "Simulates a decision on a business event (for example approve or reject) and reports whether it would be allowed and what would follow. Nothing is changed.",
    parameters: { type: Type.OBJECT, properties: { eventId: { type: Type.STRING }, action: { type: Type.STRING, description: "The decision to test, e.g. approve, reject, submit." } }, required: ["eventId", "action"] } },
];
export const WHATIF_TOOL_DECLARATIONS = [
  { name: "run_scenario", description: "What-If Studio: simulates a scenario over the company's real dependency graph (a supplier unavailable, an employee's access removed, a project delayed, a warehouse or storage resource unavailable, a backup policy off, and the NAS and bookkeeping scenarios) and lists what would be affected. Nothing is changed; unknowns are stated, never guessed.",
    parameters: { type: Type.OBJECT, properties: { scenarioType: { type: Type.STRING, description: "e.g. SUPPLIER_UNAVAILABLE, EMPLOYEE_ACCESS_REMOVED, PROJECT_DELAYED, WAREHOUSE_UNAVAILABLE." }, entityId: { type: Type.STRING, description: "The supplier, employee, project, warehouse or resource id (from the list tools)." }, delayDays: { type: Type.NUMBER, description: "For PROJECT_DELAYED: days of delay." } }, required: ["scenarioType", "entityId"] } },
  { name: "past_scenarios", description: "Earlier What-If runs, or one run's full saved result with its integrity hash.",
    parameters: { type: Type.OBJECT, properties: { simulationId: { type: Type.STRING }, limit: { type: Type.NUMBER } } } },
];
const IMPL = { list_events: listEvents, event_detail: eventDetail, event_what_if: eventWhatIf, run_scenario: runScenario, past_scenarios: pastScenarios };
export async function runEvidenceTool(name, args, ctx) { const f = IMPL[name]; return f ? f(args || {}, ctx) : { error: `Unknown tool: ${name}` }; }
