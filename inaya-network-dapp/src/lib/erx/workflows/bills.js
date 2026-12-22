// src/lib/erx/workflows/bills.js -- a supplier's bill against the order and the delivery (the last step of the buying process).
//   bookkeeper.supplier_bill   order, delivery and bill agree  -> the bill is recorded as a DRAFT expense, once
//                              anything differs (price, quantity, not delivered, billed twice) -> it stops and one task asks why
// The expense still needs its own approval in Finance and nobody is paid here.
import { canAccessFinance, canPrepareFinance, canManageOrg, canAccessDepartment } from "../../orgGates.js";
import { getOrgCollections } from "../../orgs.js";
import { getBookkeeperCollections } from "../../bookkeeper/db.js";
import { threeWayMatch } from "../../bookkeeper/match.js";
import { poRef } from "../actions-work.js";
import { watch, sid, oid, clean } from "./build.js";
import { money, plural } from "../words.js";

const OPEN = ["EXTRACTED", "PROCESSED", "NEEDS_REVIEW"];
const sees = (m, p) => canAccessFinance(m) && (canManageOrg(m) || !p.departmentId || canAccessDepartment(m, p.departmentId));
/** What finance reads instead of a table of checks: only what differs. */
export const differences = (checks) => checks.filter((k) => k.ok === false).map((k) => clean(k.detail, 200));

export const supplierBill = watch({
  key: "bookkeeper.supplier_bill", module: "bookkeeper", modules: ["bookkeeper", "finance", "procurement"], label: "Supplier bill against the order", entitlement: "inventory", owner: "Finance", recordType: "SUPPLIER_BILL", action: "bill.record", rule: "supplier-bill-v1", sensitive: true, recheckHours: 72,
  about: "Compares a supplier's bill with the order and with what was delivered. When all three agree, it prepares the expense. When a price or a quantity differs, it stops and asks.", trigger: "A bill from a supplier you order from was read by the AI Bookkeeper",
  audience: canAccessFinance, approver: canPrepareFinance, sees, decides: sees, done: "The bill is recorded, or the difference is settled", nothing: "The bill isn't recorded and nobody is paid.", leave: "The bill stays in the AI Bookkeeper",
  from: async (x) => ({ c: (await getBookkeeperCollections()).bkDocuments, q: { orgId: x.o, documentType: "SUPPLIER_INVOICE", vendorId: { $type: "objectId" }, postedExpenseId: null, status: { $in: OPEN } } }),
  prepare: async (rows, x) => {
    const { suppliers, purchaseOrders } = await getOrgCollections(); const { bkDocuments } = await getBookkeeperCollections(); const out = new Map(); const ids = [...new Map(rows.map((r) => [sid(r.vendorId), r.vendorId])).values()];
    const names = new Map((await suppliers.find({ orgId: x.o, _id: { $in: ids } }, { projection: { name: 1 } }).toArray()).map((s) => [sid(s._id), s.name])); const buying = new Set((await purchaseOrders.distinct("supplierId", { orgId: x.o, supplierId: { $in: ids }, deletedAt: null, status: { $in: ["APPROVED", "ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"] } })).map(sid));
    for (const r of rows) { if (!buying.has(sid(r.vendorId))) continue; const m = await threeWayMatch({ orgId: x.orgId, doc: r }); const po = m.purchaseOrderId ? await purchaseOrders.findOne({ _id: oid(m.purchaseOrderId), orgId: x.o }) : null;
      const earlier = po ? await bkDocuments.findOne({ orgId: x.o, _id: { $ne: r._id }, purchaseOrderId: po._id, postedExpenseId: { $ne: null } }, { projection: { fields: 1, filename: 1 } }) : null; out.set(sid(r._id), { m, po, earlier, supplier: names.get(sid(r.vendorId)) || "the supplier" }); }
    return out;
  },
  each: (r, x, all) => {
    const y = all.get(sid(r._id)); if (!y) return null; const { m, po, earlier, supplier } = y; const total = r.fields?.total?.value; const currency = r.fields?.currency?.value || po?.currency || "USD"; const no = clean(r.fields?.invoiceNumber?.value || "", 80); const ref = po ? poRef(po._id) : null; const sum = total > 0 ? money(total, currency) : "an unread amount"; const bill = no ? `bill ${no}` : "a bill";
    const wrong = differences(m.checks); if (earlier) wrong.unshift(`${ref} was already billed${earlier.fields?.invoiceNumber?.value ? ` with ${clean(earlier.fields.invoiceNumber.value, 80)}` : ""}.`); if (po && po.currency && r.fields?.currency?.value && po.currency !== currency) wrong.unshift(`The order is in ${po.currency}, the bill in ${currency}.`); if (r.duplicateOf) wrong.unshift("The same bill was already received."); if (r.status === "NEEDS_REVIEW" && !r.humanVerified) wrong.push("The bill couldn't be read with certainty. Check it in the AI Bookkeeper."); if (!(total > 0)) wrong.push("The total couldn't be read.");
    const link = { view: "bookkeeper", section: "documents", id: sid(r._id) }; const base = { dept: r.departmentId || po?.departmentId, at: r.createdAt, label: `${no ? `Bill ${no}` : "Bill"} from ${supplier}`, link, inputs: { orderId: po ? sid(po._id) : null, documentId: sid(r._id) }, facts: [["Bill", sum, `${supplier}${no ? `, ${no}` : ""}`], ...(ref ? [["Order", ref, po.status.toLowerCase().replace(/_/g, " ")]] : []), ...m.checks.filter((k) => k.ok !== null).slice(0, 8).map((k) => [k.ok ? "Agrees" : "Differs", clean(k.detail, 160)])], material: { status: m.status, wrong, total: total ?? null, order: po ? sid(po._id) : null } };
    if (wrong.length || m.status !== "MATCHED") { const list = wrong.length ? wrong : ["Not everything on the bill could be compared."]; return { ...base, priority: "HIGH", title: `The ${bill.replace(/^a /, "")} from ${supplier} doesn't agree with the order`, summary: list.slice(0, 3).join(" "), now: `${sum} billed, not recorded`, task: { title: `Settle ${bill} from ${supplier}`, description: `${list.join(" ")} Ask the supplier, correct the order or reject the bill. Nothing is recorded until it agrees.`, due: 2, priority: "HIGH" } }; }
    return { ...base, priority: "MEDIUM", title: `Record ${bill} from ${supplier}`, summary: `${sum}. It agrees with ${ref} and with what was received.`, command: { type: "bill.record", args: { documentId: sid(r._id), orderId: sid(po._id), orderRef: ref, ...(no ? { invoiceNumber: no } : {}), supplierName: supplier, amount: total, currency } },
      preview: { before: [`${sum} billed for ${ref}, not recorded`], after: ["One draft expense, linked to the order", "It still needs its own approval in Finance", "Nobody is paid"] }, expected: "The bill becomes a draft expense. Approving and paying it stay separate steps for a person.",
      alternatives: [{ key: "record", chosen: true, label: "Record the bill", detail: plural(m.checks.filter((k) => k.ok).length, "check") + " passed" }, { key: "leave", label: "Leave it", detail: "It stays in the AI Bookkeeper" }] };
  },
});
