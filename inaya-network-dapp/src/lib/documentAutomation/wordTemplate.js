// src/lib/documentAutomation/wordTemplate.js
//
// A company's own Word file as the design of its invoices and purchase orders. The file holds fields in double curly brackets, such
// as {{customer.name}}; Inaya puts the record's details in their place and gives the finished Word file back. Nothing in the file is
// ever run: only text is replaced. Files with macros, embedded objects or links that load something from outside are refused.
// A table row that holds {{item...}} fields is repeated once for every line of the record.

import JSZip from "jszip";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { inspectZip } from "../governance/uploads.js";

export const WORD_TYPES = { invoice: "Invoice", purchase_order: "Purchase order" };
export const MAX_WORD_BYTES = 1024 * 1024;
export const WORD_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const PARTY = { invoice: "customer", purchase_order: "supplier" };
const PART_RE = /^word\/(document|header\d*|footer\d*)\.xml$/;
const FIELD_RE = /\{\{\s*([A-Za-z][A-Za-z0-9.]*)\s*\}\}/g;

/** Every field a file may use: [name, what it holds]. */
export function wordFields(documentType) {
  const who = PARTY[documentType]; const po = documentType === "purchase_order";
  return [
    ["company.name", "Your company's legal name"], ["company.address", "Your address"], ["company.email", "Your billing email"], ["company.phone", "Your phone"], ["company.taxId", "Your tax ID"], ["company.website", "Your website"],
    ["number", po ? "Order number" : "Invoice number"], ["date", po ? "Order date" : "Invoice date"], ...(po ? [["deliveryDate", "Expected delivery date"]] : [["dueDate", "Due date"], ["poNumber", "The customer's order number"], ["paymentTerms", "Payment terms"], ["paymentDetails", "How to pay you"]]),
    ["currency", "Currency"], ...(po ? [] : [["notes", "Notes"]]), ["terms", "Terms and conditions"],
    [`${who}.name`, po ? "Supplier's name" : "Customer's name"], ...(po ? [] : [["customer.company", "Customer's company"], ["customer.address", "Customer's billing address"], ["customer.deliveryAddress", "Customer's delivery address"], ["customer.taxId", "Customer's tax ID"]]), [`${who}.email`, "Email"], [`${who}.phone`, "Phone"],
    ["item.no", "Line number"], ["item.name", "What was sold or ordered"], ["item.code", "Product code"], ["item.quantity", "Quantity"], ["item.price", "Price of one"], ...(po ? [] : [["item.tax", "Tax on the line"]]), ["item.total", "Line total"],
    ["subtotal", "Total before tax"], ...(po ? [] : [["discount", "Discount"]]), ["tax", "Tax"], ["shipping", "Shipping"], ...(po ? [] : [["fees", "Fees"]]), ["total", "Total"], ...(po ? [] : [["paid", "Already paid"], ["due", "Still to pay"]]),
  ];
}

const kids = (node, tag) => Array.from(node.getElementsByTagNameNS(W, tag));
const up = (node, tag) => { let n = node.parentNode; while (n) { if (n.namespaceURI === W && n.localName === tag) return n; n = n.parentNode; } return null; };
const ownTexts = (p) => kids(p, "t").filter((t) => up(t, "p") === p);
const textOf = (p) => ownTexts(p).map((t) => t.textContent).join("");
function parse(xml) { if (/<!DOCTYPE/i.test(xml)) throw new Error("doctype"); const bad = []; const d = new DOMParser({ errorHandler: { warning: () => {}, error: (m) => bad.push(m), fatalError: (m) => bad.push(m) } }).parseFromString(xml, "text/xml"); if (bad.length || !d?.documentElement) throw new Error("xml"); return d; }

