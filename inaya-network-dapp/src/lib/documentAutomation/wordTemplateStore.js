// src/lib/documentAutomation/wordTemplateStore.js -- keeps a company's own Word templates (one for invoices, one for purchase orders)
// and fills them from a real record. Kept in calendar_records, one row per company and type. Reading the record goes through the same
// loader as every generated document, so the amounts and the access rules are the same.

import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { getOrgCollections, toObjectId, canManageOrg } from "../orgs.js";
import { logOrgActivity } from "../org-activity-log.js";
import { prepare } from "./pipeline.js";
import { getDocumentType } from "./documentTypes.js";
import { formatMoney, formatDate, formatNumber } from "./i18n.js";
import { invoiceFigures, invoicePaid } from "../invoiceFigures.js";
import { computePoTotals } from "../purchase-order-totals.js";
import { WORD_TYPES, MAX_WORD_BYTES, checkWordTemplate, fillWordTemplate, wordFields } from "./wordTemplate.js";

const KIND = "word_template";
const col = async () => (await getOrgCollections()).db.collection("calendar_records");
const idFor = (orgId, type) => new ObjectId(createHash("sha256").update(`${KIND}:${orgId}:${type}`).digest("hex").slice(0, 24));
const fail = (error, status = 400) => ({ error, status });
const view = (t) => ({ documentType: t.documentType, filename: t.filename, sizeBytes: t.sizeBytes, updatedAt: t.updatedAt, updatedBy: t.updatedBy });

export async function listWordTemplates({ orgId }) {
  const rows = await (await col()).find({ _id: { $in: Object.keys(WORD_TYPES).map((t) => idFor(orgId, t)) }, orgId: toObjectId(orgId), kind: KIND }, { projection: { data: 0 } }).toArray();
  const by = new Map(rows.map((r) => [r.documentType, view(r)]));
  return { types: Object.entries(WORD_TYPES).map(([id, label]) => ({ id, label, template: by.get(id) || null, fields: wordFields(id) })) };
}

export async function saveWordTemplate({ orgId, documentType, filename, dataBase64, membership, actorEmail }) {
  if (!canManageOrg(membership)) return fail("Only an owner or admin can change templates.", 403);
  if (!WORD_TYPES[documentType]) return fail("Choose Invoice or Purchase order.");
  if (typeof dataBase64 !== "string" || dataBase64.length > MAX_WORD_BYTES * 1.4) return fail("The file is larger than 1 MB. Make the pictures in it smaller and try again.", 413);
  const buffer = Buffer.from(dataBase64, "base64"); const ok = await checkWordTemplate(buffer, documentType); if (ok.error) return fail(ok.error);
  const now = new Date().toISOString(); const _id = idFor(orgId, documentType);
  const name = (String(filename || "").replace(/[\u0000-\u001F\\/]/g, "").trim().slice(0, 120) || "template.docx").replace(/(\.docx)?$/i, ".docx");
  const row = { orgId: toObjectId(orgId), kind: KIND, documentType, filename: name, sizeBytes: buffer.length, fields: ok.fields, data: buffer, updatedAt: now, updatedBy: actorEmail };
  await (await col()).updateOne({ _id }, { $set: row, $setOnInsert: { createdAt: now } }, { upsert: true });
  await logOrgActivity({ orgId, recordType: "DOCUMENT_SETTINGS", recordId: toObjectId(orgId), actorEmail, action: "WORD_TEMPLATE_SAVED", newState: documentType, metadata: { filename: name, sizeBytes: buffer.length } });
  return { template: view(row) };
}

export async function removeWordTemplate({ orgId, documentType, membership, actorEmail }) {
  if (!canManageOrg(membership)) return fail("Only an owner or admin can change templates.", 403);
  if (!WORD_TYPES[documentType]) return fail("Choose Invoice or Purchase order.");
  const r = await (await col()).deleteOne({ _id: idFor(orgId, documentType), orgId: toObjectId(orgId), kind: KIND }); if (!r.deletedCount) return fail("There is no template to remove.", 404);
  await logOrgActivity({ orgId, recordType: "DOCUMENT_SETTINGS", recordId: toObjectId(orgId), actorEmail, action: "WORD_TEMPLATE_REMOVED", previousState: documentType });
  return { ok: true };
}

