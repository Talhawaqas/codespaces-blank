// src/lib/erx/demo-packs.js -- more fictional records for the demo company's ERX, one pack per workflow family.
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
  await cal.deleteMany({ orgId: o, kind: "w_offer" }); await c.orgMembers.deleteMany({ orgId: o, demoStory: TAG }); if (clear) return;
  await c.orgMembers.insertMany(TEAM.map((name) => ({ orgId: o, email: `${name.toLowerCase().replace(" ", ".")}.${sid(o).slice(-6)}@inaya-demo.test`, name, role: "member", status: "active", departmentIds: [shop.departmentId], managedDepartmentIds: [], locationIds: [sid(shop._id)], joinedAt: new Date().toISOString(), demoStory: TAG }))); // fictional, nobody can sign in as them
  const n = await setNeed({ orgId, membership: owner, actorEmail: owner.email, input: { locationId: sid(shop._id), weekday: new Date(`${d}T12:00:00Z`).getUTCDay(), fromHour: 9, toHour: 17, staff: 2 } }); if (n.error) throw new Error(`Demo rota: ${n.error}`);
  const s = await saveShift({ orgId, membership: owner, actorEmail: owner.email, input: { email: owner.email, locationId: sid(shop._id), start: `${d}T09:00:00Z`, end: `${d}T17:00:00Z` } }); if (s.error) throw new Error(`Demo rota: ${s.error}`);
  await cal.updateMany({ orgId: o, kind: { $in: [WF.need, WF.shift] }, locationId: shop._id }, { $set: { demoStory: TAG } }); await on(orgId, owner, ["workforce.coverage"]);
}

