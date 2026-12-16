// src/lib/demoCompany.js -- the demo company (launch gap 7.1): one fictional retail business for showing Business OS to
// prospects. Built with the same Switch to Inaya engine customers use, so the demo also shows a real migration result.
//
// Safety:
//  - Every name, email and phone is fictional. Emails use the reserved .test domain and phones the 555 range, so no
//    message can reach a real person; the company has no payment connection, so nothing can be charged.
//  - Its owner is on a reserved test domain, so the existing cleanup rules (adminCleanup.deletableCompany) are the only way
//    it is ever deleted, and they refuse anything else. Reset deletes it and builds it again from the same data.
//  - Presenters (the founder, Account Managers) are added as admins by email; they sign in as usual.

import { getOrgCollections, ensureOrgIndexes, normalizeEmail, isValidEmail, toObjectId } from "./orgs.js";
import { connectToDatabase } from "./mongodb.js";
import { planSwitch, runSwitch } from "./switchover.js";
import { deletableCompany } from "./adminCleanup.js";
import { updateSettings as updateCommerceSettings } from "./commerce/store.js";

export const DEMO_OWNER = "demo-owner@inaya-demo.test";
export const DEMO_NAME = "Crescent Home & Grocery (demo)";
const MAX_PRESENTERS = 20;

const SUPPLIERS = [
  ["Northfield Dairy Co.", "orders@northfield-dairy.test", "+1 555 0101"], ["Green Valley Produce", "sales@greenvalley.test", "+1 555 0102"],
  ["Harbor Bakery Supply", "hello@harborbakery.test", "+1 555 0103"], ["CleanHome Distributors", "trade@cleanhome.test", "+1 555 0104"],
  ["Summit Beverages", "accounts@summitbev.test", "+1 555 0105"],
];
const CUSTOMERS = [
  ["Amira Haddad", "amira.haddad@customer.test", "+1 555 0201", "", "Net 0"], ["Daniel Ortiz", "daniel.ortiz@customer.test", "+1 555 0202", "", "Net 0"],
  ["Mei Lin", "mei.lin@customer.test", "+1 555 0203", "", "Net 0"], ["Olu Bakare", "olu.bakare@customer.test", "+1 555 0204", "", "Net 0"],
  ["Sara Novak", "sara.novak@customer.test", "+1 555 0205", "", "Net 0"], ["Bayview Cafe", "buying@bayviewcafe.test", "+1 555 0206", "Bayview Cafe", "Net 30"],
  ["Lakeside Office Park", "facilities@lakeside.test", "+1 555 0207", "Lakeside Office Park", "Net 30"], ["Ravi Menon", "ravi.menon@customer.test", "+1 555 0208", "", "Net 0"],
];
// sku, name, price, reorder level, barcode (fictional 200-prefix in-store codes), opening quantity
const PRODUCTS = [
  ["MLK-1L", "Whole milk 1 L", "2.49", "24", "2000000000011", "60"], ["YGT-500", "Greek yogurt 500 g", "3.99", "12", "2000000000028", "36"],
  ["BRD-SD", "Sourdough loaf", "4.50", "10", "2000000000035", "25"], ["EGG-12", "Free-range eggs, dozen", "5.29", "12", "2000000000042", "40"],
  ["APL-1K", "Apples 1 kg", "3.20", "15", "2000000000059", "50"], ["BAN-1K", "Bananas 1 kg", "1.99", "15", "2000000000066", "45"],
  ["RIC-5K", "Basmati rice 5 kg", "11.90", "6", "2000000000073", "20"], ["OIL-1L", "Olive oil 1 L", "8.75", "8", "2000000000080", "18"],
  ["COF-250", "Ground coffee 250 g", "6.40", "8", "2000000000097", "22"], ["TEA-100", "Black tea, 100 bags", "4.10", "8", "2000000000103", "30"],
  ["WTR-6P", "Still water, 6 x 1.5 L", "3.60", "10", "2000000000110", "40"], ["JCE-1L", "Orange juice 1 L", "3.30", "10", "2000000000127", "28"],
  ["DET-2L", "Laundry detergent 2 L", "9.99", "6", "2000000000134", "15"], ["DSH-750", "Dish soap 750 ml", "2.80", "8", "2000000000141", "24"],
  ["TOW-6R", "Paper towels, 6 rolls", "7.20", "6", "2000000000158", "20"], ["TIS-8R", "Toilet tissue, 8 rolls", "6.90", "6", "2000000000165", "20"],
];
const EMPLOYEES = [
  ["Leila Farouk", "Store manager", "leila.farouk@crescent-demo.test", "+1 555 0301", "2024-03-01"],
  ["Tom Becker", "Cashier", "tom.becker@crescent-demo.test", "+1 555 0302", "2025-01-15"],
  ["Nadia Rahman", "Cashier", "nadia.rahman@crescent-demo.test", "+1 555 0303", "2025-06-02"],
  ["Carlos Diaz", "Stock clerk", "carlos.diaz@crescent-demo.test", "+1 555 0304", "2024-09-10"],
];

