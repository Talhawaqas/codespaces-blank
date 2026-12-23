// src/lib/erx/levels.js -- which part of ERX a company has (founder decision 22 Dec 2026; in beta, not on sale yet).
//
//   core   ERX ($49 add-on on Professional and Business): stock, purchasing, sales, finance and tasks. A person approves
//          every action.
//   plus   ERX Plus ($99 add-on; part of Enterprise): every module in the company's package, and rules that may act by
//          themselves inside the owner's limits.
//
// A beta or pilot company (FEATURE_ERX is on for it) has everything until it buys one of the two. The switch itself is a
// separate question: featureFlags.js. Anything unclear counts as core, so nothing acts by itself by accident. Pure.
import { hasAddOn, ADD_ONS } from "../addOns.js";

export const CORE_MODULES = new Set(["osHome", "tasks", "projects", "departments", "crm", "appointments", "campaigns", "manageOrders", "inayaConnect", "procurement", "inventory", "pos", "growth", "online", "finance", "bookkeeper", "support", "portalRequests"]);
export const bought = (org) => (hasAddOn(org, "actionsPlus") ? "plus" : hasAddOn(org, "actions") ? "core" : null);
export function erxLevel(org) { return bought(org) || (org?.plan === "enterprise" || org?.features?.FEATURE_ERX === true ? "plus" : "core"); }
export const mayActAlone = (org) => erxLevel(org) === "plus";
export const inLevel = (org, module) => mayActAlone(org) || CORE_MODULES.has(module);
/** Open beta (co-founder decision 23 Dec 2026): an owner or admin on Professional, Business or Enterprise switches it on themselves
 *  under Settings > Beta features. It costs nothing during the beta and everything inside starts switched off. Set BETA to false
 *  to go back to "only Inaya can start it"; FEATURE_ERX=off stops it for everyone at once. */
export const BETA = true;
export const maySwitchOn = (org) => (BETA && ["professional", "business", "enterprise"].includes(org?.plan)) || (!!ADD_ONS.actionsPlus.forSale && (org?.plan === "enterprise" || !!bought(org)));
export const PLUS_ONLY = "Letting a rule act by itself is part of ERX Plus. A person approves every action in your package.";
