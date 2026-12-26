// src/lib/erx/actions-work.js -- actions that do the work itself after approval: buy, ask for payment, start an order, fill a shift.
//
// Same contract as actions.js: a strict shape, the services the screens already use, the approver's own permissions, one operation
// id, and a way to find the result again. A message to a supplier or a customer is part of the command, so the person who approves
// has read the exact words. Paying anyone, payroll and access rights are not here and never will be.
import { getOrgCollections } from "../orgs.js";
import { canAccessDepartment, canPrepareFinance, canManageOrg } from "../orgGates.js";
import { logOrgActivity } from "../org-activity-log.js";
import { createPurchaseOrder, transitionPurchaseOrder } from "../purchase-order-workflow.js";
import { startSalesOrder } from "../sales-orders.js";
import { createOffer, offerState, closeOffer, OFFER } from "../workforce/offers.js";
import { zonedDateKey } from "../engagement/time.js";
import { ccol, oid, sid, fail, nowIso, memberByEmail } from "./store.js";
import { companyZone } from "./policies.js";
import { addDays } from "./shortage.js";
import { plural } from "./words.js";
import { isId, str, optional, qty, shape, receipt } from "./action-kit.js";
import { deliver, isAddress, address, LEFT } from "./mail.js";

const amountOf = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1e12; const cur = (v) => /^[A-Z]{3}$/.test(v); const MESSAGE = { to: isAddress, subject: (v) => str(v, 200), text: (v) => str(v, 5000), replyTo: optional(isAddress), company: (v) => str(v, 80) };
export const poRef = (id) => `PO ${sid(id).slice(-6).toUpperCase()}`;
const poLink = (id) => ({ view: "procurement", section: "orders", id: sid(id) });
const PO_WORDS = { DRAFT: ["Order written, not submitted", "A buyer still has to submit it."], PENDING_APPROVAL: ["Order waits for approval", "Someone who may approve orders of this size has to say yes. Nothing went to the supplier."], APPROVED: ["Order approved", "Ready to be sent to the supplier."], ORDERED: ["Ordered", "The supplier has the order. The goods haven't arrived yet."],
  PARTIALLY_RECEIVED: ["Partly received", "Some of the goods arrived."], RECEIVED: ["Goods received", "The order was delivered and counted into stock."], REJECTED: ["Order rejected", "It was not approved. Nothing was bought."], CANCELLED: ["Order cancelled", "The order was cancelled."] };
async function readPo(orgId, id, predicted) {
  const { purchaseOrders } = await getOrgCollections(); const po = await purchaseOrders.findOne({ _id: oid(id), orgId: oid(orgId) }); if (!po || po.deletedAt) return { state: "MISSING", label: "Order deleted", detail: "The purchase order was deleted.", closed: true, ok: false };
  const [label, detail] = PO_WORDS[po.status] || [po.status, ""]; const got = po.items.reduce((n, i) => n + (i.receivedQuantity || 0) * (i.unitsPerPurchaseUnit || 1), 0);
  return { state: `ORDER_${po.status}`, label, detail, closed: ["RECEIVED", "REJECTED", "CANCELLED"].includes(po.status), ok: po.status === "RECEIVED", ...(predicted ? { predicted, actual: got } : {}), po };
}
const WEEK = 7 * 86400000; const STUCK = 48 * 3600000;

