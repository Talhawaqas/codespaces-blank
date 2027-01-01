// src/lib/demoCompany.js -- the demo company (launch gap 7.1): one fictional retail business for showing Business OS to
// prospects. Built with the same Switch to Inaya engine customers use, so the demo also shows a real migration result.
//
// Safety:
//  - Every name, email and phone is fictional. Emails use the reserved .test domain and phones the 555 range, so no
//    message can reach a real person; the company has no payment connection, so nothing can be charged.
//  - Its owner is on a reserved test domain, so the existing cleanup rules (adminCleanup.deletableCompany) are the only way
//    it is ever deleted, and they refuse anything else. Reset deletes it and builds it again from the same data.
//  - Every presenter (the founder, an Account Manager) gets their OWN copy, so demos can run at the same time without
//    seeing each other's sales, and a reset only touches that presenter's copy. A reset empties the copy in place and loads
//    the starting data again, so the presenter stays signed in and on the same company.

import { createHash } from "node:crypto";
import { getOrgCollections, ensureOrgIndexes, normalizeEmail, isValidEmail, toObjectId } from "./orgs.js";
import { connectToDatabase } from "./mongodb.js";
import { planSwitch, runSwitch } from "./switchover.js";
import { deletableCompany } from "./adminCleanup.js";
import { updateSettings as updateCommerceSettings } from "./commerce/store.js";
import { seedStory } from "./erx/demo.js";
import { seedPractice } from "./demoPractice.js";
import { fillDemoBilling } from "./demoBilling.js";

export const DEMO_OWNER = "demo-owner@inaya-demo.test";
export const DEMO_NAME = "Crescent Home & Grocery (demo)";
const MAX_PRESENTERS = 20;
const DEMO_DOMAIN = "inaya-demo.test";
/** Pure. The fictional owner address of a presenter's copy (reserved test domain, never mailed). */
export const copyOwner = (presenter) => `demo-${createHash("sha256").update(normalizeEmail(presenter)).digest("hex").slice(0, 12)}@${DEMO_DOMAIN}`;
/** Pure. The copy's company name, e.g. "Crescent Home & Grocery (demo · jane)". */
export const copyName = (presenter) => `Crescent Home & Grocery (demo · ${normalizeEmail(presenter).split("@")[0].slice(0, 24)})`;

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

export const DEMO_COUNTS = { suppliers: SUPPLIERS.length, customers: CUSTOMERS.length, products: PRODUCTS.length + 4 /* milk, coffee and eggs of the ERX examples (erx/demo.js, erx/demo-packs.js) and the breakfast box (demoPractice.js) */, employees: EMPLOYEES.length };

const DEMO_FILTER = { isDemo: true, ownerEmail: { $regex: "@inaya-demo\\.test$" } };
const oidOf = (id) => (/^[a-f0-9]{24}$/i.test(String(id || "")) ? toObjectId(String(id)) : null);
async function log(action, orgId, actor, extra = {}) {
  const { db } = await connectToDatabase();
  await db.collection("billing_requests").insertOne({ kind: "admin_demo", action, at: new Date().toISOString(), by: actor, orgId: String(orgId || ""), ...extra });
}

/** Every demo copy, newest first. Read-only. */
export async function listDemos() {
  const { orgs, orgMembers, products } = await getOrgCollections();
  const { FEATURES } = await import("./featureFlags.js");
  const list = await orgs.find(DEMO_FILTER).sort({ createdAt: -1 }).toArray();
  return Promise.all(list.map(async (o) => {
    const members = (await orgMembers.find({ orgId: o._id, email: { $ne: o.ownerEmail } }).project({ email: 1 }).toArray()).map((m) => m.email);
    return { orgId: String(o._id), name: o.name, presenter: o.demoPresenter || null, presenters: members, shared: !o.demoPresenter, createdAt: o.createdAt, resetAt: o.demoResetAt || null, allOn: FEATURES.every((f) => o.features?.[f] === true) && o.plan === "enterprise", productCount: await products.countDocuments({ orgId: o._id }).catch(() => 0) };
  }));
}

/** Status for the admin page. Read-only. */
export async function demoStatus() {
  const copies = await listDemos();
  return { exists: copies.length > 0, copies, presenters: [...new Set(copies.flatMap((c) => c.presenters))] };
}

function cleanPresenters(list) {
  const out = [...new Set((Array.isArray(list) ? list : String(list || "").split(/[\s,;]+/)).map(normalizeEmail).filter(Boolean))];
  const bad = out.filter((e) => !isValidEmail(e)); if (bad.length) return { error: `Not an email: ${bad.slice(0, 3).join(", ")}` };
  if (out.length > MAX_PRESENTERS) return { error: `At most ${MAX_PRESENTERS} presenters.` };
  return { emails: out.filter((e) => !e.endsWith(`@${DEMO_DOMAIN}`)) };
}

