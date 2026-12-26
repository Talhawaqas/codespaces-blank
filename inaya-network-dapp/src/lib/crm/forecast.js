// src/lib/crm/forecast.js -- sales forecast, sales targets and sales areas on top of the CRM deals.
//   crm_area    a sales area: name, who leads it, archived
//   crm_target  a sales target in US dollars for one month: whole company | one person | one area
// Both live in `calendar_records` (the database is at its collection limit). A forecast only ever counts deals the person may see.
import { getOrgCollections, canManageOrg, canAccessDepartment, toObjectId } from "../orgs.js";
import { ccol, oid, sid, clean, fail, nowIso, audit } from "../commerce/store.js";
import { fixedId, isDate, monthOf, addMonths, r2, today } from "../erp/kit.js";
import { getAccessibleScope } from "../document-permissions.js";

export const AREA = "crm_area"; export const TARGET = "crm_target";
/** Used when nobody typed a chance: the further a deal is, the likelier it closes. */
export const STAGE_CHANCE = { NEW: 10, QUALIFIED: 25, PROPOSAL: 50, NEGOTIATION: 75 };
const OPEN = Object.keys(STAGE_CHANCE); const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/; const low = (e) => String(e || "").toLowerCase();
export const leadsSales = (m) => canManageOrg(m) || (m?.managedDepartmentIds || []).length > 0;
export const chanceOf = (d) => (Number.isFinite(d.chance) ? d.chance : STAGE_CHANCE[d.status] ?? 0);
export const ownerOf = (d) => low(d.ownerEmail || d.createdByEmail);

/** One deal as the screens and the API get it. */
export function dealView(d) {
  return {
    id: sid(d._id), orgId: sid(d.orgId), departmentId: sid(d.departmentId), contactId: sid(d.contactId), projectId: d.projectId ? sid(d.projectId) : null,
    title: d.title, value: d.value ?? null, status: d.status, createdByEmail: d.createdByEmail, createdAt: d.createdAt, updatedAt: d.updatedAt, closedAt: d.closedAt || null,
    expectedClose: d.expectedClose || null, chance: d.chance ?? null, stageChance: STAGE_CHANCE[d.status] ?? null, ownerEmail: ownerOf(d) || null, areaId: d.areaId ? sid(d.areaId) : null, campaignId: d.campaignId ? sid(d.campaignId) : null, campaignFrom: d.campaignFrom || null,
  };
}

/** Checks the optional sales fields of a deal. Only fields that were sent are returned, so older callers change nothing. */
export async function readDealFields({ orgId, departmentId, input = {}, old = null }) {
  const set = {}; const empty = (v) => v === null || v === ""; const c = await ccol();
  if (input.expectedClose !== undefined) { if (!empty(input.expectedClose) && !(typeof input.expectedClose === "string" && isDate(input.expectedClose))) return fail("The expected close date isn't valid."); set.expectedClose = empty(input.expectedClose) ? null : input.expectedClose; }
  if (input.chance !== undefined) { const n = empty(input.chance) ? null : input.chance; if (n !== null && !(Number.isInteger(n) && n >= 0 && n <= 100)) return fail("The chance is a whole number from 0 to 100."); set.chance = n; }
  if (input.ownerEmail !== undefined && !empty(input.ownerEmail)) {
    const email = low(input.ownerEmail);
    if (email !== low(old?.ownerEmail)) { const { orgMembers } = await getOrgCollections(); const m = await orgMembers.findOne({ orgId: oid(orgId), email, status: "active" }); if (!m || !canAccessDepartment(m, departmentId)) return fail("The owner must be an active member who works in this department."); }
    set.ownerEmail = email;
  }
  if (input.areaId !== undefined) { if (empty(input.areaId)) set.areaId = null; else { const a = await c.findOne({ _id: oid(input.areaId), orgId: oid(orgId), kind: AREA }); if (!a || (a.archived && sid(old?.areaId) !== sid(a._id))) return fail("Sales area not found.", 404); set.areaId = a._id; } }
  if (input.campaignId !== undefined) { if (empty(input.campaignId)) set.campaignId = null; else { const { campaignExists } = await import("./campaignSales.js"); if (!(await campaignExists(orgId, input.campaignId))) return fail("Campaign not found.", 404); set.campaignId = oid(input.campaignId); } set.campaignFrom = null; }
  return { set };
}