/** Pure. The demo's records in the shape Switch to Inaya reads. */
export function demoRecords() {
  return [
    { name: "suppliers.csv", system: "Demo data", what: "Suppliers", records: { supplier: SUPPLIERS.map(([name, contactEmail, phone]) => ({ name, contactEmail, phone, notes: "" })) } },
    { name: "customers.csv", system: "Demo data", what: "Customers", records: { customer: CUSTOMERS.map(([name, email, phone, company, paymentTerms]) => ({ name, email, phone, company, taxId: "", paymentTerms, notes: "" })) } },
    { name: "products.csv", system: "Demo data", what: "Products and stock", records: {
      product: PRODUCTS.map(([sku, name, unitPrice, reorderThreshold, barcode]) => ({ sku, name, description: "", unitPrice, reorderThreshold, barcode })),
      stock: PRODUCTS.map(([sku, , , , , quantity]) => ({ sku, quantity, warehouse: "", lotNumber: "", expiryDate: "" })),
    } },
    { name: "staff.csv", system: "Demo data", what: "Employees", records: { employee: EMPLOYEES.map(([fullName, jobTitle, contactEmail, contactPhone, joiningDate]) => ({ fullName, jobTitle, contactEmail, contactPhone, joiningDate })) } },
  ];
}

export const DEMO_COUNTS = { suppliers: SUPPLIERS.length, customers: CUSTOMERS.length, products: PRODUCTS.length, employees: EMPLOYEES.length };

async function findDemo() { const { orgs } = await getOrgCollections(); return orgs.findOne({ ownerEmail: DEMO_OWNER, isDemo: true }); }

/** Status for the admin page. Read-only. */
export async function demoStatus() {
  const org = await findDemo(); if (!org) return { exists: false };
  const { orgMembers, products, crmContacts } = await getOrgCollections();
  const presenters = (await orgMembers.find({ orgId: org._id, email: { $ne: DEMO_OWNER } }).project({ email: 1, role: 1 }).toArray()).map((m) => m.email);
  const [productCount, contactCount] = await Promise.all([products.countDocuments({ orgId: org._id }).catch(() => 0), crmContacts.countDocuments({ orgId: org._id }).catch(() => 0)]);
  return { exists: true, orgId: String(org._id), name: org.name, createdAt: org.createdAt, resetAt: org.demoResetAt || null, presenters, productCount, contactCount };
}

function cleanPresenters(list) {
  const out = [...new Set((Array.isArray(list) ? list : String(list || "").split(/[\s,;]+/)).map(normalizeEmail).filter(Boolean))];
  const bad = out.filter((e) => !isValidEmail(e)); if (bad.length) return { error: `Not an email: ${bad.slice(0, 3).join(", ")}` };
  if (out.length > MAX_PRESENTERS) return { error: `At most ${MAX_PRESENTERS} presenters.` };
  return { emails: out.filter((e) => e !== DEMO_OWNER) };
}

