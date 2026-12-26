// src/lib/planGates.js
//
// Which package each premium capability belongs to: the pricing cards in orgPlans.js, enforced on the server.
// Founder rule (26 Nov 2026): special modules stay in Business and Enterprise so those packages keep their value.
//
// Who passes a gate:
//   * an organization with no package at all (legacy, unrestricted; see orgPlans.js getOrgPlan) - unchanged, as before;
//   * an organization whose package is at or above the capability's package;
//   * an organization stamped `planGrandfatheredAt` (founder decision 26 Nov 2026: "lock, keep existing"): it already had
//     a smaller package when these gates shipped, so nothing it was using is taken away.
// Everyone else gets a 403 that names the package to upgrade to.

import { PLANS, PACKAGES, PLAN_ORDER, getOrgPlan } from "./orgPlans.js";
import { getOrgCollections, toObjectId } from "./orgs.js";
import { FEATURE_ADD_ON, hasAddOn, addOnForPlan } from "./addOns.js";

export const PLAN_FEATURES = {
  advancedSharing: { min: "professional", label: "Advanced file sharing" },
  rolePermissions: { min: "professional", label: "Role-based permissions" },
  activityLogs: { min: "professional", label: "Advanced activity logs" },
  documentAi: { min: "professional", label: "The AI document assistant" },
  // Founder decision 30 Nov 2026: the business modules start at Professional; Starter is documents, storage and CRM.
  // Not isNew, so grandfathered companies keep them; pilotException: companies whose people were already emailed
  // the "from $7.99" pilot offer before 1 Dec 2026 keep them on Starter (see moduleGate.js); pkIncluded: Pakistan's
  // Starter (PKR 8,000, billingRegion "PK") keeps them (founder decision 30 Nov 2026: the restriction is USD-only).
  finance: { min: "professional", label: "Finance and accounting", pilotException: true, pkIncluded: true },
  inventory: { min: "professional", label: "Inventory, stock and purchasing", pilotException: true, pkIncluded: true },
  hr: { min: "professional", label: "HR and workforce", pilotException: true, pkIncluded: true },
  // Founder decision 30 Nov 2026: the industry editions follow the same Starter rule.
  industry: { min: "professional", label: "The industry editions (Health, Legal, Education, Hospitality, Government, Private Capital and Regulated OS)", pilotException: true, pkIncluded: true },
  // Founder decision 25 Dec 2026: budgets and close, supplier quotes, service contracts, hiring, reports and forms start at Business;
  // the five big ERP screens need Business ERP or Enterprise. In every country, with no exception for earlier companies.
  erpMore: { min: "business", label: "Budgets and month-end close, supplier quotes, service contracts, hiring, and the report builder", isNew: true },
  erpOps: { min: "enterprise", from: "business_erp", label: "The ERP part with manufacturing, quality, project control, shipping and maintenance", isNew: true },
  adminDashboard: { min: "business", label: "The advanced admin dashboard" },
  orgPolicies: { min: "business", label: "Organization-wide policies" },
  auditLogs: { min: "business", label: "Advanced audit logs" },
  deviceControl: { min: "business", label: "Device and session management" },
  clientPortal: { min: "business", label: "Secure client portals" },
  customDomain: { min: "business", label: "A custom domain" },
  ownEmailAddress: { min: "business", label: "Sending emails from your own address", isNew: true },
  advancedAi: { min: "business", label: "The advanced AI assistant" },
  apiAccess: { min: "business", label: "API access" },
  sso: { min: "enterprise", label: "Single sign-on (SSO)", isNew: true }, // did not exist before the gates, so nothing to keep
  retentionPolicies: { min: "enterprise", label: "Custom retention policies" },
  advancedCompliance: { min: "enterprise", label: "Advanced security and compliance" },
  enterpriseSecurity: { min: "enterprise", label: "Enterprise security configuration" },
  payroll: { min: "business", label: "Payroll", isNew: true },
  aiGateway: { min: "enterprise", label: "AI Gateway (connect ChatGPT, Claude and other assistants)", isNew: true }, // owner decision 28 Nov 2026: Enterprise; Business add-on $99 / PKR 12,000 // owner decision 27 Nov 2026: Business + Enterprise; Professional add-on $35 / PKR 7,500
  powerBi: { min: "enterprise", label: "Microsoft Power BI integration", isNew: true },
  // Customization Studio SOW (13 Dec 2026). The basic brand kit is in every package; these two are differentiated.
  // No new price: the SOW's proposed white-label add-on is not authorized, so white-label is Enterprise-only for now.
  branchBranding: { min: "business", label: "Branch brand kits", isNew: true },
  whiteLabel: { min: "enterprise", label: "White-label (remove \"Powered by Inaya Network\")", isNew: true },
  // Inaya Code SOW (Phase 1, 20 Dec 2026): private git hosting. Business and Enterprise, behind FEATURE_INAYA_CODE (default off).
  inayaCode: { min: "business", label: "Inaya Code (private git repositories)", isNew: true },
  qualityAtp: { min: "enterprise", label: "Quality control & available-to-promise", isNew: true }, // owner decision 7 Dec 2026: Enterprise, or Professional / Business with the $29 add-on // owner decisions 27 Nov 2026: Enterprise, or Business with the $79 / PKR 10,000 add-on (addOns.js)
};

