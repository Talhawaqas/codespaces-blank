// src/lib/erp/quality.js -- ERP completion SOW, Phase 3: quality problems (52), corrective actions (53), control charts (54),
// calibration of measuring tools (55) and food safety / ISO plans (56). Goods inspections stay in stock-control/quality.js.
import { H, REPORTS, r2, today, addDays, daysBetween, find, raw, create, tell, oid, sid, fail, nowIso, getOrgCollections } from "./kit.js";
import { recordStockMovement } from "../inventory.js";

const makeNcr = (ctx, key, v) => create({ ...ctx, actorEmail: ctx.actorEmail || "system" }, "ncr", v, { system: true, opId: key.replace(/[^A-Za-z0-9:_-]/g, "-").slice(0, 100).padEnd(8, "-") });

// ------------------------------------------------------------------------------------------------ 52 quality problems
H.ncr = {
  async created(ctx, doc) { await tell(ctx, { email: doc.v.ownerEmail, title: `Quality problem: ${doc.v.title}`, body: `${doc.no}, ${doc.v.severity.toLowerCase()}`, type: "erp_ncr", id: doc._id, view: "qualitySafety", key: `erp:ncr:${doc._id}`, severity: doc.v.severity === "MINOR" ? "info" : "warning" }); },
  view: async (ctx, docs) => { const caps = await find(ctx, "capa", { "v.ncrId": { $in: docs.map((d) => sid(d._id)) } }); return docs.map((d) => ({ decision: d.s?.decision || null, corrective: caps.filter((c) => c.v.ncrId === sid(d._id)).map((c) => ({ id: sid(c._id), no: c.no, status: c.status })), daysOpen: daysBetween(d.createdAt, d.status === "CLOSED" ? d.s?.closedAt || d.updatedAt : today()) })); },
  a: {
    async decide(ctx, doc, i) {
      const move = { SCRAP: "WRITE_OFF", RETURN: "SUPPLIER_RETURN" }[i.decision]; let moved = null;
      if (move && doc.v.productId && doc.v.warehouseId && doc.v.quantity > 0 && !doc.s?.moved) { const r = await recordStockMovement({ orgId: ctx.orgId, productId: doc.v.productId, warehouseId: doc.v.warehouseId, delta: -doc.v.quantity, type: move, note: `${doc.no}: ${i.reason}`.slice(0, 300), actorEmail: ctx.actorEmail, idempotencyKey: `ncr:${doc._id}` }); if (r.error) return r; moved = move; }
      return { set: { "s.decision": i.decision, "s.reason": i.reason, "s.decidedBy": ctx.actorEmail, ...(moved ? { "s.moved": moved } : {}) }, note: i.reason }; },
    async close(ctx, doc) { const caps = await find(ctx, "capa", { "v.ncrId": sid(doc._id) }); if (doc.v.severity === "CRITICAL" && !caps.some((c) => c.status === "CLOSED")) return fail("A critical problem needs a finished corrective action before it can be closed.", 409, "NEEDS_CAPA"); const open = caps.find((c) => c.status !== "CLOSED"); return open ? fail(`Corrective action ${open.no} is still open.`, 409) : { set: { "s.closedAt": nowIso() } }; },
  },
};

// ------------------------------------------------------------------------------------------------ 53 corrective actions
H.capa = {
  async check(ctx, v, prev) { if (prev?.status === "ACTION" && !v.rootCause) return fail("The real cause can't be empty any more."); return {}; },
  async created(ctx, doc) { await tell(ctx, { email: doc.v.ownerEmail, title: `Corrective action for you: ${doc.v.title}`, body: `Due ${doc.v.due}`, type: "erp_capa", id: doc._id, view: "qualitySafety", key: `erp:capa:${doc._id}` }); },
  view: async (ctx, docs) => docs.map((d) => ({ actionsDone: `${d.v.actions.filter((a) => a.done).length} of ${d.v.actions.length}`, late: d.status !== "CLOSED" && d.v.due < today() })),
  a: {
    act: async (ctx, doc) => (!doc.v.rootCause ? fail("Write the real cause first.", 409) : !doc.v.actions.length ? fail("Add at least one action first.", 409) : {}),
    verify: async (ctx, doc) => { const left = doc.v.actions.filter((a) => !a.done).length; return left ? fail(`${left} action(s) aren't done yet.`, 409) : !doc.v.check ? fail("Write how you will prove that it worked.", 409) : {}; },
    close: async (ctx, doc, i) => (doc.v.checkOn && doc.v.checkOn > today() ? fail(`The check is planned for ${doc.v.checkOn}. Close it after that day.`, 409, "TOO_EARLY") : { set: { "s.proof": i.proof, "s.closedAt": nowIso(), "s.closedBy": ctx.actorEmail }, note: i.proof }),
    notWorking: async () => ({ inc: { "s.rounds": 1 } }),
  },
};