export const WORK = {
  "purchase.order": {
    label: "Create the supplier order", record: "purchase order",
    validate: shape({ productId: isId, sku: optional((v) => str(v, 120)), productName: (v) => str(v, 300), unit: (v) => str(v, 40), quantity: qty, warehouseId: isId, warehouseName: optional((v) => str(v, 200)), departmentId: isId, supplierId: isId, supplierName: optional((v) => str(v, 200)), unitPrice: amountOf, currency: cur, leadDays: (v) => Number.isInteger(v) && v >= 0 && v <= 365 }),
    async execute({ orgId, membership, actorEmail, args, operationId, origin }) {
      const due = addDays(zonedDateKey(new Date(), await companyZone(orgId)), args.leadDays);
      const r = await createPurchaseOrder({ orgId, membership, actorEmail, operationId, origin, input: { departmentId: args.departmentId, supplierId: args.supplierId, currency: args.currency, expectedDeliveryDate: due, items: [{ description: args.productName, sku: args.sku, productId: args.productId, warehouseId: args.warehouseId, quantity: args.quantity, unitPrice: args.unitPrice }] } }); if (r.error) return r;
      // the normal approval levels still apply: whoever may approve an order this size has just done so, anyone else hands it on
      if (r.po.status === "DRAFT") { const s = await transitionPurchaseOrder({ orgId, poId: r.po._id, action: "submit", membership, actorEmail }); if (!s.error && canManageOrg(membership)) await transitionPurchaseOrder({ orgId, poId: r.po._id, action: "approve", proposed: true, membership, actorEmail, note: `Action ${origin.actionNumber}` }); }
      return { receipt: this.toReceipt(r.po), duplicate: !!r.duplicate };
    },
    toReceipt: (po) => ({ ...receipt("PURCHASE_ORDER", po._id, poRef(po._id), poLink(po._id)), createdAt: po.createdAt }),
    async find({ orgId, operationId }) { const { purchaseOrders } = await getOrgCollections(); const po = await purchaseOrders.findOne({ orgId: oid(orgId), operationId }); return po ? this.toReceipt(po) : null; },
    async read({ orgId, receipt: rc, args }) { const { po: _po, ...r } = await readPo(orgId, rc.id, args.quantity); return r; },
  },

  "purchase.send": {
    label: "Send the order to the supplier", record: "supplier email",
    validate: shape({ orderId: isId, orderRef: (v) => str(v, 40), supplierId: isId, supplierName: optional((v) => str(v, 200)), amount: amountOf, currency: cur, ...MESSAGE }),
    async execute({ orgId, membership, actorEmail, args, operationId, origin }) {
      const { purchaseOrders } = await getOrgCollections(); const q = { _id: oid(args.orderId), orgId: oid(orgId), deletedAt: null }; let po = await purchaseOrders.findOne(q);
      if (!po || !canAccessDepartment(membership, po.departmentId)) return fail("Purchase order not found.", 404); const mine = po.supplierMail?.operationId === operationId;
      if (!mine || !LEFT[po.supplierMail.state]) {
        po = await purchaseOrders.findOneAndUpdate({ ...q, status: "APPROVED", $or: [{ "supplierMail.operationId": operationId }, { "supplierMail.state": { $nin: ["SENDING", "SENT", "DEMO"] } }] }, { $set: { supplierMail: { operationId, state: "SENDING", to: args.to, by: actorEmail, at: nowIso(), actionNumber: origin.actionNumber } } }, { returnDocument: "after" });
        if (!po) return fail("This order was sent or changed in the meantime.", 409, "CHANGED");
        const d = await deliver({ ...args, operationId, orgId }); const state = d.error ? "FAILED" : d.state; await purchaseOrders.updateOne({ ...q, "supplierMail.operationId": operationId }, { $set: { "supplierMail.state": state, "supplierMail.at": nowIso() } }); if (d.error) return d;
        await logOrgActivity({ orgId: oid(orgId), recordType: "PURCHASE_ORDER", recordId: po._id, actorEmail, action: "PO_EMAILED", previousState: null, newState: state, metadata: { action: origin.actionNumber } }).catch(() => {});
      }
      if (po.status === "APPROVED") { const r = await transitionPurchaseOrder({ orgId, poId: args.orderId, action: "order", membership, actorEmail, note: `Sent to the supplier by action ${origin.actionNumber}` }); if (r.error) return r; }
      return { receipt: this.toReceipt(await purchaseOrders.findOne(q)), duplicate: mine };
    },
    toReceipt: (po) => ({ ...receipt("PURCHASE_ORDER", po._id, `${poRef(po._id)} email`, poLink(po._id), { mail: po.supplierMail.state }), createdAt: po.supplierMail.at }),
    async find({ orgId, operationId }) { const { purchaseOrders } = await getOrgCollections(); const po = await purchaseOrders.findOne({ orgId: oid(orgId), "supplierMail.operationId": operationId }); return po && LEFT[po.supplierMail.state] && po.status !== "APPROVED" ? this.toReceipt(po) : null; },
    async read({ orgId, receipt: rc }) { const { po, ...r } = await readPo(orgId, rc.id); return r.state === "ORDER_ORDERED" ? { ...r, label: "Order sent", detail: `${LEFT[po.supplierMail?.state] || "Sent"}. The goods haven't arrived yet.` } : r; },
  },

  "bill.record": {
    label: "Record the bill", record: "draft expense",
    validate: shape({ documentId: isId, orderId: isId, orderRef: (v) => str(v, 40), invoiceNumber: optional((v) => str(v, 80)), supplierName: optional((v) => str(v, 200)), amount: amountOf, currency: cur }),
    async execute({ orgId, membership, actorEmail, args, operationId, origin }) {
      const { getBookkeeperCollections } = await import("../bookkeeper/db.js"); const { postBill, threeWayMatch } = await import("../bookkeeper/reconcile.js"); const { bkDocuments, expenses } = await getBookkeeperCollections(); const q = { _id: oid(args.documentId), orgId: oid(orgId) }; let doc = await bkDocuments.findOne(q);
      if (!doc || !canPrepareFinance(membership) || !(canManageOrg(membership) || !doc.departmentId || canAccessDepartment(membership, doc.departmentId))) return fail("Bill not found.", 404); const mine = doc.recordOperationId === operationId; if (mine && doc.postedExpenseId) return { receipt: await this.find({ orgId, operationId }), duplicate: true };
      const m = await threeWayMatch({ orgId, doc }); if (!mine && (m.status !== "MATCHED" || m.purchaseOrderId !== args.orderId || doc.fields?.total?.value !== args.amount)) return fail("The bill, the order or the delivery changed in the meantime.", 409, "CHANGED");
      doc = await bkDocuments.findOneAndUpdate({ ...q, postedExpenseId: null, recordOperationId: { $in: [null, operationId] } }, { $set: { recordOperationId: operationId, purchaseOrderId: oid(args.orderId) } }, { returnDocument: "after" }); if (!doc) return fail("Someone recorded this bill in the meantime.", 409, "CHANGED");
      const r = await postBill({ orgId, documentId: args.documentId, membership, actorEmail }); if (r.error) { await bkDocuments.updateOne({ ...q, recordOperationId: operationId }, { $unset: { recordOperationId: "", purchaseOrderId: "" } }); return r; }
      await expenses.updateOne({ _id: oid(r.expenseId), orgId: oid(orgId) }, { $set: { purchaseOrderId: oid(args.orderId), origin } }); return { receipt: await this.find({ orgId, operationId }) };
    },
    async find({ orgId, operationId }) { const { getBookkeeperCollections } = await import("../bookkeeper/db.js"); const { bkDocuments } = await getBookkeeperCollections(); const d = await bkDocuments.findOne({ orgId: oid(orgId), recordOperationId: operationId, postedExpenseId: { $ne: null } }); return d ? { ...receipt("EXPENSE", d.postedExpenseId, `Expense ${sid(d.postedExpenseId).slice(-6).toUpperCase()}`, { view: "finance", section: "expenses", id: sid(d.postedExpenseId) }), createdAt: d.postedAt } : null; },
    async read({ orgId, receipt: rc }) {
      const { expenses } = await getOrgCollections(); const e = await expenses.findOne({ _id: oid(rc.id), orgId: oid(orgId) }); if (!e || e.deletedAt) return { state: "MISSING", label: "Expense deleted", detail: "The draft expense was deleted.", closed: true, ok: false };
      const [label, detail, closed, ok] = { DRAFT: ["Bill recorded", "A draft expense. Someone submits it for approval in Finance.", false, false], PENDING_APPROVAL: ["Waits for approval in Finance", "The expense has its own approval.", false, false], APPROVED: ["Bill approved", "Finance approved the expense. Paying it stays with a person.", true, true], REJECTED: ["Bill rejected", "Finance rejected the expense.", true, false], CANCELLED: ["Bill cancelled", "The expense was cancelled.", true, false] }[e.status] || [e.status, "", false, false];
      return { state: `EXPENSE_${e.status}`, label, detail, closed, ok };
    },
  },

  // From a reached milestone of a code project. A draft only: it is never sent, and no owner rule can reach it (delegation.js).
  "invoice.draft": {
    label: "Make the invoice draft", record: "invoice draft", doneText: "The draft is in Finance.", lockKey: (a) => `goal:${a.goalId}`,
    validate: shape({ goalId: (v) => /^[0-9a-f]{32}$/.test(v), contactId: isId, departmentId: isId, currency: cur, amount: (v) => amountOf(v) && v > 0 && v <= 1e9, text: (v) => str(v, 200), days: (v) => Number.isInteger(v) && v >= 0 && v <= 180 }),
    async execute({ orgId, membership, actorEmail, args, operationId, origin }) {
      const was = await this.find({ orgId, operationId }); if (was) return { receipt: was, duplicate: true }; const { mayInvoice } = await import("./codeLink.js"); if (!(await mayInvoice({ orgId, member: membership, map: args }))) return fail("You can't make invoices for this customer and department.", 403);
      const { invoices } = await getOrgCollections(); const o = oid(orgId); const { computeInvoiceTotals } = await import("../documentAutomation/invoiceTerms.js"); const { getDocumentSettings } = await import("../documentAutomation/settings.js"); const { autoInvoiceNumber } = await import("../invoiceNumber.js"); const settings = await getDocumentSettings(orgId); const lineItems = [{ description: args.text, quantity: 1, unitPrice: args.amount }]; const { subtotal, total, taxTotal } = computeInvoiceTotals({ lineItems, currency: args.currency, terms: {}, orgDefaultTaxPercent: settings.billingProfile.defaultTaxPercent }); const at = nowIso();
      // one draft per milestone, also when two people approve at the same moment: the id comes from the milestone
      const { createHash } = await import("node:crypto"); const again = await invoices.countDocuments({ orgId: o, codeMilestoneId: args.goalId }); if (again && (await invoices.findOne({ orgId: o, codeMilestoneId: args.goalId, deletedAt: null }))) return fail("There is an invoice for this milestone already.", 409, "CHANGED"); const _id = oid(createHash("sha256").update(`${orgId}:${args.goalId}:invoice:${again}`).digest("hex").slice(0, 24));
      const doc = { _id, orgId: o, departmentId: oid(args.departmentId), contactId: oid(args.contactId), invoiceNumber: autoInvoiceNumber(), issueDate: at, dueDate: new Date(Date.parse(at) + args.days * 86400000).toISOString(), lineItems, subtotal, total, taxTotal, currency: args.currency, status: "DRAFT", notes: null, codeMilestoneId: args.goalId, operationId, origin, createdByEmail: actorEmail, createdAt: at, updatedAt: at, deletedAt: null };
      try { await invoices.insertOne(doc); } catch (e) { if (e?.code !== 11000) throw e; const mine = await this.find({ orgId, operationId }); return mine ? { receipt: mine, duplicate: true } : fail("There is an invoice for this milestone already.", 409, "CHANGED"); }
      await logOrgActivity({ orgId: o, recordType: "INVOICE", recordId: _id, actorEmail, action: "INVOICE_CREATED", previousState: null, newState: "DRAFT", metadata: { action: origin.actionNumber } }).catch(() => {}); return { receipt: this.toReceipt(doc) };
    },
    toReceipt: (i) => ({ ...receipt("INVOICE", i._id, i.invoiceNumber, { view: "finance", section: "invoices", id: sid(i._id) }), createdAt: i.createdAt }),
    async find({ orgId, operationId }) { const { invoices } = await getOrgCollections(); const i = await invoices.findOne({ orgId: oid(orgId), operationId }); return i ? this.toReceipt(i) : null; },
    async read({ orgId, receipt: rc }) { const { invoices } = await getOrgCollections(); const i = await invoices.findOne({ _id: oid(rc.id), orgId: oid(orgId) }); if (!i || i.deletedAt) return { state: "MISSING", label: "Draft deleted", detail: "The invoice draft was deleted.", closed: true, ok: false }; return { state: `INVOICE_${i.status}`, label: i.status === "DRAFT" ? "Draft made" : `Invoice ${i.status.toLowerCase()}`, detail: `Invoice ${i.invoiceNumber} is in Finance.`, closed: true, ok: true }; },
  },

  "invoice.remind": {
    label: "Send the payment reminder", record: "payment reminder", holdsCase: true, doneText: "The invoice is paid.",
    validate: shape({ invoiceId: isId, invoiceNumber: (v) => str(v, 80), round: (v) => Number.isInteger(v) && v >= 1 && v <= 10, amount: amountOf, currency: cur, ...MESSAGE }),
    async execute({ orgId, membership, actorEmail, args, operationId, origin }) {
      const { invoices } = await getOrgCollections(); const q = { _id: oid(args.invoiceId), orgId: oid(orgId), deletedAt: null }; const inv = await invoices.findOne(q);
      if (!inv || !canPrepareFinance(membership) || !(canManageOrg(membership) || !inv.departmentId || canAccessDepartment(membership, inv.departmentId))) return fail("Invoice not found.", 404);
      const row = (inv.reminders || []).find((r) => r.operationId === operationId); if (row && LEFT[row.state]) return { receipt: this.toReceipt(inv, row), duplicate: true };
      const at = nowIso(); const u = row ? await invoices.updateOne({ ...q, "reminders.operationId": operationId }, { $set: { "reminders.$.state": "SENDING", "reminders.$.at": at } }) : await invoices.updateOne({ ...q, status: { $in: ["SENT", "OVERDUE"] }, "reminders.operationId": { $ne: operationId }, "reminders.state": { $ne: "SENDING" } }, { $push: { reminders: { operationId, state: "SENDING", round: args.round, to: args.to, by: actorEmail, at, actionNumber: origin.actionNumber } } });
      if (!u.modifiedCount) return fail("This invoice was paid or changed in the meantime.", 409, "CHANGED");
      const d = await deliver({ ...args, operationId, orgId }); const state = d.error ? "FAILED" : d.state; await invoices.updateOne({ ...q, "reminders.operationId": operationId }, { $set: { "reminders.$.state": state, "reminders.$.at": nowIso() } }); if (d.error) return d;
      await logOrgActivity({ orgId: oid(orgId), recordType: "INVOICE", recordId: inv._id, actorEmail, action: "INVOICE_REMINDER_SENT", previousState: null, newState: state, metadata: { round: args.round, action: origin.actionNumber } }).catch(() => {});
      const now = await invoices.findOne(q); return { receipt: this.toReceipt(now, now.reminders.find((r) => r.operationId === operationId)) };
    },
    toReceipt: (i, r) => ({ ...receipt("INVOICE_REMINDER", i._id, `Reminder ${r.round} for ${i.invoiceNumber}`, { view: "finance", section: "invoices", id: sid(i._id) }, { mail: r.state, operationId: r.operationId }), createdAt: r.at }),
    async find({ orgId, operationId }) { const { invoices } = await getOrgCollections(); const i = await invoices.findOne({ orgId: oid(orgId), "reminders.operationId": operationId }); const r = i?.reminders.find((x) => x.operationId === operationId); return r && LEFT[r.state] ? this.toReceipt(i, r) : null; },
    async read({ orgId, receipt: rc }) {
      const { invoices } = await getOrgCollections(); const i = await invoices.findOne({ _id: oid(rc.id), orgId: oid(orgId) }); if (!i || i.deletedAt) return { state: "MISSING", label: "Invoice deleted", detail: "The invoice was deleted.", closed: true, ok: false };
      if (i.status === "PAID") return { state: "PAID", label: "Paid", detail: "The customer paid.", closed: true, ok: true }; const r = (i.reminders || []).find((x) => x.operationId === rc.operationId);
      // a week without payment closes this step, so the next one can be proposed; it never repeats by itself
      if (Date.now() - Date.parse(r?.at || rc.createdAt) > WEEK) return { state: "NO_PAYMENT", label: "No payment after a week", detail: "The reminder was sent and the invoice is still open. The next step is proposed separately.", closed: true, ok: false, quietHours: 0 };
      return { state: "REMINDED", label: "Reminder sent", detail: `${LEFT[r?.state] || "Sent"}. Waiting for the payment.`, closed: false };
    },
  },

  "order.start": {
    label: "Start the order", record: "customer order", keepsCase: true,
    validate: shape({ orderId: isId, orderNumber: (v) => str(v, 80), warehouseId: isId, warehouseName: (v) => str(v, 200), items: optional(qty), assigneeEmail: optional((v) => str(v, 254)) }),
    async execute({ orgId, membership, actorEmail, args, operationId, origin }) {
      const r = await startSalesOrder({ orgId, orderId: args.orderId, warehouseId: args.warehouseId, membership, actorEmail, operationId, origin }); if (r.error) return r;
      if (args.assigneeEmail) { const { createNotification } = await import("../notifications.js"); await createNotification({ scope: "org", orgId: sid(orgId), targetEmail: args.assigneeEmail, category: "business", severity: "warning", type: "erx.order_started", title: `Pick order ${args.orderNumber}`, body: `The stock is reserved at ${args.warehouseName}. Picking has started.`, sourceModule: "erx", sourceId: args.orderId, actionUrl: "/business?view=crm", dedupeKey: `start:${operationId}` }).catch(() => {}); }
      return { receipt: this.toReceipt(r.order), duplicate: !!r.duplicate };
    },
    toReceipt: (o) => ({ ...receipt("SALES_ORDER", o._id || o.id, `Order ${o.orderNumber}`, { view: "crm", section: "orders", id: sid(o._id || o.id) }), createdAt: o.pickingStartedAt || nowIso() }),
    async find({ orgId, operationId }) { const { salesOrders } = await getOrgCollections(); const o = await salesOrders.findOne({ orgId: oid(orgId), startOperationId: operationId }); return o ? this.toReceipt(o) : null; },
    async read({ orgId, receipt: rc, args }) {
      const { salesOrders } = await getOrgCollections(); const o = await salesOrders.findOne({ _id: oid(rc.id), orgId: oid(orgId) }); if (!o || o.deletedAt) return { state: "MISSING", label: "Order deleted", detail: "The order was deleted.", closed: true, ok: false };
      if (["CANCELLED", "RETURNED"].includes(o.status)) return { state: `ORDER_${o.status}`, label: "Order cancelled", detail: "The order was cancelled. Its stock is free again.", closed: true, ok: false };
      if (["DISPATCHED", "COLLECTED", "DELIVERED"].includes(o.stage) || ["FULFILLED", "COMPLETED"].includes(o.status)) return { state: "SHIPPED", label: o.stage === "COLLECTED" ? "Collected" : "On its way", detail: "The order left the branch.", closed: true, ok: true, by: o.history?.at(-1)?.by || null };
      const word = { PICKING: "Being picked", PACKED: "Packed", READY_FOR_PICKUP: "Ready for pickup" }[o.stage] || "Reserved";
      if (o.stage !== "READY_FOR_PICKUP" && Date.now() - Date.parse(o.pickingStartedAt || rc.createdAt) > STUCK) return { state: "STUCK", label: "Started, but not shipped", detail: `It is still ${word.toLowerCase()} at ${args.warehouseName} after two days.`, closed: true, ok: false };
      return { state: o.stage || "RESERVED", label: word, detail: `The stock is reserved at ${args.warehouseName}.`, closed: false };
    },
  },

  "shift.offer": {
    label: "Offer the shift to free staff", record: "open shift", holdsCase: true, doneText: "The rota has enough people.",
    validate(args) {
      const bad = shape({ warehouseId: isId, branch: (v) => str(v, 200), date: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v), slots: (v) => Array.isArray(v) && v.length > 0 && v.length <= 12, to: (v) => Array.isArray(v) && v.length > 0 && v.length <= 30 && v.every(isAddress) && new Set(v).size === v.length })(args); if (bad) return bad;
      const iso = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v) && !Number.isNaN(Date.parse(v)); const one = shape({ start: iso, end: iso, places: (v) => Number.isInteger(v) && v >= 1 && v <= 50 }); for (const s of args.slots) { const e = one(s) || (s.end > s.start ? null : "A shift must end after it starts."); if (e) return e; } return null;
    },
    async execute({ orgId, actorEmail, args, operationId, origin }) {
      const r = await createOffer({ orgId, actorEmail, locationId: args.warehouseId, date: args.date, slots: args.slots, to: args.to, operationId, origin }); if (r.error) return r;
      const { createNotification } = await import("../notifications.js"); for (const email of args.to) await createNotification({ scope: "org", orgId: sid(orgId), targetEmail: email, category: "business", severity: "info", type: "erx.shift_offer", title: "An open shift is offered to you", body: `${args.branch}. Open Time & Rota to take it or say no.`, sourceModule: "erx", sourceId: sid(r.offer._id), actionUrl: "/business?view=workforce", dedupeKey: `offer:${sid(r.offer._id)}:${email}` }).catch(() => {});
      const { pushShiftOffer } = await import("./alerts.js"); await pushShiftOffer({ orgId, offer: r.offer }).catch(() => {});
      return { receipt: this.toReceipt(r.offer), duplicate: !!r.duplicate };
    },
    toReceipt: (o) => ({ ...receipt("SHIFT_OFFER", o._id, `Open shift ${sid(o._id).slice(-6).toUpperCase()}`, { view: "workforce", section: "rota", id: sid(o._id) }), createdAt: o.createdAt }),
    async find({ orgId, operationId }) { const c = await ccol(); const o = await c.findOne({ orgId: oid(orgId), kind: OFFER, operationId }); return o ? this.toReceipt(o) : null; },
    async read({ orgId, receipt: rc }) {
      const s = await offerState({ orgId, id: rc.id }); if (!s) return { state: "MISSING", label: "Offer removed", detail: "The offer can't be found any more.", closed: true, ok: false }; const base = { predicted: s.places, actual: s.taken };
      if (s.status === "FILLED") return { ...base, state: "FILLED", label: "Shift filled", detail: `${plural(s.taken, "person", "people")} took it.`, closed: true, ok: true }; if (s.status === "EXPIRED") return { ...base, state: "EXPIRED", label: "Nobody took the shift in time", detail: `${s.taken} of ${plural(s.places, "place")} filled.`, closed: true, ok: false };
      if (s.status === "COVERED") return { ...base, state: "COVERED", label: "Filled another way", detail: "The rota was completed by hand.", closed: true, ok: true }; if (s.declined >= s.people) return { ...base, state: "DECLINED", label: "Everyone said no", detail: "Nobody who was asked can work then.", closed: true, ok: false, quietHours: 0 };
      return { ...base, state: "OFFERED", label: s.taken ? `${s.taken} of ${s.places} places taken` : "Waiting for an answer", detail: `Offered to ${plural(s.people, "person", "people")}${s.declined ? `, ${s.declined} said no` : ""}. The first to accept gets it.`, closed: false };
    },
    // the case is over: nobody should still be able to take the shift
    settled: ({ orgId, receipt: rc }) => closeOffer({ orgId, id: rc.id }),
  },
};