async function open(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) return { error: "This isn't a Word file. Save your template as .docx in Word and upload it again." };
  if (buffer.length > MAX_WORD_BYTES) return { error: "The file is larger than 1 MB. Make the pictures in it smaller and try again." };
  const z = inspectZip(buffer, { maxDepth: 1, maxEntries: 500, maxExpanded: 20 * 1024 * 1024 });
  if (z.issues.some((i) => i !== "TOO_DEEP") || z.encrypted) return { error: "This Word file can't be read. Save it again in Word without a password, and try once more." };
  try {
    const zip = await JSZip.loadAsync(buffer); const names = Object.keys(zip.files);
    if (!zip.file("word/document.xml") || !zip.file("[Content_Types].xml")) return { error: "This isn't a Word file. Save your template as .docx in Word and upload it again." };
    const types = await zip.file("[Content_Types].xml").async("string");
    if (/macroEnabled|vbaProject/i.test(types) || names.some((n) => /vbaProject|activeX|embeddings\//i.test(n))) return { error: "The file has a macro or an embedded object in it. Remove it in Word, save as .docx and try again." };
    for (const n of names.filter((x) => x.endsWith(".rels"))) for (const r of (await zip.file(n).async("string")).match(/<Relationship\b[^>]*>/g) || []) if (/TargetMode\s*=\s*["']External/i.test(r) && !/relationships\/hyperlink["']/i.test(r)) return { error: "The file loads a picture or a template from outside. Put the picture inside the file instead, and try again." };
    const parts = {}; for (const n of names.filter((x) => PART_RE.test(x))) parts[n] = parse(await zip.file(n).async("string"));
    return { zip, parts };
  } catch { return { error: "This Word file can't be read. Open it in Word, save it again as .docx and try once more." }; }
}

/** Checks a file before it is kept. Returns { fields } or { error }. */
export async function checkWordTemplate(buffer, documentType) {
  if (!WORD_TYPES[documentType]) return { error: "Choose Invoice or Purchase order." };
  const o = await open(buffer); if (o.error) return o; const known = new Set(wordFields(documentType).map(([k]) => k)); const used = new Set(); const unknown = new Set(); let loose = false;
  for (const doc of Object.values(o.parts)) for (const p of kids(doc, "p")) {
    const t = textOf(p); for (const m of t.matchAll(FIELD_RE)) { used.add(m[1]); if (!known.has(m[1])) unknown.add(m[1]); if (m[1].startsWith("item.") && !up(p, "tr")) loose = true; }
    const rest = t.replace(FIELD_RE, ""); if (rest.includes("{{") || rest.includes("}}")) unknown.add(t.trim().slice(0, 60));
  }
  if (unknown.size) return { error: `We don't know these fields: ${[...unknown].slice(0, 8).join(", ")}. Check the spelling against the list of fields.` };
  if (!used.size) return { error: "The file has no fields in it. Add fields such as {{number}} and {{total}} where the details should go." };
  if (loose) return { error: "Put the {{item...}} fields in one row of a table. Inaya repeats that row for every line." };
  return { fields: [...used] };
}

function write(doc, t, text) {
  const lines = String(text).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "").split(/\r?\n/); t.textContent = lines[0]; t.setAttribute("xml:space", "preserve"); let at = t;
  for (const line of lines.slice(1)) { const br = doc.createElementNS(W, "w:br"); const next = doc.createElementNS(W, "w:t"); next.setAttribute("xml:space", "preserve"); next.textContent = line; at.parentNode.insertBefore(br, at.nextSibling); br.parentNode.insertBefore(next, br.nextSibling); at = next; }
}
/** Word often cuts a field into pieces, so the words of a paragraph are read together and each value goes where its field began. */
function fillParagraph(doc, p, values) {
  const ts = ownTexts(p); const all = ts.map((t) => t.textContent); const whole = all.join(""); const found = [...whole.matchAll(FIELD_RE)].filter((m) => m[1] in values); if (!found.length) return;
  const starts = []; all.reduce((n, s) => { starts.push(n); return n + s.length; }, 0);
  for (const m of found.reverse()) {
    const from = m.index; const to = from + m[0].length; let put = false;
    for (let i = 0; i < ts.length; i++) { const a = Math.max(from, starts[i]); const b = Math.min(to, starts[i] + all[i].length); if (a >= b) continue; const cut = a - starts[i]; const end = b - starts[i]; all[i] = all[i].slice(0, cut) + (put ? "" : values[m[1]] ?? "") + all[i].slice(end); put = true; }
  }
  ts.forEach((t, i) => write(doc, t, all[i]));
}

/** The finished Word file: one value for each field, and one table row for each item. */
/** A line such as "Discount: {{discount}}" is left out when none of its fields has a value, so no label stands alone. */
function emptyLine(p, values) {
  const names = [...textOf(p).matchAll(FIELD_RE)].map((m) => m[1]); if (!names.length || names.some((n) => String(values[n] ?? "").trim())) return false;
  const beside = (n) => n && n.nodeType === 1 && n.localName === "p"; let prev = p.previousSibling; while (prev && prev.nodeType !== 1) prev = prev.previousSibling; let next = p.nextSibling; while (next && next.nodeType !== 1) next = next.nextSibling;
  return !["sectPr", "drawing", "pict"].some((t) => kids(p, t).length) && (beside(prev) || beside(next)); // a table cell must keep its last paragraph
}

export async function fillWordTemplate(buffer, { values, items }) {
  const o = await open(buffer); if (o.error) return o;
  for (const [name, doc] of Object.entries(o.parts)) {
    const rows = kids(doc, "tr").filter((tr) => kids(tr, "p").some((p) => up(p, "tr") === tr && /\{\{\s*item\./.test(textOf(p))));
    for (const tr of rows) { for (const item of items) { const copy = tr.cloneNode(true); tr.parentNode.insertBefore(copy, tr); for (const p of kids(copy, "p")) fillParagraph(doc, p, item); } tr.parentNode.removeChild(tr); }
    for (const p of kids(doc, "p")) { if (emptyLine(p, values)) p.parentNode.removeChild(p); else fillParagraph(doc, p, values); }
    o.zip.file(name, new XMLSerializer().serializeToString(doc));
  }
  return { buffer: await o.zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }) };
}

// ---------------------------------------------------------------------------------------------------- a file to start from
const x = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const run = (t, { b = false, size = 20 } = {}) => `<w:r><w:rPr>${b ? "<w:b/>" : ""}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${x(t)}</w:t></w:r>`;
const para = (t, o = {}) => `<w:p><w:pPr><w:spacing w:after="${o.after ?? 60}"/>${o.right ? '<w:jc w:val="right"/>' : ""}</w:pPr>${run(t, o)}</w:p>`;
const cell = (w, t, o = {}) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${para(t, o)}</w:tc>`;
const borders = `<w:tblBorders>${["top", "bottom", "insideH"].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`).join("")}</w:tblBorders>`;

/** A plain example file with the fields already in place, for companies that don't have their own design ready. */
export async function starterWordTemplate(documentType) {
  const po = documentType === "purchase_order"; const who = PARTY[documentType];
  const cols = po ? [[4400, "Description", "{{item.name}}"], [1400, "Quantity", "{{item.quantity}}"], [1800, "Price", "{{item.price}}"], [2000, "Total", "{{item.total}}"]] : [[3600, "Description", "{{item.name}}"], [1200, "Quantity", "{{item.quantity}}"], [1700, "Price", "{{item.price}}"], [1400, "Tax", "{{item.tax}}"], [1700, "Total", "{{item.total}}"]];
  const row = (i, o) => `<w:tr>${cols.map((c, n) => cell(c[0], c[i], { ...o, right: n > 0 })).join("")}</w:tr>`;
  const body = [
    para("{{company.name}}", { b: true, size: 32 }), para("{{company.address}}"), para("Tax ID: {{company.taxId}}", { after: 240 }),
    para(`${WORD_TYPES[documentType]} {{number}}`, { b: true, size: 28 }), para(po ? "Date: {{date}}    Expected delivery: {{deliveryDate}}" : "Date: {{date}}    Due: {{dueDate}}", { after: 240 }),
    para(po ? "Supplier" : "Bill to", { b: true }), para(`{{${who}.name}}`, { b: true }), ...(po ? [] : [para("{{customer.company}}"), para("{{customer.address}}")]), para(`{{${who}.email}}`, { after: 240 }),
    `<w:tbl><w:tblPr><w:tblW w:w="9600" w:type="dxa"/>${borders}</w:tblPr><w:tblGrid>${cols.map((c) => `<w:gridCol w:w="${c[0]}"/>`).join("")}</w:tblGrid>${row(1, { b: true })}${row(2, {})}</w:tbl>`,
    para("", { after: 60 }), ...[["Subtotal", "subtotal"], ...(po ? [] : [["Discount", "discount"]]), ["Tax", "tax"], ["Shipping", "shipping"], ...(po ? [] : [["Other charges", "fees"]])].map(([l, k]) => para(`${l}: {{${k}}}`, { right: true })), para("Total: {{total}}", { b: true, size: 26, right: true, after: po ? 240 : 60 }), ...(po ? [] : [para("Already paid: {{paid}}", { right: true }), para("Still to pay: {{due}}", { b: true, right: true, after: 240 })]),
    ...(po ? [] : [para("How to pay", { b: true }), para("{{paymentDetails}}"), para("{{paymentTerms}}", { after: 240 })]), ...(po ? [] : [para("{{notes}}")]), para("{{terms}}"),
  ].join("");
  const zip = new JSZip(); const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  zip.file("[Content_Types].xml", `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${WORD_MIME}.main+xml"/></Types>`);
  zip.file("_rels/.rels", `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/document.xml", `${head}<w:document xmlns:w="${W}"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
