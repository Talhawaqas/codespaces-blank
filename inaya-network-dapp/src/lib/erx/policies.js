// src/lib/erx/policies.js -- delegation rules and their allowances (ERX SOW 3, 4.4).
//
// A rule lets ONE named action run by itself inside limits the company owner set, for example: this product, this pair of
// branches, at most this many per request, this many requests a day, on these days and hours, until this date. What rules exist
// and how each is measured: delegation.js. A rule is
// never edited: a change is a new version, so every automatic action names the exact version that allowed it.
//
// Allowances are counted per business day in the company's time zone with one conditional update, so two workers, or a
// person and the rule at the same moment, can never go over a limit together.
import { mayActAlone, PLUS_ONLY } from "./levels.js";
import { getOrgCollections } from "../orgs.js";
import { KINDS, kindOf, kindOfWorkflow, scopeKeyOf, measureOf, say, unitsOf, kindObjections } from "./delegation.js";
import { canManageOrg } from "../orgGates.js";
import { zonedDateKey, zonedParts } from "../engagement/time.js";
import { ccol, K, oid, sid, nowIso, fail, clean, r6, ensureErxIndexes, isKeyConflict, auditAction, getErxSettings, memberByEmail } from "./store.js";

const DAYS = [0, 1, 2, 3, 4, 5, 6];
/** Owners set the limits. An owner may also name admins who can (Settings > Rules). */
export const canSetPolicies = (m, settings) => m?.role === "owner" || (canManageOrg(m) && (settings?.policyManagers || []).includes(String(m?.email || "").toLowerCase()));

const kindOfPolicy = (p) => p.kindOfRule || "transfer"; // rules made before there were several kinds
function titleOf(p, names) {
  const k = kindOfPolicy(p); const n = (id) => names[sid(id)] || null;
  return { transfer: () => `${n(p.scope.productId) || p.scope.sku}: ${n(p.scope.fromWarehouseId)} to ${n(p.scope.toWarehouseId)}`, step: () => names[`wf:${p.workflow}`] || p.workflow, reminder: () => `Payment reminders in ${p.unit}`, supplier: () => `${p.workflow === "procurement.order_send" ? "Send approved orders to" : "Create orders with"} ${n(p.scope.supplierId) || "a supplier"} in ${p.unit}`, bank: () => `Received payments in ${p.unit}` }[k]();
}
export function policyView(p, names = {}) {
  const kind = kindOfPolicy(p); const L = p.limits; const s = (n) => (n === null || n === undefined ? null : say(kind, n, p.unit));
  return { id: p.policyId, version: p.version, workflow: p.workflow, kind, noun: KINDS[kind].noun, title: titleOf(p, names), status: p.xStatus === "POLICY_ACTIVE" && p.expiresAt <= nowIso() ? "EXPIRED" : p.xStatus.replace("POLICY_", ""), unit: p.unit, units: unitsOf(kind, p.unit),
    scope: { sku: p.scope.sku || null, ...Object.fromEntries(["productId", "fromWarehouseId", "toWarehouseId", "supplierId"].filter((f) => p.scope[f]).map((f) => [f, sid(p.scope[f])])), currency: p.scope.currency || null },
    limits: L, words: { perAction: kind === "step" ? null : s(L.perAction), perDayQuantity: kind === "step" ? null : s(L.perDayQuantity), hardCapPerAction: s(L.hardCapPerAction), hardCapPerDay: s(L.hardCapPerDay) }, window: p.window, capOverride: p.capOverride, expiresAt: p.expiresAt, createdBy: p.createdBy, createdAt: p.createdAt, endedBy: p.endedBy || null, endedAt: p.endedAt || null };
}

