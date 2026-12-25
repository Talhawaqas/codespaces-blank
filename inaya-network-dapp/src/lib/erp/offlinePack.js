// src/lib/erp/offlinePack.js -- ERP completion SOW item 69: the short lists a device keeps so people can enter hours, machine jobs,
// readings and fuel without internet. Only what this person may see and use; no prices, no customers, no costs.
import { can, lookup, list, sid, nowIso } from "./kit.js";
import { getOrgCollections, toObjectId } from "../orgs.js";

const MAX = 300;
export async function offlinePack(ctx) {
  const m = ctx.membership; const may = (a) => can(m, a, "self") || can(m, a, "view"); const org = await (await getOrgCollections()).orgs.findOne({ _id: toObjectId(ctx.orgId) }, { projection: { name: 1 } });
  const rows = async (type, map, query = {}) => { const r = await list(ctx, type, { limit: MAX, ...query }); return r.error ? [] : r.items.map((x) => map(x, r.names || {})); };
  const [projects, jobs, equipment, vehicles] = await Promise.all([
    may("projects") ? lookup(ctx, "project", "").then((r) => (r.items || []).map((x) => ({ id: sid(x.id), name: x.name || x.label })).slice(0, MAX)) : [],
    may("make") ? rows("mjob", (x, n) => ({ id: x.id, no: x.no, order: x.productionOrderNumber || null, step: x.step, machine: n[x.workcentreId] || null, status: x.status, quantity: x.quantity, good: x.good || 0, scrap: x.scrap || 0 })).then((l) => l.filter((x) => ["PLANNED", "RUNNING", "PAUSED"].includes(x.status))) : [],
    may("assets") ? rows("equipment", (x) => ({ id: x.id, name: x.name, status: x.status, limits: (x.limits || []).map((l) => ({ name: l.name, unit: l.unit || "" })) })).then((l) => l.filter((x) => x.status === "ACTIVE")) : [],
    may("assets") ? rows("vehicle", (x) => ({ id: x.id, name: x.name, plate: x.plate, status: x.status, odometer: x.odometer || 0, currency: x.currency || "USD" })).then((l) => l.filter((x) => x.status === "ACTIVE")) : [],
  ]);
  return { org: org?.name || "", email: ctx.actorEmail, savedAt: nowIso(), days: 14, projects, jobs, equipment, vehicles };
}