// ------------------------------------------------------------------------------------------------ 54 control charts
const K = { 2: [1.88, 0, 3.267, 1.128], 3: [1.023, 0, 2.574, 1.693], 4: [0.729, 0, 2.282, 2.059], 5: [0.577, 0, 2.114, 2.326], 6: [0.483, 0, 2.004, 2.534], 7: [0.419, 0.076, 1.924, 2.704], 8: [0.373, 0.136, 1.864, 2.847], 9: [0.337, 0.184, 1.816, 2.97], 10: [0.308, 0.223, 1.777, 3.078] };
const r5 = (n) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 1e5) / 1e5); const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
/** Average, limits and warning signs of one measurement. The limits come from the first 25 samples, so a drift can't hide itself. */
export function controlChart(v, points) {
  const n = v.size || 1; const all = points.map((p) => p.mean); if (!points.length) return { points: [], signals: [] }; const base = points.slice(0, 25); let mean; let range; let sigma; let up; let lo; let rUp; let rLo; const mr = all.map((x, i) => (i ? Math.abs(x - all[i - 1]) : null));
  if (n === 1) { mean = avg(base.map((p) => p.mean)); const m = mr.slice(1, base.length); range = m.length ? avg(m) : 0; sigma = range / 1.128; up = mean + 3 * sigma; lo = mean - 3 * sigma; rUp = 3.267 * range; rLo = 0; } else { mean = avg(base.map((p) => p.mean)); range = avg(base.map((p) => p.range)); const [A2, D3, D4, d2] = K[n]; sigma = range / d2; up = mean + A2 * range; lo = mean - A2 * range; rUp = D4 * range; rLo = D3 * range; }
  const s = (up - mean) / 3; const signals = []; const hit = (i, rule, text) => { if (!signals.some((x) => x.index === i && x.rule === rule)) signals.push({ index: i, rule, text }); };
  if (base.length >= 8 && s > 0) all.forEach((x, i) => { if (x > up || x < lo) hit(i, 1, "Outside the control limits"); const w9 = all.slice(Math.max(0, i - 8), i + 1); if (w9.length === 9 && (w9.every((y) => y > mean) || w9.every((y) => y < mean))) hit(i, 2, "Nine in a row on one side of the average"); const w6 = all.slice(Math.max(0, i - 5), i + 1); if (w6.length === 6 && (w6.every((y, k) => !k || y > w6[k - 1]) || w6.every((y, k) => !k || y < w6[k - 1]))) hit(i, 3, "Six in a row going up or down"); const w3 = all.slice(Math.max(0, i - 2), i + 1); if (w3.length === 3 && [1, -1].some((d) => w3.filter((y) => (y - mean) * d > 2 * s).length >= 2)) hit(i, 4, "Two of three close to a limit"); });
  points.forEach((p, i) => { if ((v.high != null && Math.max(...p.values) > v.high) || (v.low != null && Math.min(...p.values) < v.low)) hit(i, 0, "Outside what is allowed"); });
  const cp = sigma > 0 && v.high != null && v.low != null ? (v.high - v.low) / (6 * sigma) : null; const sides = sigma > 0 ? [v.high != null ? (v.high - mean) / (3 * sigma) : null, v.low != null ? (mean - v.low) / (3 * sigma) : null].filter((x) => x != null) : []; const cpk = sides.length ? Math.min(...sides) : null;
  return { mean: r5(mean), upper: r5(up), lower: r5(lo), range: r5(range), rangeUpper: r5(rUp), rangeLower: r5(rLo), sigma: r5(sigma), cp: cp == null ? null : r2(cp), cpk: cpk == null ? null : r2(cpk), enough: points.length >= 25, signals: signals.sort((a, b) => a.index - b.index), points: points.map((p, i) => ({ at: p.at, by: p.by, mean: r5(p.mean), range: r5(n === 1 ? mr[i] : p.range), values: p.values, note: p.note || null })) };
}
H.spc = {
  check: async (ctx, v, prev) => (v.size < 1 || v.size > 10 ? fail("Measure 1 to 10 pieces each time.") : v.low != null && v.high != null && v.low >= v.high ? fail("The lowest allowed value must be below the highest.") : prev?.s?.points?.length && prev.v.size !== v.size ? fail("The number of pieces can't change once there are measurements. Start a new chart.", 409) : {}),
  view: async (ctx, docs) => docs.map((d) => { const c = controlChart(d.v, d.s?.points || []); return { points: c.points.length, cpk: c.cpk ?? null, ...(docs.length === 1 ? { chart: c } : {}), warnings: c.signals.length }; }),
  a: { async sample(ctx, doc, i) {
    const values = i.values.split(/[,;\s]+/).filter(Boolean).map(Number); if (values.some((x) => !Number.isFinite(x))) return fail("Enter numbers only, separated by commas."); if (values.length !== doc.v.size) return fail(`Enter ${doc.v.size} value(s).`);
    const p = { at: nowIso(), by: ctx.actorEmail, values, mean: avg(values), range: Math.max(...values) - Math.min(...values), note: i.note }; const old = doc.s?.points || []; const points = [...old, p]; const c = controlChart(doc.v, points); const now = c.signals.filter((x) => x.index === points.length - 1); const out = now.find((x) => x.rule === 0); let ncr = null;
    if (out) { const r = await makeNcr(ctx, `spc-${doc._id}-${(doc.s?.count || old.length) + 1}`, { title: `${doc.v.name}: ${values.join(", ")} ${doc.v.unit || ""} is outside what is allowed`, source: "PRODUCTION", severity: "MAJOR", productId: doc.v.productId, description: `Control chart ${doc.no}. Allowed: ${doc.v.low ?? "no lower limit"} to ${doc.v.high ?? "no upper limit"} ${doc.v.unit || ""}.` }); ncr = r.doc ? { id: sid(r.doc._id), no: r.doc.no } : r.item ? { id: r.item.id, no: r.item.no } : null; }
    return { set: { "s.points": points.slice(-1000), "s.count": (doc.s?.count || old.length) + 1 }, note: values.join(", "), give: { signals: now.map((x) => x.text), problem: ncr }, after: async () => { if (now.length) await tell(ctx, { email: doc.createdBy, title: `Look at ${doc.v.name}`, body: now.map((x) => x.text).join(". "), type: "erp_spc", id: doc._id, view: "qualitySafety", key: `erp:spc:${doc._id}:${points.length}:${p.at}`, severity: "warning" }); } }; } },
};