/** What the rule is about, checked against the company's records. -> { scope, unit, names } or a fail(). */
async function scopeFor({ orgId, kind, wf, input }) {
  const { products, warehouses, suppliers } = await getOrgCollections(); const o = oid(orgId);
  if (kind === "transfer") {
    const [p, from, to] = await Promise.all([products.findOne({ _id: oid(input.productId), orgId: o, deletedAt: null }), warehouses.findOne({ _id: oid(input.fromWarehouseId), orgId: o }), warehouses.findOne({ _id: oid(input.toWarehouseId), orgId: o })]);
    if (!p) return fail("Choose the product this rule is for.", 404); if (!from || !to || sid(from._id) === sid(to._id)) return fail("Choose the sending and the receiving branch.", 400);
    const unit = p.unit || "each"; if (input.unit && input.unit !== unit) return fail(`${p.name} is counted in ${unit}, not ${input.unit}. Write the limit in ${unit}.`, 400, "UNIT");
    return { scope: { productId: p._id, sku: p.sku, fromWarehouseId: from._id, toWarehouseId: to._id }, unit, names: { [sid(p._id)]: p.name, [sid(from._id)]: from.name, [sid(to._id)]: to.name } };
  }
  if (kind === "step") return { scope: {}, unit: "step", names: { [`wf:${wf.key}`]: wf.label } };
  const currency = String(input.currency || "").trim().toUpperCase(); if (!/^[A-Z]{3}$/.test(currency)) return fail("Choose the currency this rule is for.");
  if (kind !== "supplier") return { scope: { currency }, unit: currency, names: {} };
  const s = oid(input.supplierId) ? await suppliers.findOne({ _id: oid(input.supplierId), orgId: o, deletedAt: null }) : null; if (!s) return fail("Choose the supplier this rule is for.", 404);
  return { scope: { supplierId: s._id, currency }, unit: currency, names: { [sid(s._id)]: s.name } };
}

export async function createPolicy({ orgId, membership, email, input }) {
  const settings = await getErxSettings(orgId);
  if (!canSetPolicies(membership, settings)) return fail("Only the company owner, or an admin the owner named, can set delegation rules.", 403, "POLICY_OWNER");
  const { getWorkflow } = await import("./registry.js"); const wf = getWorkflow(input?.workflow);
  if (!wf) return fail("Unknown workflow.", 404);
  { const { orgs } = await getOrgCollections(); if (!mayActAlone(await orgs.findOne({ _id: oid(orgId) }, { projection: { plan: 1, addOns: 1, freeAddOns: 1, features: 1 } }))) return fail(PLUS_ONLY, 403, "PLAN_UPGRADE_REQUIRED"); }
  const kind = kindOfWorkflow(wf); if (!kind) return fail("This action always needs a person's approval. It can't be delegated to a rule.", 400, "NOT_DELEGABLE");
  await ensureErxIndexes(); const o = oid(orgId); const sc = await scopeFor({ orgId, kind, wf, input }); if (sc.error) return sc; const { scope, unit, names } = sc;
  const num = (v) => (v === undefined || v === null || v === "" ? null : Number(v));
  const perAction = kind === "step" ? 1 : num(input.perAction), perDayCount = num(input.perDayCount) ?? 1, perDayQuantity = num(input.perDayQuantity) ?? (perAction || 0) * perDayCount;
  if (!(perAction > 0)) return fail(kind === "transfer" ? "Enter the most one request may move." : `Enter the highest amount of one ${KINDS[kind].noun}.`);
  if (!Number.isInteger(perDayCount) || perDayCount < 1 || perDayCount > 50) return fail(`${KINDS[kind].noun[0].toUpperCase()}${KINDS[kind].noun.slice(1)}s a day must be a whole number from 1 to 50.`);
  const maxRound = kind === "reminder" ? num(input.maxRound) ?? 2 : null; if (kind === "reminder" && ![1, 2, 3].includes(maxRound)) return fail("Choose up to which reminder the rule may send: 1, 2 or 3.");
  if (!(perDayQuantity >= perAction)) return fail("The daily quantity can't be smaller than one request.");
  const hardCapPerAction = num(input.hardCapPerAction), hardCapPerDay = num(input.hardCapPerDay);
  if (hardCapPerAction !== null && !(hardCapPerAction >= perAction)) return fail("The hard limit per request can't be smaller than what the rule may do by itself.");
  if (hardCapPerDay !== null && !(hardCapPerDay >= perDayQuantity)) return fail("The hard limit per day can't be smaller than what the rule may do by itself.");
  const days = Array.isArray(input.days) && input.days.length ? [...new Set(input.days.map(Number))].filter((d) => DAYS.includes(d)).sort() : DAYS;
  const hm = (v, d) => (v === undefined || v === null || v === "" ? d : /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null);
  const fromTime = hm(input.fromTime, "00:00"), toTime = hm(input.toTime, "23:59"); if (!fromTime || !toTime || fromTime >= toTime) return fail("Give the hours as 08:00 to 18:00.");
  const exp = input.expiresAt ? new Date(input.expiresAt) : new Date(Date.now() + 30 * 86400000);
  if (Number.isNaN(exp.getTime()) || exp <= new Date() || exp > new Date(Date.now() + 366 * 86400000)) return fail("The rule must end on a future date, at most a year from now.");
  const scopeKey = scopeKeyOf(wf.key, kind, scope);
  const c = await ccol(); const now = nowIso();
  const prev = await c.findOne({ orgId: o, kind: K.policy, xKey: `policy:${scopeKey}` });
  const doc = { orgId: o, kind: K.policy, policyId: prev?.policyId || `RULE-${String(await (await import("../commerce/store.js")).nextNumber(orgId, "erx_policy")).padStart(4, "0")}`, version: (prev?.version || 0) + 1, workflow: wf.key, kindOfRule: kind, scopeKey, scope, unit,
    limits: { perAction, perDayCount, perDayQuantity, hardCapPerAction, hardCapPerDay, ...(maxRound ? { maxRound } : {}) }, window: { days, fromTime, toTime }, capOverride: input.capOverride === "owner" ? "owner" : "none", expiresAt: exp.toISOString(),
    xKey: `policy:${scopeKey}`, xStatus: "POLICY_ACTIVE", createdBy: email, createdAt: now, updatedAt: now };
  if (prev) { const u = await c.updateOne({ _id: prev._id, xStatus: "POLICY_ACTIVE" }, { $set: { xStatus: "POLICY_SUPERSEDED", endedBy: email, endedAt: now, updatedAt: now }, $unset: { xKey: "" } }); if (u.modifiedCount !== 1) return fail("This rule changed at the same moment. Reload and try again.", 409); }
  try { doc._id = (await c.insertOne(doc)).insertedId; } catch (e) { if (isKeyConflict(e)) return fail("The same rule was just saved. Reload.", 409); throw e; }
  await auditAction({ orgId, recordId: doc._id, actorEmail: email, action: "ACTION_RULE_SET", previousState: prev ? `${prev.policyId} v${prev.version}` : null, newState: `${doc.policyId} v${doc.version}`, metadata: { workflow: wf.key, limits: doc.limits, unit, expiresAt: doc.expiresAt } });
  return { policy: policyView(doc, names) };
}

