// src/lib/erp/docs.js -- ERP completion SOW: the two papers every module makes, always as drafts that Finance sends or approves:
// a customer invoice and a supplier bill (expense). Same totals engine and same numbering as Finance. `key` makes a repeat
// return the first one.
import { getOrgCollections, oid, sid, fail, nowIso, fixedId, r2, today, addDays } from "./kit.js";
import { validateInvoiceLines, computeInvoiceTotals } from "../documentAutomation/invoiceTerms.js";
import { getDocumentSettings } from "../documentAutomation/settings.js";
import { autoInvoiceNumber } from "../invoiceNumber.js";

export async function draftInvoice(ctx, { key, departmentId, contactId, currency = "USD", lines, notes = null, reference = null, dueDays = null }) {
  const c = await getOrgCollections(); const org = oid(ctx.orgId); const _id = fixedId(ctx.orgId, "invoice", key); const old = await c.invoices.findOne({ _id, orgId: org }); if (old) return { invoice: old, duplicate: true };
  const contact = await c.crmContacts.findOne({ _id: oid(contactId), orgId: org, deletedAt: null }); if (!contact) return fail("Choose the customer first.", 409); const dep = departmentId ? await c.departments.findOne({ _id: oid(departmentId), orgId: org }) : await c.departments.findOne({ orgId: org }); if (!dep) return fail("Choose a department first.", 409);
  const v = validateInvoiceLines(lines); if (v.error) return fail(v.error); let t; try { const s = await getDocumentSettings(ctx.orgId); t = computeInvoiceTotals({ lineItems: v.lineItems, currency, terms: {}, orgDefaultTaxPercent: s.billingProfile.defaultTaxPercent }); } catch (e) { return fail(`Cannot total the invoice: ${e.message}`); }
  const days = dueDays ?? Number.parseInt(String(contact.paymentTerms || "").replace(/\D/g, ""), 10); const now = nowIso();
  const doc = { _id, orgId: org, departmentId: dep._id, contactId: contact._id, invoiceNumber: autoInvoiceNumber(), issueDate: now, dueDate: addDays(today(), Number.isFinite(days) && days > 0 ? days : 30), lineItems: v.lineItems, subtotal: t.subtotal, total: t.total, taxTotal: t.taxTotal, currency, status: "DRAFT", notes, reference, createdByEmail: ctx.actorEmail || "system", createdAt: now, updatedAt: now, deletedAt: null };
  try { await c.invoices.insertOne(doc); } catch (e) { if (e?.code !== 11000) throw e; return { invoice: await c.invoices.findOne({ _id, orgId: org }), duplicate: true }; } return { invoice: doc };
}
export async function draftExpense(ctx, { key, departmentId, vendor, category, amount, currency = "USD", description = null, date = null, supplierId = null }) {
  const c = await getOrgCollections(); const org = oid(ctx.orgId); const _id = fixedId(ctx.orgId, "expense", key); const old = await c.expenses.findOne({ _id, orgId: org }); if (old) return { expense: old, duplicate: true };
  const dep = departmentId ? await c.departments.findOne({ _id: oid(departmentId), orgId: org }) : await c.departments.findOne({ orgId: org }); if (!dep) return fail("Choose a department first.", 409); if (!(amount > 0)) return fail("The amount must be above zero."); const now = nowIso();
  const doc = { _id, orgId: org, departmentId: dep._id, vendor, category, amount: r2(amount), currency, expenseDate: date || now, description, status: "DRAFT", ...(supplierId ? { supplierId: oid(supplierId) } : {}), createdByEmail: ctx.actorEmail || "system", createdAt: now, updatedAt: now, deletedAt: null };
  try { await c.expenses.insertOne(doc); } catch (e) { if (e?.code !== 11000) throw e; return { expense: await c.expenses.findOne({ _id, orgId: org }), duplicate: true }; } return { expense: doc };
}
export const madeInvoice = (r) => ({ id: sid(r.invoice._id), number: r.invoice.invoiceNumber, total: r.invoice.total, currency: r.invoice.currency });
