// src/lib/setupChecklist.js
//
// Launch Readiness SOW 1.3: one "Set up your company" checklist for a new company. Each step is worked out from the
// company's real data (time zone saved, billing details saved, a department, products, customers, opening balances,
// a second person, a plan), so progress is always saved and can never drift from the truth. The only things stored are
// steps the owner marked "not needed" and whether the checklist was hidden: two fields on the company document
// (no new collection).

import { OWN_DEPARTMENTS } from "./systemDepartments.js";
import { getOrgCollections, toObjectId } from "./orgs.js";
import { canManageOrg } from "./orgGates.js";
import { getDocumentSettings } from "./documentAutomation/settings.js";

export const SETUP_STEPS = [
  { key: "timeZone", label: "Set your time zone", why: "Reports, shifts and due dates use it.", view: "settings", skippable: false },
  { key: "billing", label: "Add billing details, currency and tax", why: "Your name, tax number, currency and default tax rate on invoices and receipts.", view: "documentAutomation", skippable: false },
  { key: "departments", label: "Create a department", why: "Products, customers and staff belong to a department.", view: "departments", skippable: false },
  { key: "products", label: "Add or import your products", why: "Needed to sell, buy and count stock.", view: "dataImport", skippable: true },
  { key: "customers", label: "Add or import your customers", why: "Needed for invoices and customer history.", view: "dataImport", skippable: true },
  { key: "openingBalances", label: "Import opening balances", why: "Starts your books from the right numbers. Not needed for a brand-new business.", view: "dataImport", skippable: true },
  { key: "team", label: "Invite your team", why: "Give staff their own sign-in instead of sharing yours.", view: "settings", skippable: true },
  { key: "plan", label: "Choose a plan", why: "Unlocks the features your business needs.", view: "billing", skippable: false },
];

const fail = (error, status = 400) => ({ error, status });

export async function getSetupChecklist({ orgId, membership }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can see the setup checklist.", 403);
  const oid = toObjectId(orgId); if (!oid) return fail("Unknown company.", 404);
  const c = await getOrgCollections();
  const org = await c.orgs.findOne({ _id: oid }, { projection: { timeZone: 1, plan: 1, setupChecklist: 1 } });
  if (!org) return fail("Unknown company.", 404);
  const [doc, depts, products, customers, opening, members] = await Promise.all([
    getDocumentSettings(orgId),
    c.departments.countDocuments({ orgId: oid, ...OWN_DEPARTMENTS }, { limit: 1 }),
    c.products.countDocuments({ orgId: oid, deletedAt: null }, { limit: 1 }),
    c.crmContacts.countDocuments({ orgId: oid, type: "CUSTOMER", deletedAt: null }, { limit: 1 }),
    c.journalEntries.countDocuments({ orgId: oid, "source.type": "import", "source.event": "opening_balances" }, { limit: 1 }),
    c.orgMembers.countDocuments({ orgId: oid, status: { $in: ["active", "invited"] } }, { limit: 2 }),
  ]);
  const done = {
    timeZone: typeof org.timeZone === "string" && org.timeZone.length > 0,
    billing: (doc.version || 0) > 0 && !!doc.billingProfile?.legalName,
    departments: depts > 0, products: products > 0, customers: customers > 0, openingBalances: opening > 0,
    team: members > 1, plan: !!org.plan,
  };
  const skipped = new Set(org.setupChecklist?.skipped || []);
  const steps = SETUP_STEPS.map((s) => ({ ...s, done: done[s.key], skipped: !done[s.key] && s.skippable && skipped.has(s.key) }));
  const finished = steps.filter((s) => s.done || s.skipped).length;
  return { steps, finished, total: steps.length, complete: finished === steps.length, hidden: !!org.setupChecklist?.hidden, timeZone: org.timeZone || null };
}

/** action: "skip" | "unskip" (a skippable step), "hide" | "show" (the whole checklist). */
export async function updateSetupChecklist({ orgId, membership, action, key }) {
  if (!canManageOrg(membership)) return fail("Only the owner or an admin can change the setup checklist.", 403);
  const oid = toObjectId(orgId); if (!oid) return fail("Unknown company.", 404);
  const { orgs } = await getOrgCollections();
  let update;
  if (action === "skip" || action === "unskip") {
    const step = SETUP_STEPS.find((s) => s.key === key);
    if (!step) return fail("Unknown step.");
    if (!step.skippable) return fail("This step is needed for every company.");
    update = action === "skip" ? { $addToSet: { "setupChecklist.skipped": key } } : { $pull: { "setupChecklist.skipped": key } };
  } else if (action === "hide" || action === "show") {
    update = { $set: { "setupChecklist.hidden": action === "hide" } };
  } else return fail('action must be "skip", "unskip", "hide" or "show".');
  const r = await orgs.updateOne({ _id: oid }, update);
  if (!r.matchedCount) return fail("Unknown company.", 404);
  return getSetupChecklist({ orgId, membership });
}