export async function endPolicy({ orgId, membership, email, policyId }) {
  if (!canManageOrg(membership)) return fail("Only an owner or admin can stop a rule.", 403);
  const c = await ccol(); const now = nowIso();
  const p = await c.findOneAndUpdate({ orgId: oid(orgId), kind: K.policy, policyId: String(policyId), xStatus: "POLICY_ACTIVE" }, { $set: { xStatus: "POLICY_REVOKED", endedBy: email, endedAt: now, updatedAt: now }, $unset: { xKey: "" } }, { returnDocument: "after" });
  if (!p) return fail("That rule isn't active.", 404);
  await auditAction({ orgId, recordId: p._id, actorEmail: email, action: "ACTION_RULE_STOPPED", previousState: "ACTIVE", newState: "REVOKED", metadata: { rule: p.policyId, version: p.version } });
  return { policy: policyView(p) };
}

export async function listPolicies({ orgId }) {
  const c = await ccol(); const { products, warehouses, suppliers } = await getOrgCollections(); const { WORKFLOWS } = await import("./registry.js"); const o = oid(orgId);
  const rows = await c.find({ orgId: o, kind: K.policy }).sort({ createdAt: -1 }).limit(100).toArray();
  const names = Object.fromEntries(WORKFLOWS.map((w) => [`wf:${w.key}`, w.label])); const ids = (f) => [...new Set(rows.map((r) => r.scope[f]).filter(Boolean))];
  for (const p of await products.find({ _id: { $in: ids("productId") }, orgId: o }, { projection: { name: 1 } }).toArray()) names[sid(p._id)] = p.name;
  for (const w of await warehouses.find({ _id: { $in: [...ids("fromWarehouseId"), ...ids("toWarehouseId")] }, orgId: o }, { projection: { name: 1 } }).toArray()) names[sid(w._id)] = w.name;
  for (const v of await suppliers.find({ _id: { $in: ids("supplierId") }, orgId: o }, { projection: { name: 1 } }).toArray()) names[sid(v._id)] = v.name;
  const day = zonedDateKey(new Date(), await companyZone(orgId));
  const used = new Map((await c.find({ orgId: o, kind: K.counter, day }).toArray()).map((x) => [x.policyId, x]));
  return { policies: rows.map((r) => ({ ...policyView(r, names), usedToday: { requests: used.get(r.policyId)?.autoCount || 0, quantity: used.get(r.policyId)?.autoQty || 0, allQuantity: used.get(r.policyId)?.totalQty || 0 } })) };
}
export async function companyZone(orgId) { const { getSettings } = await import("../commerce/store.js"); return (await getSettings(orgId).catch(() => ({}))).timezone || "UTC"; }