export async function readWordTemplate({ orgId, documentType }) {
  const t = WORD_TYPES[documentType] ? await (await col()).findOne({ _id: idFor(orgId, documentType), orgId: toObjectId(orgId), kind: KIND }) : null;
  return t ? { filename: t.filename, buffer: Buffer.from(t.data.buffer || t.data) } : fail("There is no template for this yet.", 404);
}

/** The values a file's fields stand for. Pure apart from the payments already received on an invoice. */
async function valuesFor({ orgId, documentType, prep }) {
  const { adapted, calc, locale } = prep; const { doc, party } = adapted.view; const org = adapted.org; const cur = calc.currency; const po = documentType === "purchase_order"; const src = po ? adapted.context.po : adapted.context.invoice;
  const t = po ? computePoTotals(src) : null; const fig = po ? { lines: calc.lineItems, subtotal: t.subtotal, discount: 0, tax: t.taxAmount, shipping: t.shippingCost, fees: 0, total: t.total } : invoiceFigures(src, org.defaultTaxPercent);
  const money = (n) => formatMoney(Number(n) || 0, cur, locale, "code"); const some = (n) => (Number(n) ? money(n) : ""); const day = (d) => (d ? formatDate(d, locale) : "");
  const who = po ? "supplier" : "customer"; const v = {
    "company.name": org.legalName || org.name, "company.address": (org.addressLines || []).join("\n"), "company.email": org.email, "company.phone": org.phone, "company.taxId": org.taxId, "company.website": org.website,
    date: day(po ? src.createdAt : doc.issueDate), currency: cur, notes: doc.notes, terms: doc.terms, subtotal: money(fig.subtotal), discount: some(fig.discount), tax: money(fig.tax), shipping: money(fig.shipping), fees: some(fig.fees || fig.other), total: money(fig.total),
    [`${who}.name`]: party.name, [`${who}.email`]: party.email, [`${who}.phone`]: party.phone,
  };
  if (po) Object.assign(v, { number: `PO-${String(adapted.sourceRecordId).slice(-8).toUpperCase()}`, deliveryDate: day(src.expectedDeliveryDate) });
  else {
    const { paid, due } = await invoicePaid(orgId, src);
    Object.assign(v, { number: src.invoiceNumber, dueDate: day(doc.dueDate), poNumber: doc.poNumber, paymentTerms: doc.paymentTerms, paymentDetails: org.paymentDetails, paid: some(paid), due: due === null ? "" : money(due), "customer.company": party.company === party.name ? "" : party.company, "customer.address": (party.addressLines || []).join("\n"), "customer.deliveryAddress": ((party.shipToLines || []).length ? party.shipToLines : party.addressLines || []).join("\n"), "customer.taxId": party.taxId });
  }
  const values = Object.fromEntries(wordFields(documentType).filter(([k]) => !k.startsWith("item.")).map(([k]) => [k, v[k] == null ? "" : String(v[k])]));
  const items = fig.lines.map((l, i) => ({ "item.no": String(i + 1), "item.name": l.description, "item.code": l.sku || "", "item.quantity": formatNumber(l.quantity, locale), "item.price": money(l.unitPrice), ...(po ? {} : { "item.tax": l.taxRate === null ? "" : `${formatNumber(l.taxRate, locale)}%` }), "item.total": money(l.lineNet) }));
  return { values, items };
}

/** One record in the company's own design. */
export async function fillFromRecord({ orgId, documentType, sourceId, membership, email }) {
  const def = WORD_TYPES[documentType] && getDocumentType(documentType); if (!def) return fail("Choose Invoice or Purchase order.");
  if (!def.canGenerate(membership)) return fail("You don't have permission to do that.", 403);
  const t = await readWordTemplate({ orgId, documentType }); if (t.error) return t;
  const prep = await prepare({ orgId, documentType, sourceId, membership, email }); if (prep.error) return prep;
  const data = await valuesFor({ orgId, documentType, prep }); const r = await fillWordTemplate(t.buffer, data); if (r.error) return fail(r.error);
  return { filename: `${data.values.number.replace(/[^A-Za-z0-9._-]/g, "_")}.docx`, buffer: r.buffer };
}