/** Deletes every record of a demo copy. keepShell=true keeps the company and its members (reset in place). */
async function wipe(org, { keepShell = false } = {}) {
  if (!org?.isDemo || !deletableCompany(org).ok || !String(org.ownerEmail || "").endsWith(`@${DEMO_DOMAIN}`)) return { error: "Refused: that is not a demo company.", status: 403 };
  const { db } = await connectToDatabase(); const oid = org._id; const filter = { $or: [{ orgId: oid }, { orgId: String(oid) }] };
  const skip = keepShell ? new Set(["orgs", "org_members"]) : new Set(["orgs"]);
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !/^system\./.test(n) && !skip.has(n));
  let records = 0;
  for (let i = 0; i < names.length; i += 16) records += (await Promise.all(names.slice(i, i + 16).map((n) => db.collection(n).deleteMany(filter).then((r) => r.deletedCount || 0).catch(() => 0)))).reduce((a, b) => a + b, 0);
  if (!keepShell) await db.collection("orgs").deleteOne({ _id: oid, isDemo: true, ownerEmail: org.ownerEmail });
  return { records };
}

/** Loads the starting data into a demo copy through Switch to Inaya. */
async function seed(orgId, ownerEmail, presenter = null) {
  const { orgMembers } = await getOrgCollections();
  const membership = await orgMembers.findOne({ orgId: toObjectId(String(orgId)), email: ownerEmail });
  const plan = await planSwitch({ orgId: String(orgId), membership, actorEmail: ownerEmail, converted: demoRecords(), source: "Demo data" });
  if (plan.error) return { error: `Demo data could not be planned: ${plan.error}`, status: 500 };
  const run = await runSwitch({ orgId: String(orgId), membership, actorEmail: ownerEmail, planId: plan.plan.id });
  // A US shop: the till sells in US dollars on New York time.
  await updateCommerceSettings({ orgId: String(orgId), membership, actorEmail: ownerEmail, input: { currency: "USD", timezone: "America/New_York" } });
  if (run.error) return { error: `Demo data could not be loaded: ${run.error}`, status: 500 };
  // The ERX story: a second branch about to run out of milk, and what the main warehouse can spare.
  const story = await seedStory({ orgId: String(orgId), ownerEmail, presenter });
  // the shop itself is complete without the story, so a problem there never costs a presenter their demo company
  const missing = story.error ? ["the ERX examples"] : [...(story.missing || [])];
  // Sales history, invoices, a delivery, a recipe, a project, a van, pay and a budget: enough to try the whole ERP.
  missing.push(...(await seedPractice({ orgId: String(orgId), ownerEmail, presenter })).missing);
  await fillDemoBilling(orgId).catch((e) => { console.error("demo billing:", e?.message || "error"); missing.push("the billing details"); });
  return { status: run.plan?.status || null, missing, results: (run.plan?.results || []).map((r) => ({ type: r.type, created: r.created, status: r.status })) };
}

async function createCopy(presenter, actor) {
  const { orgs, orgMembers } = await getOrgCollections(); const now = new Date().toISOString(); const owner = copyOwner(presenter);
  const orgId = (await orgs.insertOne({ commercePricingVersion: 2, name: copyName(presenter), ownerEmail: owner, demoPresenter: presenter, vertical: "general", plan: null, planUpdatedAt: null, requiresPlanSelection: false, isDemo: true, features: { FEATURE_COMMERCE: true }, demoResetAt: null, createdAt: now })).insertedId;
  await orgMembers.insertMany([
    { orgId, email: owner, role: "owner", departmentIds: [], status: "active", invitedAt: now, joinedAt: now },
    { orgId, email: presenter, role: "admin", departmentIds: [], status: "active", invitedAt: now, joinedAt: now, demoPresenter: true },
  ]);
  const s = await seed(orgId, owner, presenter); if (s.error) return s;
  await log("demo_created", orgId, actor, { presenter });
  return { orgId: String(orgId), presenter, ...s };
}

/**
 * Gives each presenter their own demo copy (skips those who already have one).
 * buildDemo({ presenters }) is kept as the entry point; reset=true resets every copy instead.
 */