export const BUY = { sku: "EGG-TRAY", name: "Eggs, tray of 30", left: 10, perDay: 4, days: 7, lead: 4, safety: 4, pack: 6, price: 9.6 };
/** Eggs run short at Riverside and no other branch has any: the one example that goes all the way to the supplier's bill. */
async function buying({ orgId, o, owner, now, clear }) {
  const c = await getOrgCollections(); const cal = await ccol(); const { bkDocuments } = await getBookkeeperCollections(); const old = await c.products.findOne({ orgId: o, sku: BUY.sku });
  if (old) { const ids = (await c.purchaseOrders.find({ orgId: o, "items.productId": old._id }).project({ _id: 1 }).toArray()).map((r) => r._id); await Promise.all([c.purchaseOrders.deleteMany({ orgId: o, _id: { $in: ids } }), c.expenses.deleteMany({ orgId: o, purchaseOrderId: { $in: ids } }), bkDocuments.deleteMany({ orgId: o, demoStory: TAG }), c.stockMovements.deleteMany({ orgId: o, productId: old._id }), c.stockLevels.deleteMany({ orgId: o, productId: old._id }), cal.deleteMany({ orgId: o, kind: { $in: ["i_supplier_item", "i_transfer"] }, $or: [{ productId: old._id }, { "lines.productId": old._id }] })]); await c.products.deleteOne({ _id: old._id, orgId: o }); }
  if (clear) return; const [shop, sup] = await Promise.all([c.warehouses.findOne({ orgId: o, name: "Riverside store" }), c.suppliers.findOne({ orgId: o, name: "Northfield Dairy Co." })]); if (!shop || !sup) return;
  const ago = (d) => { const t = new Date(now.getTime() - d * 86400000); t.setUTCHours(12, 0, 0, 0); return t.toISOString(); }; const at = ago(20); let left = BUY.left + BUY.days * BUY.perDay;
  const pid = (await c.products.insertOne({ orgId: o, departmentId: shop.departmentId, sku: BUY.sku, name: BUY.name, description: "", unit: "tray", unitPrice: 14.5, costPrice: BUY.price, reorderThreshold: null, locationRules: [{ warehouseId: sid(shop._id), safetyStock: BUY.safety }], status: "ACTIVE", createdByEmail: owner.email, createdAt: at, updatedAt: at, deletedAt: null })).insertedId; const mv = (delta, type, when, balanceAfter) => ({ orgId: o, productId: pid, warehouseId: shop._id, delta, type, balanceAfter, reason: type === "SALE" ? "Sold (demo history)" : "Opening balance", createdByEmail: owner.email, createdAt: when });
  const rows = [mv(left, "OPENING", at, left)]; for (let d = BUY.days; d >= 1; d--) rows.push(mv(-BUY.perDay, "SALE", ago(d), (left -= BUY.perDay))); await c.stockMovements.insertMany(rows); await c.stockLevels.insertOne({ orgId: o, productId: pid, warehouseId: shop._id, quantity: BUY.left, reserved: 0 });
  await cal.insertOne({ orgId: o, kind: "i_supplier_item", supplierId: sup._id, productId: pid, supplierSku: "ND-EGG-30", price: BUY.price, currency: "USD", leadTimeDays: BUY.lead, moq: 0, orderMultiple: BUY.pack, preferred: true, createdAt: at, updatedAt: at });
  await on(orgId, owner, ["procurement.shortfall", "procurement.order_send", "procurement.late_delivery", "bookkeeper.supplier_bill"]);
}
/** What the supplier does next in the eggs example: first the delivery, then a bill for the same quantity and price. */
export async function supplierStep({ orgId, o, owner }) {
  const c = await getOrgCollections(); const { bkDocuments } = await getBookkeeperCollections(); const p = await c.products.findOne({ orgId: o, sku: BUY.sku }); const po = p && (await c.purchaseOrders.findOne({ orgId: o, "items.productId": p._id, status: { $in: ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"] } }, { sort: { createdAt: -1 } })); if (!po) return { error: "The supplier has no order yet. Approve the egg order, then the email to the supplier." };
  if (po.status !== "RECEIVED") { const { receivePurchaseOrder } = await import("../purchase-order-workflow.js"); const r = await receivePurchaseOrder({ orgId, poId: sid(po._id), receipts: po.items.map((i, itemIndex) => ({ itemIndex, quantity: i.quantity - (i.receivedQuantity || 0) })).filter((x) => x.quantity > 0), membership: owner, actorEmail: owner.email }); return r.error ? r : { message: "The eggs arrived at Riverside and are on the shelf." }; }
  const ref = `PO ${sid(po._id).slice(-6).toUpperCase()}`; const no = `ND-${sid(po._id).slice(-4).toUpperCase()}`; if (await bkDocuments.findOne({ orgId: o, demoStory: TAG, "fields.purchaseOrderNumber.value": ref })) return { error: "The bill already came. Record it in the Action Inbox." }; const total = Math.round(po.items.reduce((n, i) => n + i.quantity * i.unitPrice, 0) * 100) / 100; const at = new Date().toISOString(); const f = (value) => ({ value, confidence: 1 });
  await bkDocuments.insertOne({ orgId: o, departmentId: po.departmentId, documentType: "SUPPLIER_INVOICE", status: "EXTRACTED", filename: `${no}.pdf`, fingerprint: `${TAG}-${sid(po._id)}`, vendorId: po.supplierId, fields: { vendor: f("Northfield Dairy Co."), invoiceNumber: f(no), purchaseOrderNumber: f(ref), issueDate: f(at.slice(0, 10)), total: f(total), currency: f(po.currency) }, lineItems: po.items.map((i) => ({ description: i.description, quantity: i.quantity, unitPrice: i.unitPrice, total: Math.round(i.quantity * i.unitPrice * 100) / 100 })), demoStory: TAG, uploadedByEmail: owner.email, createdAt: at, updatedAt: at });
  return { message: `The supplier's bill ${no} for USD ${total.toFixed(2)} came in.` };
}

export const LATE = { invoice: "INV-1029", total: 240, days: 12 };
/** An invoice twelve days past its due date: the reminder is written, and goes out only after a yes. */
async function overdue({ orgId, o, owner, today, clear }) {
  const c = await getOrgCollections(); await c.invoices.deleteMany({ orgId: o, demoStory: TAG, invoiceNumber: LATE.invoice }); if (clear) return; const [who, main] = await Promise.all([c.crmContacts.findOne({ orgId: o, name: "Lakeside Office Park" }), c.warehouses.findOne({ orgId: o }, { sort: { createdAt: 1, _id: 1 } })]); if (!who || !main) return; const at = new Date().toISOString();
  await c.invoices.insertOne({ orgId: o, departmentId: main.departmentId, contactId: who._id, invoiceNumber: LATE.invoice, issueDate: addDays(today, -LATE.days - 30), dueDate: addDays(today, -LATE.days), lineItems: [{ description: "Goods supplied", quantity: 1, unitPrice: LATE.total }], subtotal: LATE.total, tax: 0, total: LATE.total, currency: "USD", status: "SENT", notes: "", createdByEmail: owner.email, createdAt: at, updatedAt: at, deletedAt: null, demoStory: TAG }); await on(orgId, owner, ["finance.overdue"]);
}

export const MORE = { deal: "Office coffee, 12 months", buyer: "Marina Office Suites", supplier: "Harbor Bakery Supply", file: "Supplier prices 2026.pdf", gone: "omar.quill@crescent-demo.test", leave: "Nadia Rahman", vendor: "Coolroom Repairs Ltd", cost: 1850 };
/**
 * One ready example of each thing ERX can do besides opening a task, and the three rules "the company made itself":
 * write an email, approve a leave request, switch a file link off, ask What-If, tell people, and a plain task.
 */
async function everyKind({ orgId, o, owner, presenter, now, today, clear }) {
  const c = await getOrgCollections(); const mine = { orgId: o, demoStory: TAG };
  const old = (await c.crmContacts.find({ ...mine, name: MORE.buyer }).project({ _id: 1 }).toArray()).map((r) => r._id); // made new every time: an email or call from the last round would make the quiet deal look busy
  await Promise.all([c.crmContacts.deleteMany({ orgId: o, _id: { $in: old } }), c.crmActivities.deleteMany({ orgId: o, contactId: { $in: old } }), c.crmDeals.deleteMany(mine), c.leaveRequests.deleteMany(mine), c.documentShares.deleteMany(mine), c.orgDocuments.deleteMany(mine), c.purchaseOrders.deleteMany({ ...mine, "items.description": "Sourdough, frozen" }), c.expenses.deleteMany(mine), c.digitalTwinSnapshots.deleteMany({ orgId: o })]); if (clear) return;
  const [sup, main, staffer] = await Promise.all([c.suppliers.findOne({ orgId: o, name: MORE.supplier }), c.warehouses.findOne({ orgId: o }, { sort: { createdAt: 1, _id: 1 } }), c.employees.findOne({ orgId: o, fullName: MORE.leave })]); if (!sup || !main || !staffer) throw new Error("the shop's own records are missing");
  const ago = (d) => new Date(now.getTime() - d * 86400000).toISOString(); const by = owner.email; const row = (f) => ({ orgId: o, demoStory: TAG, createdByEmail: by, deletedAt: null, ...f });
  const buyer = (await c.crmContacts.insertOne(row({ departmentId: main.departmentId, type: "CUSTOMER", name: MORE.buyer, company: "", email: "office@marina-suites.test", phone: "", notes: "", createdAt: ago(0), updatedAt: ago(0) }))).insertedId;
  await c.crmDeals.insertOne(row({ departmentId: main.departmentId, contactId: buyer, title: MORE.deal, value: 4200, currency: "USD", status: "PROPOSAL", createdAt: ago(40), updatedAt: ago(25) }));
  await c.leaveRequests.insertOne(row({ employeeId: staffer._id, leaveType: "SICK", startDate: addDays(today, 9), endDate: addDays(today, 9), days: 1, reason: "", status: "PENDING", createdAt: ago(4), updatedAt: ago(4) }));
  const file = (await c.orgDocuments.insertOne(row({ departmentId: main.departmentId, filename: MORE.file, status: "APPROVED", fileHash: `demo:${orgId}:prices`, uploadedByEmail: by, category: "general", sizeBytes: 48200, createdAt: ago(60), updatedAt: ago(60) }))).insertedId;
  await c.documentShares.insertOne(row({ documentId: file, tokenHash: `demo:${orgId}:left`, createdByEmail: MORE.gone, expiresAt: new Date(now.getTime() + 30 * 86400000).toISOString(), maxUses: null, useCount: 3, revokedAt: null, createdAt: ago(50) }));
  for (const [late, n] of [[3, 60], [-6, 40]]) await c.purchaseOrders.insertOne(row({ departmentId: main.departmentId, supplierId: sup._id, items: [{ description: "Sourdough, frozen", quantity: n, unitPrice: 2.1, receivedQuantity: 0 }], currency: "USD", status: "ORDERED", expectedDeliveryDate: addDays(today, -late), createdAt: ago(12), updatedAt: ago(12) }));
  await c.expenses.insertOne(row({ departmentId: main.departmentId, vendor: MORE.vendor, description: "Cold room compressor", category: "Repairs", amount: MORE.cost, currency: "USD", expenseDate: addDays(today, -1), status: "PENDING_APPROVAL", createdAt: ago(1), updatedAt: ago(1) }));
  const set = await mutateSettings(orgId, by, (s) => ({ ...s, workflows: { ...s.workflows, "crm.quiet_deal": { mode: "APPROVE", then: { type: "email" } }, "hr.leave_waiting": { mode: "APPROVE", then: { type: "fix" } }, "shares.leaver_link": { mode: "APPROVE", then: { type: "fix" } }, "procurement.late_delivery": { mode: "APPROVE", then: { type: "whatif" } } } })); if (set.error) throw new Error(set.error);
  const { saveRule } = await import("./own.js"); const to = [presenter || by];
  for (const input of [
    { source: "expenses", name: "Large expense", conditions: [{ field: "amount", op: "more", value: 1000 }, { field: "status", op: "is", value: "PENDING_APPROVAL" }], step: { type: "notify", text: "{vendor}: {currency} {amount} is waiting for approval.", to, owner: false } },
    { source: "deals", name: "Big offer, no news", conditions: [{ field: "status", op: "is", value: "PROPOSAL" }, { field: "value", op: "more", value: 3000 }, { field: "updatedAt", op: "older", value: 14 }], step: { type: "task", title: "Call about {record}", text: "The offer is worth {value}. Nothing changed for two weeks.", due: 1, priority: "HIGH", ...(presenter ? { person: presenter } : {}) } },
    { source: "suppliers", name: "Supplier paused: what would be hit?", conditions: [{ field: "status", op: "is_not", value: "ACTIVE" }], step: { type: "whatif" } },
  ]) { const r = await saveRule({ orgId, membership: owner, email: by, input }); if (r.error) throw new Error(`${input.name}: ${r.error}`); }
}

const TEAM = ["Lena Fischer", "Noah Reyes"];
/** One of the free colleagues says yes to the open shift. */
export async function staffStep({ orgId, o }) {
  const { myOffers, acceptOffer } = await import("../workforce/offers.js"); const c = await getOrgCollections(); for (const m of await c.orgMembers.find({ orgId: o, demoStory: TAG }).toArray()) { const [offer] = (await myOffers({ orgId, membership: m })).offers || []; if (!offer) continue; const r = await acceptOffer({ orgId, membership: m, id: offer.id }); return r.error ? r : { message: `${m.name} took the shift and is on the rota.` }; }
  return { error: "No open shift was offered yet. Approve the shift first." };
}

const on = (orgId, owner, keys) => mutateSettings(orgId, owner.email, (v) => ({ ...v, workflows: { ...v.workflows, ...Object.fromEntries(keys.map((k) => [k, { mode: "APPROVE" }])) } }));
/** One example that can't be built never takes the rest of the demo with it: it is cleared and named. */
export const PACKS = [{ label: "bank matching", run: finance }, { label: "customer orders", run: orders }, { label: "the staff rota", run: staff }, { label: "the egg order", run: buying }, { label: "the overdue invoice", run: overdue }, { label: "the examples of other steps", run: everyKind }];
export async function buildPacks(args, packs = PACKS) {
  const missing = [];
  for (const p of packs) try { await p.run(args); } catch (e) { console.error(`demo example "${p.label}" could not be built:`, e?.message || "error"); missing.push(p.label); await p.run({ ...args, clear: true }).catch(() => {}); }
  return missing;
}
