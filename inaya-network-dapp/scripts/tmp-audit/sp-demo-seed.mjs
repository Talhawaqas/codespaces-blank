// Seeds demo data for Sales Partner Portal screenshots on the TEST database only (never production).
// node --env-file=.env.local --import ./test/_next-loader.mjs scripts/tmp-audit/sp-demo-seed.mjs  -> prints session tokens
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
if (!process.env.TEST_MONGODB_URI) throw new Error("TEST_MONGODB_URI missing");
process.env.INAYA_USE_TEST_DB = "1"; // src/lib/mongodb.js switches to the TEST database and refuses the live cluster
const HOME = new ObjectId("6a77f7e863e4b60eafb658b3"); process.env.SALES_HOME_ORG_ID = String(HOME);
const S = await import("../../src/lib/salesPortal/core.js"); const C = await import("../../src/lib/salesPortal/commission.js");
const { getOrgCollections, hashToken } = await import("../../src/lib/orgs.js");
const { db, orgs, orgMembers, sessions } = await getOrgCollections();
if (process.env.MONGODB_URI !== process.env.TEST_MONGODB_URI) throw new Error("refusing: not on the TEST database");
await db.collection("calendar_records").deleteMany({ orgId: HOME, kind: /^sp_/ });
const owner = "founder@demo.inaya.test", rep = "sarah.lee@demo-sales.test", rep2 = "omar.k@demo-sales.test";
await orgMembers.deleteMany({ orgId: HOME, email: { $in: [owner] } });
await orgMembers.insertOne({ orgId: HOME, email: owner, role: "owner", status: "active" });
const sess = async (email) => { const t = randomUUID(); await sessions.insertOne({ tokenHash: hashToken(t), email, expiresAt: new Date(Date.now() + 864e5).toISOString() }); return t; };
const mgr = { email: owner, roles: ["manager", "finance"], isOwner: true };
for (const [title, cat, ack, desc] of [["Commission plan (Schedule A)", "Policy", "commission_ack", "Rates, timing and refund rules from your agreement."], ["Sales conduct rules (Schedule B)", "Policy", "conduct_ack", "How to represent Inaya and contact prospects lawfully."], ["Lead registration and protection policy", "Policy", "lead_policy_ack", "Register before the first demo; 90-day protection."], ["Inaya Business OS overview", "Product", null, "Back office, front office, e-commerce sync, Power BI and the AI Gateway."], ["Packages and pricing (USD and PKR)", "Pricing", null, "Starter $7.99, Professional $39, Business $99, Enterprise $799 a month."], ["Discovery questions for retailers", "Scripts", null, "Ten questions for multi-branch shops."]])
  await S.saveMaterial(mgr, { title, category: cat, required: !!ack, ackKey: ack, description: desc, url: "https://www.inayanetwork.com/business" });
await S.publishAnnouncement(mgr, { title: "Welcome to the Inaya Sales Partner Portal", body: "We launch on 1 January 2027. Register your prospects early so they're protected, and book a product walkthrough with Talha in your first week.", category: "Launch" });
await S.invitePartner(mgr, { name: "Sarah Lee", email: rep }); await S.invitePartner(mgr, { name: "Omar Khan", email: rep2 });
const col = await S.col(); let p = await col.findOne({ kind: "sp_partner", email: rep, orgId: HOME });
await S.updateProfile(p, { name: "Sarah Lee", title: "Account Manager, B2B Sales", country: "United States", timeZone: "America/Chicago", phone: "+1 555 0100" });
for (const m of await S.listMaterials()) if (m.required) await S.acknowledge(await col.findOne({ _id: p._id }), m.id);
for (const k of ["product_training", "pricing_training", "demo_training"]) await S.setChecklistItem(null, await col.findOne({ _id: p._id }), k, true);
for (const k of ["agreement_issued", "channels"]) await S.setChecklistItem(mgr, String(p._id), k, true);
await S.recordAgreement(mgr, String(p._id), { reference: "E-SIGN-2026-001" }); await S.setPartnerStatus(mgr, String(p._id), { action: "activate" });
p = await col.findOne({ _id: p._id });
const leads = [["Northwind Retail", "northwind-retail.test", "United States", "Retail", "enterprise"], ["Blue Harbor Clinics", "blueharbor.test", "United States", "Healthcare", "business"], ["Cedar & Co Wholesale", "cedarco.test", "Canada", "Wholesale", "business"], ["Lakeside Restaurants", "lakeside-dining.test", "United Kingdom", "Hospitality", "unsure"]];
const ids = [];
for (const [company, website, country, industry, interest] of leads) { const r = await S.registerLead(p, { company, website, country, industry, interest, contactName: "Operations Director", contactEmail: `ops@${website}`, need: "Stock across branches and one system for accounts.", nextAction: "Book discovery call" }); ids.push(r.lead.id); }
for (const id of ids.slice(0, 3)) await S.reviewLead(mgr, id, { decision: "approve" });
const o1 = await S.createOpp(p, { leadId: ids[0], package: "enterprise", billing: "annual", currency: "USD", expectedClose: "2027-01-20", nextAction: "Send proposal" });
await S.updateOpp(rep, { partnerId: p._id }, o1.id, { stage: "demo_done" }); await S.updateOpp(rep, { partnerId: p._id }, o1.id, { stage: "proposal_sent" });
const o2 = await S.createOpp(p, { leadId: ids[1], package: "business", billing: "monthly", currency: "USD", expectedClose: "2027-01-10" });
await S.updateOpp(rep, { partnerId: p._id }, o2.id, { stage: "won" });
const cust = new ObjectId(); await orgs.insertOne({ _id: cust, name: "Blue Harbor Clinics", demo: true });
await db.collection("org_subscriptions").insertOne({ orgId: cust, licenseId: "L-DEMO-1", planId: "business", billingCycle: "monthly", currency: "USD", demo: true });
await S.linkCustomer(mgr, o2.id, { customerOrgId: String(cust) });
await db.collection("billing_requests").insertOne({ kind: "license_payment", orgId: cust, amount: 99, currency: "USD", periods: 1, paymentStatus: "confirmed", confirmedAt: new Date().toISOString(), demo: true });
await C.syncCommissions();
await S.createOpp(p, { leadId: ids[2], package: "business", billing: "annual", currency: "USD", expectedClose: "2027-02-01" });
const now = Date.now();
for (const [title, type, h] of [["Follow up on Northwind proposal", "follow_up", -20], ["Demo for Cedar & Co", "demo", 3], ["Call Lakeside operations", "call", 30], ["Prepare Northwind contract questions", "proposal", 70]]) await S.createTask(p, { title, type, dueAt: new Date(now + h * 3600e3).toISOString(), oppId: o1.id });
await S.logActivity(p, { type: "demo", summary: "Ran a 45-minute demo for Northwind's COO: branch stock and Shopify sync landed well.", oppId: o1.id });
await S.logActivity(p, { type: "call", summary: "Discovery call with Cedar & Co: two warehouses, invoices in spreadsheets today." });
await S.createSupport(p, { category: "Pricing or exception", subject: "Northwind asks about a 3-year term", description: "Can we offer a multi-year Enterprise agreement at the published annual price?", priority: "normal" });
const out = { rep: await sess(rep), owner: await sess(owner), newRep: await sess(rep2) };
console.log(JSON.stringify(out)); process.exit(0);