// ---------------------------------------------------------------------------------------------------- areas
const areaView = (a) => ({ id: sid(a._id), name: a.name, leadEmail: a.leadEmail || null, archived: !!a.archived });
export async function listAreas(orgId, { all = false } = {}) { return (await (await ccol()).find({ orgId: oid(orgId), kind: AREA, ...(all ? {} : { archived: { $ne: true } }) }).sort({ name: 1 }).limit(500).toArray()).map(areaView); }
export async function saveArea({ orgId, membership, actorEmail, input = {} }) {
  if (!leadsSales(membership)) return fail("Only a manager can change sales areas.", 403);
  const c = await ccol(); const org = oid(orgId); const old = input.id ? await c.findOne({ _id: oid(input.id), orgId: org, kind: AREA }) : null; if (input.id && !old) return fail("Sales area not found.", 404);
  const name = clean(input.name ?? old?.name, 80); if (name.length < 2) return fail("Give the area a name, for example North.");
  const leadEmail = input.leadEmail === undefined ? old?.leadEmail || null : low(input.leadEmail) || null;
  if (leadEmail && leadEmail !== old?.leadEmail) { const { orgMembers } = await getOrgCollections(); if (!(await orgMembers.findOne({ orgId: org, email: leadEmail, status: "active" }))) return fail("That person isn't an active member of this company."); }
  const nameKey = name.toLowerCase(); if (await c.findOne({ orgId: org, kind: AREA, nameKey, archived: { $ne: true }, ...(old ? { _id: { $ne: old._id } } : {}) })) return fail("There is already an area with this name.", 409);
  if (!old && (await c.countDocuments({ orgId: org, kind: AREA })) >= 500) return fail("At most 500 sales areas.");
  const archived = input.archived === undefined ? !!old?.archived : input.archived === true; const doc = { name, nameKey, leadEmail, archived, updatedAt: nowIso() }; let id = old?._id;
  if (old) await c.updateOne({ _id: old._id }, { $set: doc }); else id = (await c.insertOne({ orgId: org, kind: AREA, ...doc, createdBy: actorEmail, createdAt: nowIso() })).insertedId;
  await audit({ orgId, actorEmail, recordType: "SALES_AREA", recordId: id, action: old ? "SALES_AREA_CHANGED" : "SALES_AREA_ADDED", metadata: { name, archived } });
  return { area: areaView({ _id: id, ...doc }), areas: await listAreas(orgId) };
}