/** Beta switches that are also package features: the switch only works on the right package. */
export const FLAG_PLAN_FEATURE = {
  FEATURE_ADVANCED_SHARING: "advancedSharing",
  FEATURE_DEVICE_CONTROL: "deviceControl",
  FEATURE_COMPLIANCE_READINESS: "advancedCompliance",
  FEATURE_GOVERNMENT_SECURITY_PROFILE: "enterpriseSecurity",
  FEATURE_CUSTOMER_MANAGED_KEYS: "enterpriseSecurity",
  FEATURE_POWER_BI: "powerBi",
  FEATURE_QUALITY_ATP: "qualityAtp",
  FEATURE_AI_GATEWAY: "aiGateway",
  FEATURE_PAYROLL_TAX_PROVIDERS: "aiGateway",
  FEATURE_INAYA_CODE: "inayaCode",
};
/** Package switches that are on by default once the package includes them (a company can still switch them off). */
// Power BI (owner approval 27 Nov 2026): on for Enterprise, and for Business once the add-on is bought.
export const DEFAULT_ON_FLAGS = new Set(["FEATURE_DEVICE_CONTROL", "FEATURE_POWER_BI"]);

/** Pure: may this organization use the capability? `org` needs plan, extraUsers, noPlanConfirmedAt, planGrandfatheredAt. */
export function planAllows(org, key) {
  const f = PLAN_FEATURES[key];
  if (!f) return false;
  const plan = getOrgPlan(org);
  if (plan.id === null) return true; // legacy, unrestricted
  if (org?.planGrandfatheredAt && !f.isNew) return true;
  if (f.pilotException && org?.pilotModulesAt) return true; // emailed the "from $7.99" pilot offer before the change
  if (f.pkIncluded && org?.billingRegion === "PK") return true; // Pakistan's Starter keeps the business modules
  if (FEATURE_ADD_ON[key] && hasAddOn(org, FEATURE_ADD_ON[key])) return true; // bought as a Professional add-on
  return PLAN_ORDER.indexOf(plan.id) >= PLAN_ORDER.indexOf(f.min);
}

/** Pure: the message for a refused capability. */
export function planGateMessage(org, key) {
  const f = PLAN_FEATURES[key]; const plan = getOrgPlan(org);
  if (f.from) return `${f.label} is included in the ${PACKAGES[f.from].name} and Enterprise packages. Your company is on ${plan.name}. Choose ${PACKAGES[f.from].name} in Billing to use it.`;
  const target = PLANS[f.min].name;
  const addOn = FEATURE_ADD_ON[key] && addOnForPlan(FEATURE_ADD_ON[key], plan.id);
  return `${f.label} is included in the ${target}${f.min === "enterprise" ? "" : f.min === "professional" ? ", Business and Enterprise" : " and Enterprise"} package${f.min === "enterprise" ? "" : "s"}. Your company is on ${plan.name}. ${addOn ? "Add it in Billing > Add-ons, or upgrade" : "Upgrade in Billing"} to use it.`;
}

export const PLAN_GATE_PROJECTION = { plan: 1, extraUsers: 1, noPlanConfirmedAt: 1, planGrandfatheredAt: 1, addOns: 1, freeAddOns: 1, pilotModulesAt: 1, billingRegion: 1 };

/** Route helper: null when allowed, else { error, status: 403, code: "PLAN_UPGRADE_REQUIRED", requiredPlan }. */
export async function requirePlanFeature(orgId, key, org = null) {
  if (!PLAN_FEATURES[key]) throw new Error(`Unknown plan feature ${key}`);
  let o = org;
  if (!o || !("plan" in o)) {
    const { orgs } = await getOrgCollections();
    o = await orgs.findOne({ _id: toObjectId(orgId) }, { projection: PLAN_GATE_PROJECTION });
  }
  if (planAllows(o, key)) return null;
  return { error: planGateMessage(o, key), status: 403, code: "PLAN_UPGRADE_REQUIRED", requiredPlan: PLAN_FEATURES[key].from || PLAN_FEATURES[key].min };
}

/** Every capability with whether this organization has it, for the Billing view and the in-app upgrade prompts. */
export function planFeatureMap(org) {
  return Object.fromEntries(Object.entries(PLAN_FEATURES).map(([k, f]) => [k, { allowed: planAllows(org, k), requiredPlan: f.from || f.min, label: f.label }]));
}
