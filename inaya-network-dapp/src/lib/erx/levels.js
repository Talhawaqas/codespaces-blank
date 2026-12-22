// src/lib/erx/levels.js -- which part of the Action Inbox a company has (founder decision 22 Dec 2026; not on sale yet).
//
//   core   Action Inbox ($49 add-on on Professional and Business): stock, purchasing, sales, finance and tasks. A person approves
//          every action.
//   plus   Action Inbox Plus ($99 add-on; part of Enterprise): every module in the company's package, and rules that may act by
//          themselves inside the owner's limits.
//
// A pilot company (Inaya switched FEATURE_ERX on for it) has everything until it buys one of the two. The switch itself is a
// separate question: featureFlags.js. Anything unclear counts as core, so nothing acts by itself by accident. Pure.
import { hasAddOn, ADD_ONS } from "../addOns.js";

export const CORE_MODULES = new Set(["osHome", "tasks", "projects", "departments", "crm", "appointments", "campaigns", "manageOrders", "inayaConnect", "procurement", "inventory", "pos", "growth", "online", "finance", "bookkeeper", "support", "portalRequests"]);
export const bought = (org) => (hasAddOn(org, "actionsPlus") ? "plus" : hasAddOn(org, "actions") ? "core" : null);
export function erxLevel(org) { return bought(org) || (org?.plan === "enterprise" || org?.features?.FEATURE_ERX === true ? "plus" : "core"); }
export const mayActAlone = (org) => erxLevel(org) === "plus";
export const inLevel = (org, module) => mayActAlone(org) || CORE_MODULES.has(module);
/** Once it is on sale, Enterprise can switch it on itself. Until then only Inaya can, for a pilot. */
export const maySwitchOn = (org) => !!ADD_ONS.actionsPlus.forSale && (org?.plan === "enterprise" || !!bought(org));
export const PLUS_ONLY = "Letting a rule act by itself is part of Action Inbox Plus. A person approves every action in your package.";