// ---------------------------------------------------------------------------------------------------- targets
/** Whose targets may this person see and set? null = everybody's. */
async function targetPeople(orgId, m) {
  if (canManageOrg(m)) return null; const mine = new Set([low(m.email)]); const deps = (m.managedDepartmentIds || []).map(oid).filter(Boolean); if (!deps.length) return mine;
  const { orgMembers } = await getOrgCollections(); for (const x of await orgMembers.find({ orgId: oid(orgId), status: "active", departmentIds: { $in: [...deps, ...deps.map(sid)] } }, { projection: { email: 1 } }).toArray()) mine.add(low(x.email)); return mine;
}
export async function setTarget({ orgId, membership, actorEmail, input = {} }) {
  if (!leadsSales(membership)) return fail("Only a manager can set sales targets.", 403);
  const { scope, month } = input; const repeat = input.repeat === undefined ? 1 : input.repeat; if (!["company", "person", "area"].includes(scope)) return fail("Choose the company, a person or an area.");
  if (!MONTH.test(String(month))) return fail("Choose a month."); if (!(Number.isInteger(repeat) && repeat >= 1 && repeat <= 12)) return fail("A target can be repeated for 1 to 12 months.");
  const amount = input.amount === null || input.amount === "" ? 0 : input.amount; if (!(Number.isFinite(amount) && amount >= 0 && amount <= 1e12)) return fail("The target must be a number, zero or more.");
  if (scope !== "person" && !canManageOrg(membership)) return fail("Only an owner or admin can set this target. You can set targets for the people in your department.", 403);
  let ref = "";
  if (scope === "person") { ref = low(input.ref); const may = await targetPeople(orgId, membership); const { orgMembers } = await getOrgCollections(); if ((may && !may.has(ref)) || !(await orgMembers.findOne({ orgId: oid(orgId), email: ref, status: "active" }))) return fail("Choose a person from your team."); }
  if (scope === "area") { const a = oid(input.ref) && (await (await ccol()).findOne({ _id: oid(input.ref), orgId: oid(orgId), kind: AREA, archived: { $ne: true } })); if (!a) return fail("Sales area not found.", 404); ref = sid(a._id); }
  const c = await ccol(); const at = nowIso(); const list = Array.from({ length: repeat }, (_, i) => monthOf(addMonths(`${month}-01`, i)));
  await c.bulkWrite(list.map((m) => { const _id = fixedId(orgId, TARGET, m, scope, ref); return amount ? { updateOne: { filter: { _id }, update: { $set: { orgId: oid(orgId), kind: TARGET, month: m, scope, ref, amount: r2(amount), updatedBy: actorEmail, updatedAt: at } }, upsert: true } } : { deleteOne: { filter: { _id, orgId: oid(orgId), kind: TARGET } } }; }));
  await audit({ orgId, actorEmail, recordType: "SALES_TARGET", recordId: oid(orgId), action: "SALES_TARGET_SET", metadata: { scope, ref, month, repeat, amount: r2(amount) } });
  return { ok: true, months: list };
}