/** The active rule for this command, or null. Only actions that can be delegated have one. */
export async function policyFor({ orgId, workflow, command }) {
  const kind = kindOf(command?.type); if (!kind) return null; const scope = KINDS[kind].from(command);
  const c = await ccol(); return c.findOne({ orgId: oid(orgId), kind: K.policy, xKey: `policy:${scopeKeyOf(workflow, kind, scope)}`, xStatus: "POLICY_ACTIVE" });
}
export const policyStamp = (p) => (p ? `${p.policyId}@${p.version}` : "none");

/** Every reason the rule does NOT cover this action. Empty = covered. Limits per day are enforced again when reserved. */
export async function policyObjections({ orgId, policy, finding, now = new Date(), operationId = null }) {
  const kind = kindOf(finding.command?.type); if (!kind) return ["This action always needs a person's approval."]; if (!policy) return [KINDS[kind].needs];
  const out = []; const { n, unit } = measureOf(finding.command); const settings = await getErxSettings(orgId); const L = policy.limits; const { orgs } = await getOrgCollections();
  if (!mayActAlone(await orgs.findOne({ _id: oid(orgId) }, { projection: { plan: 1, addOns: 1, freeAddOns: 1, features: 1 } }))) return [PLUS_ONLY]; // the package changed after the rule was made
  if (policy.expiresAt <= now.toISOString()) out.push(`Rule ${policy.policyId} ended on ${policy.expiresAt.slice(0, 10)}.`);
  if (unit !== policy.unit) out.push(`The rule counts in ${policy.unit}, this is now counted in ${unit}.`);
  if (!(n > 0)) out.push("There is no amount to check against the rule.");
  // read-only look at today's allowance, so a used-up rule doesn't start work it can't finish (reserveAllowance decides)
  const used = await (await ccol()).findOne({ orgId: oid(orgId), xKey: `count:${policy.policyId}:${zonedDateKey(now, await companyZone(orgId))}` });
  if (used && n <= L.perAction && !used.ops?.some((x) => x.id === operationId)) { const no = allowanceObjection({ policy, used, quantity: n, auto: true }); if (no) out.push(no.message); }
  if (n > L.perAction) out.push(`${say(kind, n, unit)} is more than the ${KINDS[kind].money ? say(kind, L.perAction, policy.unit) : L.perAction} the rule allows in one ${KINDS[kind].noun}.`);
  out.push(...kindObjections({ kind, policy, finding, settings }));
  const tz = await companyZone(orgId); const z = zonedParts(now, tz); const wd = new Date(Date.UTC(z.year, z.month - 1, z.day)).getUTCDay(); const hm = `${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}`;
  if (!policy.window.days.includes(wd) || hm < policy.window.fromTime || hm > policy.window.toTime) out.push("It is outside the days or hours the rule may act.");
  if (finding.cautions?.length) out.push(...finding.cautions.map((x) => x.text || String(x)));
  if (finding.missing?.length) out.push("Some evidence is missing.");
  const setter = await memberByEmail(orgId, policy.createdBy);
  if (!setter || !canSetPolicies(setter, settings)) out.push("The person who set the rule no longer has the authority to set it.");
  return out;
}