async function deleteDemo(org) {
  if (!org?.isDemo || !deletableCompany(org).ok) return { error: "Refused: that is not the demo company.", status: 403 };
  const { db } = await connectToDatabase(); const oid = org._id; const filter = { $or: [{ orgId: oid }, { orgId: String(oid) }] };
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !/^system\./.test(n) && n !== "orgs");
  let records = 0;
  for (let i = 0; i < names.length; i += 16) records += (await Promise.all(names.slice(i, i + 16).map((n) => db.collection(n).deleteMany(filter).then((r) => r.deletedCount || 0).catch(() => 0)))).reduce((a, b) => a + b, 0);
  await db.collection("orgs").deleteOne({ _id: oid, isDemo: true, ownerEmail: DEMO_OWNER });
  return { records };
}

/**
 * Creates the demo company, or with reset=true deletes it and builds it again (presenters are kept unless new ones are given).
 * Returns what was built.
 */
export async function buildDemo({ presenters = null, reset = false, actor = "admin" } = {}) {
  await ensureOrgIndexes();
  const existing = await findDemo();
  let keep = existing ? (await (await getOrgCollections()).orgMembers.find({ orgId: existing._id, email: { $ne: DEMO_OWNER } }).project({ email: 1 }).toArray()).map((m) => m.email) : [];
  if (presenters !== null) { const p = cleanPresenters(presenters); if (p.error) return { error: p.error, status: 400 }; keep = p.emails; }
  if (existing && !reset) return { error: "The demo company already exists. Use Reset to rebuild it.", status: 409 };
  let removed = 0;
  if (existing) { const d = await deleteDemo(existing); if (d.error) return d; removed = d.records; }

  const { orgs, orgMembers } = await getOrgCollections(); const now = new Date().toISOString();
  const orgId = (await orgs.insertOne({ commercePricingVersion: 2, name: DEMO_NAME, ownerEmail: DEMO_OWNER, vertical: "general", plan: null, planUpdatedAt: null, requiresPlanSelection: false, isDemo: true, features: { FEATURE_COMMERCE: true }, demoResetAt: existing ? now : null, createdAt: now })).insertedId;
  const ownerMembership = { orgId, email: DEMO_OWNER, role: "owner", departmentIds: [], status: "active", invitedAt: now, joinedAt: now };
  await orgMembers.insertOne(ownerMembership);
  if (keep.length) await orgMembers.insertMany(keep.map((email) => ({ orgId, email, role: "admin", departmentIds: [], status: "active", invitedAt: now, joinedAt: now, demoPresenter: true })));

  const plan = await planSwitch({ orgId: String(orgId), membership: ownerMembership, actorEmail: DEMO_OWNER, converted: demoRecords(), source: "Demo data" });
  if (plan.error) return { error: `Demo data could not be planned: ${plan.error}`, status: 500 };
  const run = await runSwitch({ orgId: String(orgId), membership: ownerMembership, actorEmail: DEMO_OWNER, planId: plan.plan.id });
  // A US shop: the till sells in US dollars on New York time.
  await updateCommerceSettings({ orgId: String(orgId), membership: ownerMembership, actorEmail: DEMO_OWNER, input: { currency: "USD", timezone: "America/New_York" } });
  if (run.error) return { error: `Demo data could not be loaded: ${run.error}`, status: 500 };
  const { db } = await connectToDatabase();
  await db.collection("billing_requests").insertOne({ kind: "admin_demo", action: existing ? "demo_reset" : "demo_created", at: now, by: actor, orgId: String(orgId), presenters: keep.length, removedRecords: removed });
  return { ok: true, orgId: String(orgId), reset: !!existing, removedRecords: removed, presenters: keep, status: run.plan?.status || null, results: (run.plan?.results || []).map((r) => ({ type: r.type, created: r.created, status: r.status })) };
}

/** Removes the demo company completely (the founder confirms on the page). */
export async function removeDemo({ actor = "admin" } = {}) {
  const org = await findDemo(); if (!org) return { ok: true, removed: false };
  const d = await deleteDemo(org); if (d.error) return d;
  const { db } = await connectToDatabase();
  await db.collection("billing_requests").insertOne({ kind: "admin_demo", action: "demo_removed", at: new Date().toISOString(), by: actor, orgId: String(org._id), removedRecords: d.records });
  return { ok: true, removed: true, records: d.records };
}

export { toObjectId };