// ------------------------------------------------------------------------------------------------ 55 calibration
H.gauge = {
  check: async (ctx, v) => (v.everyDays < 1 ? fail("Calibrate at least every day or less often.") : {}),
  view: async (ctx, docs) => docs.map((d) => ({ lastResult: d.s?.history?.at(-1)?.ok == null ? null : d.s.history.at(-1).ok ? "Passed" : "Failed", overdue: d.status === "ACTIVE" && d.v.nextDue < today(), history: d.s?.history || [], usable: d.status === "ACTIVE" && d.v.nextDue >= today() })),
  a: { async calibrate(ctx, doc, i) { if (i.date > today()) return fail("The date is in the future."); const ok = Math.abs(i.error) <= (doc.v.tolerance || 0) + 1e-12; let ncr = null; if (!ok) { const r = await makeNcr(ctx, `gauge-${doc._id}-${(doc.s?.history || []).length + 1}`, { title: `${doc.v.name} (${doc.v.serial}) measures wrong`, source: "TOOL", severity: "MAJOR", description: `${doc.no}: error ${i.error} ${doc.v.unit || ""}, allowed ${doc.v.tolerance}. Check what was measured with it since ${doc.s?.history?.at(-1)?.date || "the last calibration"}.` }); ncr = r.doc?.no || r.item?.no || null; } return { status: ok ? "ACTIVE" : "BLOCKED", set: { "v.nextDue": addDays(i.date, doc.v.everyDays) }, push: { "s.history": { date: i.date, error: i.error, by: i.by, certificate: i.certificate, ok } }, note: ok ? "Passed" : "Failed: do not use", give: { passed: ok, problem: ncr } }; } },
};

