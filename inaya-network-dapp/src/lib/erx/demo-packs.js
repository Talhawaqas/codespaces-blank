// src/lib/erx/demo-packs.js -- more fictional records for the demo company's Action Inbox, one pack per workflow family.
// Every pack removes exactly what it made before, then builds it again from the same numbers, so "Restart" always gives
// the same opening state. Runs only from seedStory (demo.js), which only runs in a demo copy.
import { getOrgCollections } from "../orgs.js";
import { getBookkeeperCollections } from "../bookkeeper/db.js";
import { createSource, getSource } from "../bookkeeper/sources.js";
import { importStatement } from "../bookkeeper/bank.js";
import { reconcile } from "../bookkeeper/reconcile.js";
import { createSalesOrder, transitionSalesOrder } from "../sales-orders.js";
import { setNeed } from "../workforce/time.js";
import { saveShift, K as WF } from "../workforce/time.js";
import { ccol, mutateSettings, oid, sid } from "./store.js";
import { addDays } from "./shortage.js";

const TAG = "action-inbox-demo";
export const BANK = { source: "Operating account (demo)", exact: 345.6, twin: 500, unknown: 77, invoice: "INV-1041", twins: ["INV-1052", "INV-1057"] };

/** Three bank lines: one fits one invoice exactly, one fits two invoices equally well, one fits nothing. */
async function finance({ orgId, o, owner, today, clear }) {
  const c = await getOrgCollections(); const b = await getBookkeeperCollections(); const accounts = (await b.bkSources.find({ orgId: o, name: BANK.source }).project({ _id: 1 }).toArray()).map((x) => x._id); const mine = { orgId: o, $or: [{ demoStory: TAG }, { sourceId: { $in: [...accounts, ...accounts.map(String)] } }] }; const old = await b.bkTransactions.find(mine).project({ _id: 1 }).toArray(); const ids = old.map((t) => t._id);
  const oldInvoices = (await c.invoices.find({ orgId: o, demoStory: TAG }).project({ _id: 1 }).toArray()).map((i) => i._id);
  await Promise.all([b.bkMatches.deleteMany({ orgId: o, transactionId: { $in: ids } }), b.bkReviewItems.deleteMany({ orgId: o, recordId: { $in: ids } }), c.payments.deleteMany({ orgId: o, bankTransactionId: { $in: ids } }), c.aiActionRequests.deleteMany({ orgId: o, targetRecordId: { $in: [...oldInvoices, ...oldInvoices.map(String)] } })]);
  await b.bkTransactions.deleteMany(mine); await c.invoices.deleteMany({ orgId: o, demoStory: TAG }); await b.bkSources.deleteMany({ orgId: o, name: BANK.source }); if (clear) return;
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

export const ORDERS = { sku: "COF-1KG", stock: 40, web: "WEB-1042", webQty: 3, order: "SO-1043", orderQty: 5, price: 18.5 };

/** A paid web order nobody has picked, and a customer's order that is promised for today and still on the shelf. */
async function orders({ orgId, o, owner, today, now, clear }) {
  const c = await getOrgCollections(); const cal = await ccol(); const old = await c.products.findOne({ orgId: o, sku: ORDERS.sku });
  if (old) { const ids = (await c.salesOrders.find({ orgId: o, "lines.productId": old._id }).project({ _id: 1 }).toArray()).map((r) => r._id); await Promise.all([c.stockMovements.deleteMany({ orgId: o, productId: old._id }), c.stockLevels.deleteMany({ orgId: o, productId: old._id }), cal.deleteMany({ orgId: o, kind: "i_transfer", "lines.productId": old._id }), c.invoices.deleteMany({ orgId: o, salesOrderId: { $in: ids } }), c.salesOrders.deleteMany({ orgId: o, _id: { $in: ids } })]); await c.products.deleteOne({ _id: old._id, orgId: o }); } if (clear) return;
  const [cafe, shopper, main] = await Promise.all([c.crmContacts.findOne({ orgId: o, name: "Bayview Cafe" }), c.crmContacts.findOne({ orgId: o, name: { $ne: "Bayview Cafe" } }, { sort: { createdAt: -1, _id: -1 } }), c.warehouses.findOne({ orgId: o }, { sort: { createdAt: 1, _id: 1 } })]); if (!cafe || !shopper || !main) return;
  const at = new Date(now.getTime() - 20 * 86400000).toISOString(); const paidAt = new Date(now.getTime() - 3 * 3600000).toISOString();
  const pid = (await c.products.insertOne({ orgId: o, departmentId: main.departmentId, sku: ORDERS.sku, name: "Coffee beans, 1 kg bag", description: "", unit: "bag", unitPrice: ORDERS.price, costPrice: 11.2, reorderThreshold: null, status: "ACTIVE", createdByEmail: owner.email, createdAt: at, updatedAt: at, deletedAt: null })).insertedId;
  await c.stockMovements.insertOne({ orgId: o, productId: pid, warehouseId: main._id, delta: ORDERS.stock, type: "OPENING", balanceAfter: ORDERS.stock, reason: "Opening balance", createdByEmail: owner.email, createdAt: at }); await c.stockLevels.insertOne({ orgId: o, productId: pid, warehouseId: main._id, quantity: ORDERS.stock, reserved: 0 });
  const make = async (contact, quantity, set, extra = {}) => {
    const r = await createSalesOrder({ orgId, membership: owner, actorEmail: owner.email, departmentId: sid(main.departmentId), contactId: sid(contact._id), warehouseId: sid(main._id), currency: "USD", lines: [{ productId: sid(pid), quantity, unitPrice: ORDERS.price }], ...extra }); if (r.error) throw new Error(`Demo order: ${r.error}`);
    const k = await transitionSalesOrder({ orgId, orderId: r.order.id, action: "confirm", membership: owner, actorEmail: owner.email }); if (k.error) throw new Error(`Demo order: ${k.error}`); await c.salesOrders.updateOne({ _id: oid(r.order.id), orgId: o }, { $set: { demoStory: TAG, ...set } });
  };
  await make(shopper, ORDERS.webQty, { orderNumber: ORDERS.web, channel: "ONLINE", createdAt: paidAt, orderDate: paidAt, onlinePayment: { method: "CARD", state: "PAID", paidAt, provider: "demo" } }); await make(cafe, ORDERS.orderQty, { orderNumber: ORDERS.order }, { deliveryDate: today, notes: "Promised for today" });
  await on(orgId, owner, ["online.fulfillment", "crm.order_due"]);
}

/** The Riverside store needs two people the day after tomorrow and has one on the rota. */
async function staff({ orgId, o, owner, today, clear }) {
  const c = await getOrgCollections(); const cal = await ccol(); await cal.deleteMany({ orgId: o, demoStory: TAG, kind: { $in: [WF.need, WF.shift] } }); const shop = await c.warehouses.findOne({ orgId: o, name: "Riverside store" }); if (!shop) return;
  const d = addDays(today, 2); await cal.deleteMany({ orgId: o, kind: WF.shift, locationId: shop._id, start: { $gte: `${d}T`, $lt: `${addDays(d, 1)}T` } }); // the shift a presenter added last time
  if (clear) return;
  const n = await setNeed({ orgId, membership: owner, actorEmail: owner.email, input: { locationId: sid(shop._id), weekday: new Date(`${d}T12:00:00Z`).getUTCDay(), fromHour: 9, toHour: 17, staff: 2 } }); if (n.error) throw new Error(`Demo rota: ${n.error}`);
  const s = await saveShift({ orgId, membership: owner, actorEmail: owner.email, input: { email: owner.email, locationId: sid(shop._id), start: `${d}T09:00:00Z`, end: `${d}T17:00:00Z` } }); if (s.error) throw new Error(`Demo rota: ${s.error}`);
  await cal.updateMany({ orgId: o, kind: { $in: [WF.need, WF.shift] }, locationId: shop._id }, { $set: { demoStory: TAG } }); await on(orgId, owner, ["workforce.coverage"]);
}

const on = (orgId, owner, keys) => mutateSettings(orgId, owner.email, (v) => ({ ...v, workflows: { ...v.workflows, ...Object.fromEntries(keys.map((k) => [k, { mode: "APPROVE" }])) } }));
/** One example that can't be built never takes the rest of the demo with it: it is cleared and named. */
export const PACKS = [{ label: "bank matching", run: finance }, { label: "customer orders", run: orders }, { label: "the staff rota", run: staff }];
export async function buildPacks(args, packs = PACKS) {
  const missing = [];
  for (const p of packs) try { await p.run(args); } catch (e) { console.error(`demo example "${p.label}" could not be built:`, e?.message || "error"); missing.push(p.label); await p.run({ ...args, clear: true }).catch(() => {}); }
  return missing;
}
