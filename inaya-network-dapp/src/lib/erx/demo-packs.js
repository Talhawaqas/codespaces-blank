// src/lib/erx/demo-packs.js -- more fictional records for the demo company's Action Inbox, one pack per workflow family.
// Every pack removes exactly what it made before, then builds it again from the same numbers, so "Restart" always gives
// the same opening state. Runs only from seedStory (demo.js), which only runs in a demo copy.
import { getOrgCollections } from "../orgs.js";
import { getBookkeeperCollections } from "../bookkeeper/db.js";
import { createSource, getSource } from "../bookkeeper/sources.js";
import { importStatement } from "../bookkeeper/bank.js";
import { reconcile } from "../bookkeeper/reconcile.js";
import { mutateSettings, sid } from "./store.js";
import { addDays } from "./shortage.js";

const TAG = "action-inbox-demo";
export const BANK = { source: "Operating account (demo)", exact: 345.6, twin: 500, unknown: 77, invoice: "INV-1041", twins: ["INV-1052", "INV-1057"] };

/** Three bank lines: one fits one invoice exactly, one fits two invoices equally well, one fits nothing. */
async function finance({ orgId, o, owner, today }) {
  const c = await getOrgCollections(); const b = await getBookkeeperCollections(); const old = await b.bkTransactions.find({ orgId: o, demoStory: TAG }).project({ _id: 1 }).toArray(); const ids = old.map((t) => t._id);
  const oldInvoices = (await c.invoices.find({ orgId: o, demoStory: TAG }).project({ _id: 1 }).toArray()).map((i) => i._id);
  await Promise.all([b.bkMatches.deleteMany({ orgId: o, transactionId: { $in: ids } }), b.bkReviewItems.deleteMany({ orgId: o, recordId: { $in: ids } }), c.payments.deleteMany({ orgId: o, bankTransactionId: { $in: ids } }), c.aiActionRequests.deleteMany({ orgId: o, targetRecordId: { $in: [...oldInvoices, ...oldInvoices.map(String)] } })]);
  await b.bkTransactions.deleteMany({ orgId: o, demoStory: TAG }); await c.invoices.deleteMany({ orgId: o, demoStory: TAG }); await b.bkSources.deleteMany({ orgId: o, name: BANK.source });
  const [cafe, deli] = await Promise.all([c.crmContacts.findOne({ orgId: o, name: "Bayview Cafe" }), c.crmContacts.findOne({ orgId: o, name: { $ne: "Bayview Cafe" } }, { sort: { createdAt: 1, _id: 1 } })]); if (!cafe || !deli) return;
  const dep = (await c.warehouses.findOne({ orgId: o }, { sort: { createdAt: 1, _id: 1 } })).departmentId; const at = new Date().toISOString();
  const invoice = (contact, invoiceNumber, total, issued, due) => ({ orgId: o, departmentId: dep, contactId: contact._id, invoiceNumber, issueDate: addDays(today, -issued), dueDate: addDays(today, due), lineItems: [{ description: "Goods supplied", quantity: 1, unitPrice: total }], subtotal: total, tax: 0, total, currency: "USD", status: "SENT", notes: "", createdByEmail: owner.email, createdAt: at, updatedAt: at, deletedAt: null, demoStory: TAG });
  await c.invoices.insertMany([invoice(cafe, BANK.invoice, BANK.exact, 12, 18), invoice(deli, BANK.twins[0], BANK.twin, 25, 5), invoice(deli, BANK.twins[1], BANK.twin, 9, 21)]);
  const made = await createSource({ orgId, type: "BANK_ACCOUNT", name: BANK.source, departmentId: sid(dep), currency: "USD", actor: owner.email }); if (made.error) throw new Error(`Demo bank account: ${made.error}`);
  const label = (x) => String(x.company || x.name).toUpperCase().replace(/[^A-Z0-9 ]/g, ""); const row = (d, text, amount) => `${addDays(today, -d)},${text},,${amount.toFixed(2)},`;
  const r = await importStatement({ orgId, source: await getSource({ orgId, sourceId: made.source.sourceId }), text: ["Date,Description,Debit,Credit,Reference", row(1, `${label(cafe)} ${BANK.invoice}`, BANK.exact), row(2, `${label(deli)} TRANSFER`, BANK.twin), row(5, "CASH DEPOSIT 991", BANK.unknown)].join("\n"), actor: owner.email }); if (r.error) throw new Error(`Demo statement: ${r.error}`);
  await b.bkTransactions.updateMany({ orgId: o, sourceId: { $in: [made.source.sourceId, ...(await b.bkSources.find({ orgId: o, name: BANK.source }).project({ _id: 1 }).toArray()).map((s) => s._id)] } }, { $set: { demoStory: TAG } }); await reconcile({ orgId, scope: { sourceId: made.source.sourceId }, useAi: false });
  await mutateSettings(orgId, owner.email, (v) => ({ ...v, workflows: { ...v.workflows, "bookkeeper.match": { mode: "APPROVE" }, "finance.unmatched": { mode: "APPROVE" }, "finance.overdue": { mode: "APPROVE" } } }));
}

export const PACKS = [finance];