// ------------------------------------------------------------------------------------------------ 56 food safety and ISO plans
export const STARTERS = {
  HACCP: [["Receiving", "Germs grow in warm food", 0, 5, "°C", "Each delivery", "Refuse the goods"], ["Cold storage", "Germs grow", 0, 5, "°C", "Twice a day", "Move the goods, call the service, throw away what was warm for over 2 hours"], ["Freezer", "Food thaws", -30, -18, "°C", "Twice a day", "Move the goods and call the service"], ["Cooking", "Germs survive", 75, 100, "°C (core)", "Each batch", "Cook longer and measure again"], ["Hot holding", "Germs grow", 63, 100, "°C", "Every 2 hours", "Heat again to 75 °C or throw away"], ["Cooling down", "Germs grow", 0, 5, "°C after 4 hours", "Each batch", "Throw away"], ["Cleaning", "Dirt and allergens stay behind", null, null, null, "Each day", "Clean again"]],
  ISO9001: [["4 Context of the organisation"], ["5 Leadership and quality policy"], ["6 Risks, chances and goals"], ["7 People, tools, knowledge and documents"], ["8 Operation: orders, design, buying, production, delivery"], ["9 Measuring, internal audit and management review"], ["10 Problems and improvement"]].map(([s]) => [s, null, null, null, null, "Each year", "Open a corrective action"]),
  ISO14001: [["Environmental effects of the work"], ["Laws and permits"], ["Goals for energy, water and waste"], ["Emergency plan"], ["Internal audit and management review"]].map(([s]) => [s, null, null, null, null, "Each year", "Open a corrective action"]),
  ISO45001: [["Dangers at work are listed"], ["Workers take part"], ["Safety training"], ["Emergency exits and fire tools"], ["Accidents are looked into"], ["Internal audit and management review"]].map(([s]) => [s, null, null, null, null, "Every 3 months", "Open a corrective action"]), EMPTY: [],
};
H.safetyplan = {
  async check(ctx, v, prev) { if (!prev && !v.ccps.length) v.ccps = STARTERS[v.template].map(([step, hazard, limitLow, limitHigh, unit, every, fix]) => ({ step, hazard, limitLow, limitHigh, unit, every, fix })); const wrong = v.ccps.find((c) => c.limitLow != null && c.limitHigh != null && c.limitLow > c.limitHigh); return wrong ? fail(`${wrong.step}: the lowest limit is above the highest.`) : {}; },
  view: async (ctx, docs) => docs.map((d) => { const logs = d.s?.logs || []; return { points: d.v.ccps.length, checks: d.s?.checks || logs.length, problems: d.s?.problems || 0, last: d.v.ccps.map((c, n) => { const l = logs.filter((x) => x.index === n + 1).at(-1); return l ? { at: l.at, ok: l.ok, value: l.value } : null; }), ...(docs.length === 1 ? { logs: logs.slice(-300).reverse() } : {}) }; }),
  a: {
    approve: async (ctx, doc) => (doc.v.ccps.length ? { set: { "s.approvedBy": ctx.actorEmail, "s.approvedAt": nowIso() }, inc: { "s.version": 1 } } : fail("Add at least one control point.", 409)),
    async log(ctx, doc, i) {
      const c = doc.v.ccps[i.index - 1]; if (!c) return fail("That control point doesn't exist."); const limits = c.limitLow != null || c.limitHigh != null; if (limits && i.value == null) return fail(`Enter the value${c.unit ? ` in ${c.unit}` : ""}.`); const inside = !limits || ((c.limitLow == null || i.value >= c.limitLow) && (c.limitHigh == null || i.value <= c.limitHigh)); const ok = inside && i.ok; if (!ok && !i.note) return fail(`This is not in order. Write what you did. Usual step: ${c.fix || "put it right"}.`, 400, "NEEDS_NOTE");
      let ncr = null; if (!ok) { const r = await makeNcr(ctx, `safe-${doc._id}-${(doc.s?.checks || 0) + 1}`, { title: `${c.step}: ${i.value != null ? `${i.value} ${c.unit || ""}` : "not in order"}`, source: doc.v.template === "HACCP" ? "FOOD" : "AUDIT", severity: "MAJOR", productId: doc.v.productId, description: `${doc.no} ${doc.v.name}. ${c.hazard || ""}`, containment: i.note }); ncr = r.doc?.no || r.item?.no || null; }
      return { push: { "s.logs": { $each: [{ at: nowIso(), by: ctx.actorEmail, index: i.index, step: c.step, value: i.value, unit: c.unit, ok, note: i.note, version: doc.s?.version || 1 }], $slice: -2000 } }, inc: { "s.checks": 1, ...(ok ? {} : { "s.problems": 1 }) }, note: `${c.step}: ${ok ? "in order" : "not in order"}`, give: { ok, fix: ok ? null : c.fix, problem: ncr } }; },
  },
};

