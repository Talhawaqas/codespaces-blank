// src/lib/costVisibility.js -- the company can hide what things cost (and so the margin) from staff who don't need it.
//   org.costView = { hide: true, shopManagers: bool, setAt, setBy }      unset = as before, every role sees what it always saw
// Always allowed: the owner, admins, finance, and department managers. The owner may add shop managers.
// The numbers are taken out on the server, so they are not in the page, the app or a file. Purchase orders and suppliers' quotes keep
// their prices: the people who buy need them, and only they can open those.
import { getOrgCollections, toObjectId } from "./orgs.js";
import { logOrgActivity } from "./org-activity-log.js";
import { companyRules, clearCompanyMfaCache } from "./companyMfa.js";
import { seesStockValue } from "./stock-control/access.js";

const KEYS = /^(unitCost|costPrice|avgCost|averageCost|lastPurchaseCost|cost|costs|costMinor|totalCost|unitCostMinor|costAtMovement|estimatedCost|runCost|serviceCost|lifetimeCost|costSoFar|costExpected|costPerHour|margin|margins|marginPct|marginMinor|grossMargin|profit|stockValue|costAtEnd|profitAtEnd|varianceValue)$/;
/** A copy without costs and margins. Dates and ids are left alone. */
export function withoutCosts(v, depth = 0) {
  if (v === null || typeof v !== "object" || depth > 12) return v;
  if (Array.isArray(v)) return v.map((x) => withoutCosts(x, depth + 1));
  const proto = Object.getPrototypeOf(v); if (proto !== Object.prototype && proto !== null) return v;
  const out = {}; for (const [k, x] of Object.entries(v)) { if (KEYS.test(k)) out[k] = null; else if (k === "flags" && Array.isArray(x)) out[k] = x.filter((f) => f?.kind !== "MARGIN_EROSION"); else out[k] = withoutCosts(x, depth + 1); } return out;
}

/** True when this person may not see costs in this company. */
export async function costsHidden(orgId, membership) {
  const { costView } = await companyRules(orgId); if (!costView?.hide || seesStockValue(membership)) return false;
  return !(costView.shopManagers && membership?.commerceRole === "manager");
}
/** For routes: the reply as this person may see it. */
export const forViewer = async (orgId, membership, data) => (data && !data.error && (await costsHidden(orgId, membership)) ? { ...withoutCosts(data), costsHidden: true } : data);
/** Someone who can't see a cost can't change it either: an empty box on their screen must not wipe the real price. */
export const dropCostInput = (body) => Object.fromEntries(Object.entries(body || {}).filter(([k]) => !KEYS.test(k)));
export const NO_COSTS = { error: "The owner chose who sees what things cost, and your role isn't one of them.", status: 403, code: "COSTS_HIDDEN" };

export const costViewOf = (org) => ({ hide: !!org?.costView?.hide, shopManagers: !!org?.costView?.shopManagers });
export async function setCostView({ orgId, membership, actorEmail, hide, shopManagers = false }) {
  if (membership?.role !== "owner") return { error: "Only the owner can change this.", status: 403 };
  if (typeof hide !== "boolean" || typeof shopManagers !== "boolean") return { error: "Say whether costs should be hidden.", status: 400 };
  const { orgs } = await getOrgCollections();
  await orgs.updateOne({ _id: toObjectId(orgId) }, hide ? { $set: { costView: { hide: true, shopManagers, setAt: new Date().toISOString(), setBy: actorEmail } } } : { $unset: { costView: "" } }); clearCompanyMfaCache();
  await logOrgActivity({ orgId, recordType: "ORGANIZATION", recordId: String(orgId), actorEmail, action: "COST_VIEW_SET", metadata: { hide, shopManagers } }); return { hide, shopManagers: hide && shopManagers };
}
