// src/lib/erx/registry.js -- every workflow Inaya can run, and whether a company may use it.
//
// A workflow = { key, module, label, about, trigger, owner, rule, action, entitlement?, feature?, vertical?, sensitive?,
//   audience(member), approver(member), detect(ctx) -> { findings, nextCursor?, checked? }, edit?, config? }   (which actions a rule may run by itself: delegation.js)
// `detect` reads the company's own records and never writes. With ctx.caseKey it answers for that one case, which is how a
// case is checked again right before anything is done, and how the outcome is confirmed afterwards.
import { NAV_ITEMS } from "../navigation/navItems.js";
import { planAllows } from "../planGates.js";
import { resolveFeature } from "../featureFlags.js";
import { inLevel } from "./levels.js";
import { shortage, shortfall, orderSend } from "./workflows/stock.js";
import { bankMatch, unmatched, overdue } from "./workflows/finance.js";
import { supplierBill } from "./workflows/bills.js";
import { SALES } from "./workflows/sales.js";
import { PEOPLE } from "./workflows/people.js";
import { DOCS } from "./workflows/docs.js";
import { TRUST } from "./workflows/trust.js";
import { INDUSTRY } from "./workflows/industry.js";
import { ENTERPRISE } from "./workflows/enterprise.js";
import { CODE_RULES } from "./workflows/code.js";
import { ERP } from "./workflows/erp.js";
import { OWN } from "./workflows/own.js";

/** The modules this version of the product has. A rule for one that isn't here (built, not released yet) isn't here either. */
export const HERE = new Set(NAV_ITEMS.map((n) => n.key));
export const WORKFLOWS = [shortage, shortfall, orderSend, supplierBill, bankMatch, unmatched, overdue, ...SALES, ...PEOPLE, ...DOCS, ...TRUST, ...INDUSTRY, ...ENTERPRISE, ...CODE_RULES, ...ERP, ...OWN].filter((w) => HERE.has(w.module));
const BY_KEY = new Map(WORKFLOWS.map((w) => [w.key, w]));
if (BY_KEY.size !== WORKFLOWS.length) throw new Error("Two workflows share a key.");
export const getWorkflow = (key) => BY_KEY.get(String(key || "")) || null;

/** The same gates that decide whether the company has the module at all: package, paid add-on, business type. */
export function availableFor(wf, org) {
  if (!inLevel(org, wf.module)) return false; // ERX covers the daily business, Plus every module
  if (wf.entitlement && !planAllows(org, wf.entitlement)) return false;
  if (wf.feature && !resolveFeature(wf.feature, org?.features, process.env, org?.plan || null, org || {})) return false;
  if (wf.vertical && ![].concat(wf.vertical).includes(org?.vertical || "general")) return false;
  return true;
}