/** The records an action names must be this company's, and a message may only go to the address on that record. */
export async function checkRecords({ orgId, type, args: x }) {
  const { purchaseOrders, suppliers, invoices, crmContacts, salesOrders, departments } = await getOrgCollections(); const o = oid(orgId);
  if (type === "purchase.order" && !(await departments.findOne({ _id: oid(x.departmentId), orgId: o }, { projection: { _id: 1 } }))) return "That department doesn't exist in this company.";
  if (type === "purchase.send") { const po = await purchaseOrders.findOne({ _id: oid(x.orderId), orgId: o, deletedAt: null }); if (!po || sid(po.supplierId) !== x.supplierId) return "That purchase order doesn't exist in this company."; const s = await suppliers.findOne({ _id: po.supplierId, orgId: o }); if (address(s?.contactEmail || s?.email) !== x.to) return "That isn't the supplier's address."; }
  if (type === "invoice.remind") { const i = await invoices.findOne({ _id: oid(x.invoiceId), orgId: o, deletedAt: null }); if (!i || i.invoiceNumber !== x.invoiceNumber) return "That invoice doesn't exist in this company."; const p = i.contactId ? await crmContacts.findOne({ _id: i.contactId, orgId: o }) : null; if (address(p?.email) !== x.to) return "That isn't the customer's address."; }
  if (type === "bill.record") { const { getBookkeeperCollections } = await import("../bookkeeper/db.js"); const { bkDocuments } = await getBookkeeperCollections(); const d = await bkDocuments.findOne({ _id: oid(x.documentId), orgId: o }); const po = await purchaseOrders.findOne({ _id: oid(x.orderId), orgId: o, deletedAt: null }); if (!d || !po || sid(d.vendorId) !== sid(po.supplierId)) return "That bill and that order don't belong together."; }
  if (type === "order.start") { const s = await salesOrders.findOne({ _id: oid(x.orderId), orgId: o, deletedAt: null }, { projection: { orderNumber: 1 } }); if (!s || s.orderNumber !== x.orderNumber) return "That order doesn't exist in this company."; }
  if (type === "shift.offer") for (const e of x.to) if (!(await memberByEmail(orgId, e))) return "Someone the shift is offered to isn't an active member of this company.";
  return null;
}
