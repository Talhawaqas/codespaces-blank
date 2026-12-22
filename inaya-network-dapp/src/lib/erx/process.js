// src/lib/erx/process.js -- the whole buying process as ONE case: shortage, order, message to the supplier, delivery, stock, bill.
//
// Nothing is stored for it: every step is read from the record that proves it, so the case can't say something the records don't.
// `ask` is what the process waits for: an action a person can decide, or the reason it stopped (a step failed, a price changed, a
// limit was reached). Every person sees the steps they may see; the bill is shown to finance only.
import { getOrgCollections } from "../orgs.js";
import { canAccessDepartment, canManageOrg, canAccessFinance } from "../orgGates.js";
import { ccol, K, oid, sid, getErxSettings, workflowSettings } from "./store.js";
import { visibleTo, approveObjection } from "./engine.js";
import { getBookkeeperCollections } from "../bookkeeper/db.js";
import { computePoTotals } from "../purchase-order-totals.js";
import { poRef } from "./actions-work.js";
import { money, day, show, plural } from "./words.js";
import { zonedDateKey } from "../engagement/time.js";
import { companyZone } from "./policies.js";

const WAIT = ["OPEN", "REVIEW", "FAILED", "UNCERTAIN", "EXECUTING"]; const BUY = "procurement.shortfall";
const got = (po) => po.items.reduce((n, i) => n + (i.receivedQuantity || 0) * (i.unitsPerPurchaseUnit || 1), 0); const wanted = (po) => po.items.reduce((n, i) => n + i.quantity * (i.unitsPerPurchaseUnit || 1), 0);
const by = (p) => (p?.decision ? { by: p.decision.kind === "AUTOMATIC" ? `Rule ${p.intent?.policy || ""}`.trim() : p.decision.by, automatic: p.decision.kind === "AUTOMATIC", at: p.decision.at } : null);