const allowanceObjection = ({ policy, used, quantity, auto, overrideCap = false }) => { const L = policy.limits; const kind = kindOfPolicy(policy); const w = (n) => say(kind, n, policy.unit); const noun = KINDS[kind].noun; const left = (n) => (KINDS[kind].money ? w(n) : n);
  if (auto && used.autoCount >= L.perDayCount) return { code: "DAILY_COUNT", message: `The rule already used its ${L.perDayCount} ${noun}${L.perDayCount === 1 ? "" : "s"} for today.` };
  if (auto && used.autoQty > r6(L.perDayQuantity - quantity)) return { code: "DAILY_QUANTITY", message: `The rule may ${kind === "transfer" ? "move" : "use"} ${w(L.perDayQuantity)} a day and ${left(used.autoQty)} are already used.` };
  if (L.hardCapPerDay !== null && !overrideCap && used.totalQty > r6(L.hardCapPerDay - quantity)) return { code: "HARD_CAP_DAY", message: `The company's hard limit is ${w(L.hardCapPerDay)} a day for this; ${left(used.totalQty)} are already used today.` };
  return null; };

/** Atomically takes this action's share of the day's allowance. Repeating it for the same operation changes nothing. */
export async function reserveAllowance({ orgId, policy, operationId, quantity, auto, overrideCap = false, now = new Date() }) {
  const c = await ccol(); const o = oid(orgId); const day = zonedDateKey(now, await companyZone(orgId)); const xKey = `count:${policy.policyId}:${day}`; const L = policy.limits;
  if (await c.findOne({ orgId: o, xKey, "ops.id": operationId })) return { ok: true, day };
  await c.updateOne({ orgId: o, xKey }, { $setOnInsert: { orgId: o, kind: K.counter, xKey, policyId: policy.policyId, day, autoCount: 0, autoQty: 0, totalQty: 0, ops: [] } }, { upsert: true }).catch((e) => { if (!isKeyConflict(e)) throw e; });
  const filter = { orgId: o, xKey, "ops.id": { $ne: operationId } };
  if (auto) { filter.autoCount = { $lt: L.perDayCount }; filter.autoQty = { $lte: r6(L.perDayQuantity - quantity) }; }
  if (L.hardCapPerDay !== null && !overrideCap) filter.totalQty = { $lte: r6(L.hardCapPerDay - quantity) };
  const r = await c.updateOne(filter, { $inc: { totalQty: quantity, ...(auto ? { autoCount: 1, autoQty: quantity } : {}) }, $push: { ops: { id: operationId, quantity, auto: !!auto, at: now.toISOString() } } });
  if (r.modifiedCount === 1) return { ok: true, day };
  const cur = await c.findOne({ orgId: o, xKey });
  if (cur?.ops?.some((x) => x.id === operationId)) return { ok: true, day };
  return { ok: false, ...(allowanceObjection({ policy, used: cur, quantity, auto, overrideCap }) || { code: "DAILY_COUNT", message: "Today's allowance is used up." }) };
}
/** Gives the share back when the command definitely did not happen. */
export async function releaseAllowance({ orgId, operationId }) {
  const c = await ccol(); const o = oid(orgId); const cur = await c.findOne({ orgId: o, kind: K.counter, "ops.id": operationId }); const op = cur?.ops.find((x) => x.id === operationId); if (!op) return;
  await c.updateOne({ _id: cur._id, "ops.id": operationId }, { $inc: { totalQty: -op.quantity, ...(op.auto ? { autoCount: -1, autoQty: -op.quantity } : {}) }, $pull: { ops: { id: operationId } } });
}

/** Hard limits also bind people. Only when the rule itself says so may the owner go past them, with a reason. */
export function hardCapCheck({ policy, quantity, membership, override }) {
  const cap = policy?.limits?.hardCapPerAction; if (!policy || cap === null || cap === undefined || quantity <= cap) return { ok: true, overridden: false };
  const kind = kindOfPolicy(policy); const msg = `The company's hard limit is ${say(kind, cap, policy.unit)} in one ${KINDS[kind].noun}.`;
  if (policy.capOverride !== "owner") return { ok: false, ...fail(`${msg} Nobody can approve more until the rule is changed.`, 403, "HARD_CAP") };
  if (membership?.role !== "owner") return { ok: false, ...fail(`${msg} Only the company owner can approve more.`, 403, "HARD_CAP") };
  if (!clean(override?.reason, 300)) return { ok: false, ...fail(`${msg} As the owner you can approve more: give a reason.`, 409, "HARD_CAP_REASON") };
  return { ok: true, overridden: true };
}