/** What goes wrong most, what it costs, and how fast it is solved. */
REPORTS.quality.summary = async (ctx, q) => {
  const from = q.from || addDays(today(), -365); const list = (await find(ctx, "ncr", { createdAt: { $gte: from } }, { limit: 5000 })); const caps = await find(ctx, "capa"); const c = await getOrgCollections(); const ids = [...new Set(list.flatMap((n) => [n.v.productId, n.v.supplierId]).filter(Boolean))].map(oid); const names = new Map([...await c.products.find({ orgId: oid(ctx.orgId), _id: { $in: ids } }, { projection: { name: 1 } }).toArray(), ...await c.suppliers.find({ orgId: oid(ctx.orgId), _id: { $in: ids } }, { projection: { name: 1 } }).toArray()].map((x) => [sid(x._id), x.name]));
  const by = (k, l = (x) => x) => { const m = {}; for (const n of list) { const x = n.v[k]; if (!x) continue; const r = (m[x] ||= { name: l(x), count: 0, cost: 0 }); r.count += 1; r.cost = r2(r.cost + (n.v.cost || 0)); } let run = 0; return Object.values(m).sort((a, b) => b.count - a.count).map((r) => ({ ...r, share: Math.round(((run += r.count) / (list.length || 1)) * 100) })); };
  const closed = list.filter((n) => n.status === "CLOSED"); return { from, total: list.length, open: list.length - closed.length, critical: list.filter((n) => n.v.severity === "CRITICAL" && n.status !== "CLOSED").length, averageDays: closed.length ? r2(avg(closed.map((n) => daysBetween(n.createdAt, n.s?.closedAt || n.updatedAt)))) : null, bySource: by("source"), byProduct: by("productId", (x) => names.get(x) || "Unknown").slice(0, 20), bySupplier: by("supplierId", (x) => names.get(x) || "Unknown").slice(0, 20), actionsOpen: caps.filter((x) => x.status !== "CLOSED").length, actionsLate: caps.filter((x) => x.status !== "CLOSED" && x.v.due < today()).length, toolsOverdue: (await find(ctx, "gauge", { status: "ACTIVE", "v.nextDue": { $lt: today() } })).length };
};
export async function dailyQuality(ctx) {
  let n = 0; const t = today(); const say = async (o) => { await tell(ctx, { view: "qualitySafety", severity: "warning", ...o }); n += 1; };
  for (const g of await find(ctx, "gauge", { status: "ACTIVE", "v.nextDue": { $lte: addDays(t, 14) } })) await say({ email: g.createdBy, title: g.v.nextDue < t ? `Calibration is late: ${g.v.name}` : `Calibrate ${g.v.name} by ${g.v.nextDue}`, body: `Serial ${g.v.serial}`, type: "erp_gauge", id: g._id, key: `erp:gauge:${g._id}:${g.v.nextDue}:${g.v.nextDue < t}` });
  for (const x of await find(ctx, "capa", { status: { $ne: "CLOSED" }, "v.due": { $lt: t } })) await say({ email: x.v.ownerEmail, title: `Corrective action is late: ${x.v.title}`, body: `It was due on ${x.v.due}.`, type: "erp_capa", id: x._id, key: `erp:capalate:${x._id}:${x.v.due}` });
  return { notices: n };
}
