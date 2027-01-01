// src/lib/demoBilling.js -- made-up billing details for a demo company, so its invoices print in full and pass the e-invoice check.
// Only empty fields are filled, so details a presenter typed are kept. Every address and number here is fictional.

import { getOrgCollections, toObjectId } from "./orgs.js";
import { getDocumentSettings } from "./documentAutomation/settings.js";

const SELLER = {
  legalName: "Crescent Home & Grocery LLC (demo)", address: { line1: "120 Example Street", city: "Springfield", region: "NY", postalCode: "00000", country: "US" },
  email: "billing@crescent-demo.test", phone: "+1 555 0100", taxId: "00-0000001", taxLabel: "EIN", defaultPaymentTerms: "Net 30",
  paymentDetails: "Bank transfer to Crescent Home & Grocery (demo)\nAccount 000000000, Example Bank\nThis is a demo company. Please do not pay.",
};
// The demo's own customers (reserved .test addresses) each get an example address and tax number; customers a presenter added are not touched.
const buyer = (n) => ({ taxId: `00-${String(n + 2).padStart(7, "0")}`, billingAddress: { line1: `${100 + n} Sample Road`, city: "Springfield", region: "NY", postalCode: "00000", country: "US" } });
const empty = (v) => v === null || v === undefined || v === "";

export async function fillDemoBilling(orgId) {
  const { documentAutomationSettings, crmContacts } = await getOrgCollections(); const o = toObjectId(String(orgId)); const now = new Date().toISOString();
  const s = await getDocumentSettings(o); const { version, ...rest } = s; const add = Object.entries(SELLER).filter(([k]) => empty(s.billingProfile[k]));
  if (add.length && !version) await documentAutomationSettings.updateOne({ orgId: o }, { $setOnInsert: { orgId: o, ...rest, billingProfile: { ...s.billingProfile, ...Object.fromEntries(add) }, version: 1, createdAt: now, updatedAt: now } }, { upsert: true });
  else if (add.length) await documentAutomationSettings.updateOne({ orgId: o, version }, { $set: { ...Object.fromEntries(add.map(([k, v]) => [`billingProfile.${k}`, v])), updatedAt: now }, $inc: { version: 1 } });
  const rows = await crmContacts.find({ orgId: o, email: /\.test$/, deletedAt: null }).project({ taxId: 1, billingAddress: 1 }).sort({ _id: 1 }).limit(500).toArray(); const ops = [];
  rows.forEach((c, n) => {
    const d = buyer(n); const set = {}; const at = c.billingAddress; if (empty(c.taxId)) set.taxId = d.taxId;
    if (!(at?.city && at?.country)) set.billingAddress = { ...d.billingAddress, ...(typeof at === "string" ? { ...(at ? { line1: at } : {}) } : Object.fromEntries(Object.entries(at || {}).filter(([, v]) => !empty(v)))) };
    if (Object.keys(set).length) ops.push({ updateOne: { filter: { _id: c._id, orgId: o }, update: { $set: { ...set, updatedAt: now } } } });
  });
  if (ops.length) await crmContacts.bulkWrite(ops);
}