// ---------------------------------------------------------------------------------------------------- the forecast
/** Pure: deals + targets -> the forecast. A deal whose date has passed, or that has no date, is never put in a month by guess. */
export function buildForecast(deals, { months, day, targets = [], names = {} }) {
  const at = new Map(months.map((m) => [m, { month: m, open: 0, weighted: 0, won: 0, deals: 0, wonDeals: 0, target: null }])); const pile = () => ({ count: 0, value: 0, weighted: 0, deals: [] }); const late = pile(); const undated = pile(); const later = pile(); let noValue = 0; let lost = 0;
  const groups = { owner: new Map(), area: new Map(), campaign: new Map() }; const row = (g, id) => groups[g].get(id) || groups[g].set(id, { id: id || null, name: names[g]?.[id] || (id && g === "owner" ? id : null), open: 0, weighted: 0, won: 0, deals: 0, wonDeals: 0, target: null }).get(id);
  const put = (d, f) => { f(row("owner", ownerOf(d))); f(row("area", d.areaId ? sid(d.areaId) : "")); f(row("campaign", d.campaignId ? sid(d.campaignId) : "")); };
  for (const d of deals) {
    const v = Number.isFinite(d.value) ? d.value : 0;
    if (d.status === "WON") { const m = at.get(monthOf(d.closedAt || d.updatedAt || "")); if (!m) continue; const f = (x) => { x.won += v; x.wonDeals += 1; }; f(m); put(d, f); continue; }
    if (d.status === "LOST") { if (at.has(monthOf(d.closedAt || ""))) lost += 1; continue; } if (!OPEN.includes(d.status)) continue;
    if (!Number.isFinite(d.value)) noValue += 1; const w = (v * chanceOf(d)) / 100; const when = d.expectedClose; const brief = { id: sid(d._id), title: d.title, value: d.value ?? null, chance: chanceOf(d), status: d.status, expectedClose: when || null, ownerEmail: ownerOf(d) || null };
    const m = when && when >= day ? at.get(monthOf(when)) : null;
    if (!m) { const p = !when ? undated : when < day ? late : later; p.count += 1; p.value += v; p.weighted += w; if (p.deals.length < 50) p.deals.push(brief); continue; }
    const f = (x) => { x.open += v; x.weighted += w; x.deals += 1; }; f(m); put(d, f);
  }
  for (const t of targets) { if (!at.has(t.month)) continue; if (t.scope === "company") { const m = at.get(t.month); m.target = (m.target || 0) + t.amount; } else { const r = row(t.scope === "person" ? "owner" : "area", t.ref); r.target = (r.target || 0) + t.amount; } }
  const tidy = (x) => ({ ...x, open: r2(x.open), weighted: r2(x.weighted), won: r2(x.won), expected: r2(x.won + x.weighted), ...(x.target === null ? {} : { target: r2(x.target), reached: x.target ? Math.round((x.won / x.target) * 100) : null }) });
  const sum = (k) => [...at.values()].reduce((n, m) => n + (m[k] || 0), 0); const pileOut = (p) => ({ ...p, value: r2(p.value), weighted: r2(p.weighted), deals: p.deals.sort((a, b) => (b.value || 0) - (a.value || 0)) }); const hasTarget = [...at.values()].some((m) => m.target !== null);
  return { months: [...at.values()].map(tidy), total: tidy({ open: sum("open"), weighted: sum("weighted"), won: sum("won"), deals: sum("deals"), wonDeals: sum("wonDeals"), target: hasTarget ? sum("target") : null }), lost, noValue, late: pileOut(late), undated: pileOut(undated), later: pileOut(later), groups: Object.fromEntries(Object.entries(groups).map(([k, g]) => [k, [...g.values()].map(tidy).sort((a, b) => b.expected - a.expected || (b.target || 0) - (a.target || 0))])) };
}
export async function forecast({ orgId, membership, email, start, months = 6 }) {
  const n = Number(months); if (!(Number.isInteger(n) && n >= 1 && n <= 12)) return fail("Choose 1 to 12 months."); const day = today(); const first = start ? String(start) : monthOf(day); if (!MONTH.test(first)) return fail("Choose a month.");
  const list = Array.from({ length: n }, (_, i) => monthOf(addMonths(`${first}-01`, i))); const { campaignNames } = await import("./campaignSales.js");
  const [{ visibleDeals }, targets, areas, may] = await Promise.all([getAccessibleScope({ orgId, membership, email, only: ["visibleDeals"] }), (await ccol()).find({ orgId: oid(orgId), kind: TARGET, month: { $in: list } }).toArray(), listAreas(orgId, { all: true }), targetPeople(orgId, membership)]);
  const { orgMembers } = await getOrgCollections(); const people = await orgMembers.find({ orgId: oid(orgId) }, { projection: { email: 1, name: 1 } }).toArray(); const campaign = await campaignNames(orgId, visibleDeals.map((d) => d.campaignId).filter(Boolean));
  const names = { owner: Object.fromEntries(people.map((p) => [low(p.email), p.name || p.email])), area: Object.fromEntries(areas.map((a) => [a.id, a.name])), campaign };
  const mine = targets.filter((t) => !may || (t.scope === "person" && may.has(t.ref))); // a company or area target next to only some of the deals would mislead
  return { start: first, ...buildForecast(visibleDeals, { months: list, day, targets: mine, names }), targets: mine.map((t) => ({ month: t.month, scope: t.scope, ref: t.ref, amount: t.amount })), can: { targets: leadsSales(membership), all: canManageOrg(membership) }, stageChance: STAGE_CHANCE };
}
/** What the deal form and the target form offer. */
export async function salesOptions({ orgId, membership, departmentId = null }) {
  const { listCampaignChoices } = await import("./campaignSales.js"); const { orgMembers } = await getOrgCollections(); const people = await orgMembers.find({ orgId: oid(orgId), status: "active" }).sort({ email: 1 }).limit(1000).toArray();
  if (departmentId && (!toObjectId(departmentId) || !canAccessDepartment(membership, departmentId))) return fail("Department not found.", 404); const may = await targetPeople(orgId, membership);
  return { areas: await listAreas(orgId), campaigns: await listCampaignChoices(orgId), people: people.filter((p) => !departmentId || canAccessDepartment(p, departmentId)).map((p) => ({ email: low(p.email), name: p.name || p.email, target: !may || may.has(low(p.email)) })), can: { targets: leadsSales(membership), all: canManageOrg(membership) } };
}