export async function buildDemo({ presenters = null, reset = false, actor = "admin" } = {}) {
  await ensureOrgIndexes();
  if (reset && presenters === null) return resetAll({ actor });
  const p = cleanPresenters(presenters ?? []); if (p.error) return { error: p.error, status: 400 };
  if (!p.emails.length) return { error: "Add at least one presenter email.", status: 400 };
  const { orgs } = await getOrgCollections();
  const built = []; const existing = [];
  for (const email of p.emails) {
    const have = await orgs.findOne({ ...DEMO_FILTER, demoPresenter: email });
    if (have) { if (reset) { const r = await resetDemo({ orgId: String(have._id), actor }); if (r.error) return r; } existing.push(email); continue; }
    const r = await createCopy(email, actor); if (r.error) return r; built.push(r);
  }
  return { ok: true, built, existing, reset: !!reset };
}

/** Every switch, the whole package and Inaya Code AI (30 days) on one demo copy. No license or payment is recorded; a real company is refused. */
export async function enableAllOnDemo({ orgId, actor = "admin" } = {}) {
  const oid = oidOf(orgId); if (!oid) return { error: "orgId is required.", status: 400 };
  const { FEATURES } = await import("./featureFlags.js");
  const { orgs } = await getOrgCollections(); const at = new Date().toISOString(); const until = new Date(Date.now() + 30 * 86400_000).toISOString();
  const set = Object.fromEntries(FEATURES.map((f) => [`features.${f}`, true]));
  const r = await orgs.updateOne({ _id: oid, ...DEMO_FILTER, demoPresenter: { $type: "string" } }, { $set: { ...set, plan: "enterprise", "freeAddOns.codeAi": { until, by: `admin:${actor}`, at, reason: "Demo company" } } });
  if (!r.matchedCount) return { error: "Demo company not found.", status: 404 };
  await fillDemoBilling(oid); // billing details for invoices, only where still empty
  await log("demo_all_on", oid, actor, { switches: FEATURES.length });
  return { ok: true, orgId: String(oid), switches: FEATURES.length };
}

/** Empties one copy and loads the starting data again; the company id, name and presenter stay. */
export async function resetDemo({ orgId, actor = "admin" } = {}) {
  const oid = oidOf(orgId); if (!oid) return { error: "orgId is required.", status: 400 };
  const { orgs } = await getOrgCollections(); const org = await orgs.findOne({ _id: oid, ...DEMO_FILTER });
  if (!org) return { error: "Demo company not found.", status: 404 };
  const w = await wipe(org, { keepShell: true }); if (w.error) return w;
  const s = await seed(oid, org.ownerEmail, org.demoPresenter || null); if (s.error) return s;
  await orgs.updateOne({ _id: oid }, { $set: { demoResetAt: new Date().toISOString() } });
  await log("demo_reset", oid, actor, { removedRecords: w.records });
  return { ok: true, orgId: String(oid), reset: true, removedRecords: w.records, ...s };
}

export async function resetAll({ actor = "admin" } = {}) {
  const copies = await listDemos(); let removedRecords = 0; const missing = new Set();
  for (const c of copies) { const r = await resetDemo({ orgId: c.orgId, actor }); if (r.error) return r; removedRecords += r.removedRecords; (r.missing || []).forEach((m) => missing.add(m)); }
  return { ok: true, reset: true, copies: copies.length, removedRecords, missing: [...missing] };
}

/** A presenter resets their own copy from inside the workspace. Only a presenter of that demo copy may. */
export async function presenterReset({ orgId, email }) {
  const oid = oidOf(orgId); if (!oid) return { error: "orgId is required.", status: 400 };
  const { orgs, orgMembers } = await getOrgCollections(); const org = await orgs.findOne({ _id: oid, ...DEMO_FILTER });
  if (!org) return { error: "This is not a demo company.", status: 403 };
  const m = await orgMembers.findOne({ orgId: oid, email: normalizeEmail(email), status: "active" });
  if (!m || m.email === org.ownerEmail || !(m.demoPresenter || org.demoPresenter === m.email)) return { error: "Only a presenter of this demo company can reset it.", status: 403 };
  return resetDemo({ orgId: String(oid), actor: m.email });
}

/** Removes one copy (orgId) or every copy. */
export async function removeDemo({ orgId = null, actor = "admin" } = {}) {
  const { orgs } = await getOrgCollections();
  const list = orgId ? [await orgs.findOne({ _id: oidOf(orgId), ...DEMO_FILTER })].filter(Boolean) : await orgs.find(DEMO_FILTER).toArray();
  if (!list.length) return { ok: true, removed: false };
  let records = 0;
  for (const org of list) { const d = await wipe(org); if (d.error) return d; records += d.records; await log("demo_removed", org._id, actor, { removedRecords: d.records }); }
  return { ok: true, removed: true, copies: list.length, records };
}

export { toObjectId };