export async function processes({ orgId, membership, limit = 40, now = new Date() }) {
  const c = await ccol(); const { purchaseOrders, suppliers, expenses } = await getOrgCollections(); const o = oid(orgId); const settings = await getErxSettings(orgId); const today = zonedDateKey(now, await companyZone(orgId)); const lean = { projection: { evidence: 0, history: 0, workings: 0, alternatives: 0 } };
  const orders = (await purchaseOrders.find({ orgId: o, deletedAt: null, "origin.source": "inaya-action", "origin.workflow": BUY }).sort({ createdAt: -1 }).limit(limit * 2).toArray()).filter((po) => canManageOrg(membership) || canAccessDepartment(membership, po.departmentId)).slice(0, limit); const ids = orders.map((po) => sid(po._id));
  const money_ = canAccessFinance(membership); const [starts, waiting, later, docs, bills, names] = await Promise.all([
    c.find({ orgId: o, kind: K.proposal, _id: { $in: orders.map((po) => oid(po.origin.actionId)).filter(Boolean) } }, lean).toArray(),
    c.find({ orgId: o, kind: K.proposal, workflow: BUY, xStatus: { $in: WAIT } }, lean).sort({ detectedAt: 1 }).limit(limit).toArray(),
    c.find({ orgId: o, kind: K.proposal, xStatus: { $in: [...WAIT, "TRACKING", "CLOSED"] }, $or: [{ workflow: { $in: ["procurement.order_send", "procurement.late_delivery"] }, caseKey: { $in: ids } }, { workflow: "bookkeeper.supplier_bill", "inputs.orderId": { $in: ids } }] }, lean).sort({ createdAt: 1 }).toArray(),
    money_ ? (await getBookkeeperCollections()).bkDocuments.find({ orgId: o, purchaseOrderId: { $in: orders.map((x) => x._id) } }, { projection: { purchaseOrderId: 1, postedExpenseId: 1, postedAt: 1, fields: 1 } }).toArray() : [],
    money_ ? expenses.find({ orgId: o, purchaseOrderId: { $in: orders.map((x) => x._id) }, deletedAt: null }, { projection: { purchaseOrderId: 1, status: 1, amount: 1, currency: 1 } }).toArray() : [],
    suppliers.find({ orgId: o, _id: { $in: orders.map((x) => x.supplierId) } }, { projection: { name: 1 } }).toArray()]);
  const nameOf = new Map(names.map((s) => [sid(s._id), s.name])); const startOf = new Map(starts.map((p) => [sid(p._id), p])); const last = (wf, id) => later.filter((p) => p.workflow === wf && (p.caseKey === id || p.inputs?.orderId === id)).at(-1);
  const askFor = (p) => { if (!p || !WAIT.includes(p.xStatus) || !visibleTo(membership, p)) return null; const no = approveObjection(membership, p, settings);
    return { actionId: sid(p._id), number: p.number, text: p.xStatus === "FAILED" ? `${p.title}: it didn't go through. ${p.error?.message || ""}`.trim() : p.xStatus === "UNCERTAIN" ? `${p.title}: the result is being checked.` : p.title, why: [...(p.waitingBecause || []), ...(p.missing || []).map((m) => m.text), ...(p.cautions || []).map((x) => x.text || String(x))], mine: !no, failed: ["FAILED", "UNCERTAIN"].includes(p.xStatus) }; };
  const stopped = !!settings.stop?.on; const off = (wf) => { const w = workflowSettings(settings, wf); return w.mode === "OFF" || w.paused; };

  const list = orders.map((po) => {
    const id = sid(po._id); const p = startOf.get(sid(po.origin.actionId)); const a = p?.command?.args || {}; const send = last("procurement.order_send", id), late = last("procurement.late_delivery", id), bill = last("bookkeeper.supplier_bill", id); const seller = nameOf.get(sid(po.supplierId)) || a.supplierName || "the supplier"; const total = money(computePoTotals(po).total, po.currency); const orderLink = { view: "procurement", section: "orders", id };
    const steps = []; const add = (key, label, state, detail, extra = {}) => steps.push({ key, label, state, detail, ...extra }); const dead = ["REJECTED", "CANCELLED"].includes(po.status); const sent = ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"].includes(po.status); const have = got(po), want = wanted(po); const full = po.status === "RECEIVED"; let ask = null;
    add("shortage", "Shortage found", "done", p?.inputs?.branch ? `${show(p.inputs.free)} left at ${p.inputs.branch}` : "Stock would have run out", { at: p?.detectedAt || po.createdAt });
    add("order", "Order written and approved", dead ? "stopped" : sent || po.status === "APPROVED" ? "done" : "waiting", dead ? `The order was ${po.status.toLowerCase()}.` : `${poRef(id)}, ${total} with ${seller}${["DRAFT", "PENDING_APPROVAL"].includes(po.status) ? ". Someone who may approve orders of this size has to say yes." : ""}`, { ...by(p), link: orderLink });
    if (["DRAFT", "PENDING_APPROVAL"].includes(po.status)) ask = { text: `${poRef(id)} waits for approval`, link: orderLink, why: ["The amount is above what the first approver may decide alone."], mine: canManageOrg(membership), failed: false };
    const mail = po.supplierMail?.state; add("send", "Supplier has the order", dead ? "skipped" : sent ? "done" : po.status === "APPROVED" ? "waiting" : "next", sent ? (mail === "SENT" ? `Emailed to ${seller}` : mail === "DEMO" ? "Demo address: no email left Inaya" : "Marked as ordered by a person") : dead ? "Not needed" : "Not sent yet", { ...(sent ? by(send) || {} : {}), link: orderLink });
    if (po.status === "APPROVED") ask = askFor(send) || (off("procurement.order_send") ? { text: `Send ${poRef(id)} to ${seller}`, link: orderLink, why: ["\"Approved order to the supplier\" is switched off or paused, so ERX doesn't prepare the email."], mine: true, failed: false } : null);
    const due = po.expectedDeliveryDate ? String(po.expectedDeliveryDate).slice(0, 10) : null; const isLate = sent && !full && due && due < today; add("delivery", "Goods delivered", dead ? "skipped" : full ? "done" : isLate ? "stopped" : sent ? "waiting" : "next", full ? "Everything arrived" : dead ? "Not needed" : have > 0 ? `${show(have)} of ${show(want)} arrived` : isLate ? `Expected ${day(due)}, nothing received` : due ? `Expected ${day(due)}` : "No date yet", { link: orderLink });
    if (sent && !full) ask = askFor(late) || (isLate ? { text: `${poRef(id)} is late. Ask ${seller} for a new date.`, link: orderLink, why: [], mine: true, failed: false } : null);
    add("stock", "Stock updated", dead ? "skipped" : full ? "done" : have > 0 ? "waiting" : "next", have > 0 ? `${show(have)} of ${show(want)} counted in${a.warehouseName ? ` at ${a.warehouseName}` : ""}` : dead ? "Not needed" : "When the goods are received", have > 0 ? { link: { view: "inventory", section: "stock" } } : {});
    if (money_) {
      const doc = docs.find((d) => sid(d.purchaseOrderId) === id); const exp = bills.find((e) => sid(e.purchaseOrderId) === id); const open = askFor(bill); const wrong = open && bill.command?.type !== "bill.record"; const link = doc?.postedExpenseId ? { view: "finance", section: "expenses", id: sid(doc.postedExpenseId) } : bill ? { view: "bookkeeper", section: "documents", id: bill.caseKey } : null;
      add("bill", "Bill agrees and is recorded", dead ? "skipped" : exp && exp.status !== "CANCELLED" && exp.status !== "REJECTED" ? "done" : wrong ? "stopped" : open || full ? "waiting" : "next", exp ? `${money(exp.amount, exp.currency)}, ${{ DRAFT: "draft expense", PENDING_APPROVAL: "waits for approval in Finance", APPROVED: "approved in Finance", REJECTED: "rejected in Finance", CANCELLED: "cancelled" }[exp.status] || exp.status.toLowerCase()}` : wrong ? "It doesn't agree with the order" : open ? "It agrees. Ready to be recorded" : dead ? "Not needed" : "No bill yet", { ...(exp ? by(bill) || {} : {}), ...(link ? { link } : {}) }); if (open && (!ask || wrong)) ask = open;
    } else add("bill", "Bill checked by finance", dead ? "skipped" : "private", "Only finance sees this step");
    const billDone = steps.at(-1).state === "done"; const finished = full && (billDone || !money_); const state = dead ? "ENDED" : finished ? "FINISHED" : ask?.failed || steps.some((s) => s.state === "stopped") ? "STOPPED" : ask ? "ASKS" : "RUNNING";
    return { id, title: a.productName ? `${a.productName}${a.warehouseName ? ` for ${a.warehouseName}` : ""}` : poRef(id), number: poRef(id), state, steps, ask: stopped && ask ? { ...ask, why: ["ERX is stopped for the whole company.", ...ask.why] } : ask, startedAt: p?.detectedAt || po.createdAt, updatedAt: po.updatedAt };
  });
  const known = new Set(orders.map((po) => sid(po.origin.actionId))); // a case that is still at its first decision has no order yet
  for (const p of waiting) if (!known.has(sid(p._id)) && visibleTo(membership, p)) list.push({ id: sid(p._id), title: p.title.replace(/^Buy /, ""), number: p.number, state: ["FAILED", "UNCERTAIN"].includes(p.xStatus) ? "STOPPED" : "ASKS", startedAt: p.detectedAt, updatedAt: p.updatedAt, ask: askFor(p), steps: [{ key: "shortage", label: "Shortage found", state: "done", detail: p.inputs?.branch ? `${show(p.inputs.free)} left at ${p.inputs.branch}` : "", at: p.detectedAt }, { key: "order", label: "Order written and approved", state: "waiting", detail: p.command ? "Ready for a decision" : "Some information is missing" }, ...[["send", "Supplier has the order"], ["delivery", "Goods delivered"], ["stock", "Stock updated"], ["bill", money_ ? "Bill agrees and is recorded" : "Bill checked by finance"]].map(([key, label]) => ({ key, label, state: "next", detail: "" }))] });
  const RANK = { STOPPED: 0, ASKS: 1, RUNNING: 2, FINISHED: 3, ENDED: 4 }; list.sort((a, b) => RANK[a.state] - RANK[b.state] || (a.updatedAt < b.updatedAt ? 1 : -1)); const n = (s) => list.filter((x) => x.state === s).length;
  return { cases: list.slice(0, limit), counts: { stopped: n("STOPPED"), asks: n("ASKS"), running: n("RUNNING"), finished: n("FINISHED") }, summary: list.length ? `${plural(list.length, "purchase")} followed from the shortage to the bill.` : null, stopped, steps: [[BUY, "Write the order"], ["procurement.order_send", "Send it to the supplier"], ["procurement.late_delivery", "Watch the delivery"], ["bookkeeper.supplier_bill", "Check the bill"]].map(([key, label]) => ({ key, label, mode: workflowSettings(settings, key).mode, paused: !!workflowSettings(settings, key).paused })) };
}
