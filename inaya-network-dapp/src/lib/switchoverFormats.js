// src/lib/switchoverFormats.js -- "Switch to Inaya" file recognition (browser-safe, no server imports).
// Turns an export file from another system into Inaya import records. Runs in the browser (so only the needed columns
// are uploaded) and again on the server (lib/switchover.js re-checks everything through the import engine).
import { IMPORT_TYPES } from "./importTypes.js";

export const STEP_ORDER = ["supplier", "customer", "product", "stock", "employee", "opening_balance", "open_invoice", "open_bill", "sales_history"];
const norm = (s) => String(s ?? "").toLowerCase().replace(/\*/g, "").replace(/[_\s]+/g, " ").trim();
const clean = (s, n = 200) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
const stripHtml = (s) => String(s ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

// ------------------------------------------------------------------------------------------------ file recognition
// A profile turns one export file into records of one or more Inaya import types. `detect`: every listed header must be
// present (after norm). Column specs: a header name, a list of alternatives, or a function (row, get) => value.
const col = (...names) => names;
const PROFILES = [
  { id: "shopify_products", system: "Shopify", what: "products", detect: ["handle", "title", "variant sku", "variant price"],
    prepare: (rows, get) => { let last = {}; return rows.map((r) => { const h = get(r, "handle"); if (h !== last.h) last = { h, title: get(r, "title"), body: get(r, "body (html)") }; return { r, title: get(r, "title") || last.title, body: get(r, "body (html)") || last.body }; }); },
    outputs: {
      product: { sku: (x, get) => get(x.r, "variant sku"), name: (x, get) => { const o = get(x.r, "option1 value"); return o && o !== "Default Title" ? `${x.title} - ${o}` : x.title; },
        description: (x) => stripHtml(x.body).slice(0, 2000), unitPrice: (x, get) => get(x.r, "variant price"), barcode: (x, get) => get(x.r, "variant barcode") },
      stock: { sku: (x, get) => get(x.r, "variant sku"), quantity: (x, get) => get(x.r, "variant inventory qty") },
    } },
  { id: "shopify_customers", system: "Shopify", what: "customers", detect: ["first name", "last name", "email"], hint: ["accepts email marketing", "total spent", "default address company"],
    outputs: { customer: { name: (r, get) => [get(r, "first name"), get(r, "last name")].filter(Boolean).join(" ") || get(r, "email"), email: col("email"), phone: col("phone", "default address phone"), company: col("default address company", "company"), notes: col("note") } } },
  { id: "woocommerce_products", system: "WooCommerce", what: "products", detect: ["sku", "name", "regular price", "type"],
    skip: (r, get) => norm(get(r, "type")) === "variable" && !get(r, "sku"),
    outputs: { product: { sku: col("sku"), name: col("name"), description: (r, get) => stripHtml(get(r, "short description") || get(r, "description")).slice(0, 2000), unitPrice: (r, get) => get(r, "sale price") || get(r, "regular price") },
      stock: { sku: col("sku"), quantity: col("stock") } } },
  { id: "quickbooks_items", system: "QuickBooks", what: "products and services", detect: ["product/service name"],
    outputs: { product: { sku: (r, get) => get(r, "sku") || get(r, "product/service name"), name: col("product/service name"), description: col("sales description", "description"), unitPrice: col("sales price / rate", "sales price/rate", "price", "rate") },
      stock: { sku: (r, get) => get(r, "sku") || get(r, "product/service name"), quantity: col("quantity on hand", "qty on hand") } } },
  { id: "quickbooks_customers", system: "QuickBooks", what: "customers", detect: ["customer"], hint: ["open balance", "billing address", "customer full name"],
    outputs: { customer: { name: col("customer", "customer full name"), email: col("email"), phone: col("phone", "phone numbers"), company: col("company", "company name"), notes: col("notes") } } },
  { id: "quickbooks_vendors", system: "QuickBooks", what: "suppliers", detect: ["vendor"], hint: ["open balance", "billing address", "1099 tracking"],
    outputs: { supplier: { name: col("vendor"), contactEmail: col("email"), phone: col("phone", "phone numbers"), notes: col("notes") } } },
  { id: "quickbooks_employees", system: "QuickBooks", what: "employees", detect: ["employee"], hint: ["hire date", "employee id"],
    outputs: { employee: { fullName: col("employee"), contactEmail: col("email"), contactPhone: col("phone", "phone numbers"), joiningDate: col("hire date") } } },
  { id: "xero_items", system: "Xero", what: "inventory items", detect: ["itemcode", "itemname"],
    outputs: { product: { sku: col("itemcode"), name: col("itemname"), description: col("salesdescription", "description"), unitPrice: col("salesunitprice") }, stock: { sku: col("itemcode"), quantity: col("quantityonhand") } } },
  { id: "xero_contacts", system: "Xero", what: "contacts", detect: ["contactname", "emailaddress"],
    outputs: { customer: { name: col("contactname"), email: col("emailaddress"), phone: (r, get) => [get(r, "phonecountrycode"), get(r, "phoneareacode"), get(r, "phonenumber")].filter(Boolean).join(" "), taxId: col("taxnumber"), notes: col("accountnumber") } } },
  { id: "zoho_items", system: "Zoho", what: "items", detect: ["item name", "sku", "rate"],
    outputs: { product: { sku: col("sku"), name: col("item name"), description: col("description", "sales description"), unitPrice: col("rate", "selling price") }, stock: { sku: col("sku"), quantity: col("opening stock", "stock on hand") } } },
  { id: "zoho_contacts", system: "Zoho", what: "contacts", detect: ["display name", "contact type"],
    split: (r, get) => (/vendor|supplier/.test(norm(get(r, "contact type"))) ? "supplier" : "customer"),
    outputs: { customer: { name: col("display name"), email: col("emailid", "email id", "email"), phone: col("phone", "mobilephone", "mobile phone"), company: col("company name"), taxId: col("tax id", "gst identification number (gstin)", "vat registration number") },
      supplier: { name: col("display name"), contactEmail: col("emailid", "email id", "email"), phone: col("phone", "mobilephone", "mobile phone") } } },
  { id: "square_items", system: "Square", what: "items", detect: ["item name", "sku", "price"], hint: ["variation name", "token"],
    outputs: { product: { sku: col("sku"), name: (r, get) => { const v = get(r, "variation name"); return v && !/^regular$/i.test(v) ? `${get(r, "item name")} - ${v}` : get(r, "item name"); }, description: col("description"), unitPrice: col("price") },
      stock: { sku: col("sku"), quantity: (r, get) => get(r, (h) => h.startsWith("current quantity")) } } },
  { id: "loyverse_items", system: "Loyverse", what: "items", detect: ["handle", "sku", "name"], hint: ["track stock", "sold by weight"],
    outputs: { product: { sku: col("sku"), name: col("name"), description: col("description"), unitPrice: (r, get) => get(r, (h) => h.startsWith("price [") || h === "price"), barcode: col("barcode") },
      stock: { sku: col("sku"), quantity: (r, get) => get(r, (h) => h.startsWith("in stock [")) } } },
  { id: "odoo_products", system: "Odoo", what: "products", detect: ["internal reference", "name", "sales price"],
    outputs: { product: { sku: col("internal reference"), name: col("name"), unitPrice: col("sales price"), barcode: col("barcode") }, stock: { sku: col("internal reference"), quantity: col("quantity on hand") } } },
];

function makeGetter(headers) {
  const idx = new Map(); headers.forEach((h, i) => { const k = norm(h); if (!idx.has(k)) idx.set(k, i); });
  const normed = headers.map(norm);
  return (row, name) => {
    let i;
    if (typeof name === "function") i = normed.findIndex(name); else i = idx.has(norm(name)) ? idx.get(norm(name)) : -1;
    if (i < 0) return "";
    const v = row[i]; return v === null || v === undefined ? "" : String(v).trim();
  };
}
const has = (headers, names) => { const set = new Set(headers.map(norm)); return names.every((n) => set.has(norm(n))); };

/** Pure. Which system and kind of records a file is. Returns { profile } or { generic: type } or { unknown: true }. */
export function recognizeFile({ name = "", headers = [] }) {
  // An open-invoice or open-bill list (a "Customer" or "Vendor" column plus invoice columns) is not a customer
  // or supplier list, even when it came from QuickBooks: invoice columns win over a system's contact export.
  const money = has(headers, ["due date"]) || has(headers, ["invoice number"]) || has(headers, ["invoice no"]) || has(headers, ["bill number"]) || has(headers, ["amount due"]) || has(headers, ["balance due"]);
  if (money) { const g = recognizeGeneric(name, headers); const k = ["open_invoice", "open_bill"].find((t) => g.generic === t || (g.fits || g.candidates || []).includes(t)); if (k) return { generic: k }; }
  const matches = PROFILES.filter((p) => has(headers, p.detect));
  if (matches.length) {
    const scored = matches.map((p) => ({ p, score: p.detect.length * 2 + (p.hint || []).filter((h) => has(headers, [h])).length }));
    scored.sort((a, b) => b.score - a.score);
    return { profile: scored[0].p };
  }
  return recognizeGeneric(name, headers);
}

// Generic CSV/Excel: the type whose required columns all match Inaya's import headers; the file name breaks ties.
function recognizeGeneric(name, headers) {
  const fits = Object.entries(IMPORT_TYPES).filter(([, t]) => Object.entries(t.fields).filter(([, f]) => f[1]).every(([field, [label, , syn]]) => {
    const names = [label, field, ...syn].map(norm); return headers.some((h) => names.includes(norm(h)));
  })).map(([k]) => k);
  const byName = fits.find((k) => norm(name).includes(k.replace("_", " ")) || norm(name).includes(norm(IMPORT_TYPES[k].label)));
  if (byName || fits.length === 1) return { generic: byName || fits[0], fits };
  return { unknown: true, candidates: fits };
}

/** Pure. Converts one file to { type: [{ field: value }] } plus a description. */
export function convertFile(file) {
  const headers = (file.headers || []).map((h) => String(h ?? ""));
  const rows = (file.rows || []).filter((r) => Array.isArray(r) && r.some((c) => String(c ?? "").trim() !== ""));
  // file.as: the customer said what the file holds (a customised export Inaya did not recognise).
  const rec = file.as && IMPORT_TYPES[file.as] ? { generic: file.as, chosen: true } : recognizeFile({ name: file.name, headers });
  const get = makeGetter(headers);
  const out = {};
  if (rec.profile) {
    const p = rec.profile;
    const items = p.prepare ? p.prepare(rows, get) : rows;
    const rowOf = (x) => (p.prepare ? x.r : x);
    for (const x of items) {
      if (p.skip && p.skip(rowOf(x), get)) continue;
      const only = p.split ? p.split(rowOf(x), get) : null;
      for (const [type, spec] of Object.entries(p.outputs)) {
        if (only && type !== only) continue;
        const rec2 = {};
        for (const [field, how] of Object.entries(spec)) {
          rec2[field] = typeof how === "function" ? how(x, get) ?? "" : how.map((n) => get(rowOf(x), n)).find((v) => v !== "") ?? "";
          if (typeof rec2[field] !== "string") rec2[field] = String(rec2[field] ?? "");
        }
        if (type === "stock") { const q = Number(String(rec2.quantity).replace(/,/g, "")); if (!rec2.sku || !Number.isFinite(q) || q <= 0) continue; }
        if (Object.values(rec2).every((v) => !String(v).trim())) continue;
        (out[type] ||= []).push(rec2);
      }
    }
    return { name: clean(file.name), system: p.system, what: p.what, profile: p.id, records: out };
  }
  if (rec.generic) {
    const t = IMPORT_TYPES[rec.generic];
    const map = {}; const used = new Set();
    for (const [field, [label, , syn]] of Object.entries(t.fields)) {
      const names = [label, field, ...syn].map(norm);
      let i = headers.findIndex((h, k) => !used.has(k) && names.includes(norm(h)));
      // A chosen type also accepts renamed columns that contain a known name ("Customer full name" -> name).
      if (i < 0 && rec.chosen) i = headers.findIndex((h, k) => !used.has(k) && names.some((n) => n.length >= 4 && norm(h).includes(n)));
      if (i >= 0) { map[field] = i; used.add(i); }
    }
    out[rec.generic] = rows.map((r) => Object.fromEntries(Object.keys(t.fields).map((f) => [f, Number.isInteger(map[f]) ? String(r[map[f]] ?? "").trim() : ""])));
    return { name: clean(file.name), system: rec.chosen ? "Chosen by you" : "Spreadsheet", what: t.label.toLowerCase(), profile: "generic", records: out };
  }
  return { name: clean(file.name), unknown: true, message: rec.candidates?.length ? `Could be ${rec.candidates.map((k) => IMPORT_TYPES[k].label.toLowerCase()).join(" or ")}: choose what it holds below.` : "Not recognised. Choose what it holds below.", records: {} };
}

/** Pure. Merges converted files into one table per type, in Inaya's import column order, dropping exact repeats. */
export function buildTables(converted) {
  const tables = {};
  for (const type of STEP_ORDER) {
    const fields = Object.keys(IMPORT_TYPES[type].fields);
    const seen = new Set(); const rows = []; const sources = [];
    for (const f of converted) {
      const recs = f.records?.[type]; if (!recs?.length) continue;
      sources.push({ file: f.name, system: f.system, rows: recs.length });
      for (const r of recs) { const row = fields.map((k) => String(r[k] ?? "").trim()); const key = row.join("\u0001"); if (seen.has(key)) continue; seen.add(key); rows.push(row); }
    }
    if (rows.length) tables[type] = { headers: fields, rows, sources, mapping: Object.fromEntries(fields.map((k, i) => [k, i])) };
  }
  return tables;
}


/** Pure. Keeps only known types and fields, as short strings. Used on the server for records sent by the browser. */
export function sanitizeConverted(list) {
  return (Array.isArray(list) ? list : []).slice(0, 40).map((f) => {
    const records = {};
    for (const type of STEP_ORDER) {
      const recs = f?.records?.[type]; if (!Array.isArray(recs)) continue;
      const fields = Object.keys(IMPORT_TYPES[type].fields);
      records[type] = recs.slice(0, 30000).map((r) => Object.fromEntries(fields.map((k) => [k, clean(r?.[k], 2000)])));
    }
    return { name: clean(f?.name), system: clean(f?.system, 40) || null, what: clean(f?.what, 60) || null, profile: clean(f?.profile, 40) || null, unknown: !!f?.unknown, message: clean(f?.message, 300) || null, records };
  });
}

/** Plain-language export instructions per system, shown on the screen and in the success manager's checklist. */
export const EXPORT_HELP = {
  Shopify: ["Products: Products > Export > All products > CSV for Excel.", "Customers: Customers > Export > All customers.", "Or connect the store under Online > Channels and tick \"Read products from my connected store\"."],
  WooCommerce: ["Products: Products > Export > Generate CSV.", "Or connect the store under Online > Channels."],
  QuickBooks: ["Products and services: Sales > Products and services > Export to Excel.", "Customers: Sales > Customers > Export to Excel.", "Vendors: Expenses > Vendors > Export to Excel.", "Employees: Payroll > Employees > Export (if you use QuickBooks Payroll)."],
  Xero: ["Items: Business > Products and services > Export.", "Contacts: Contacts > All contacts > Export."],
  Zoho: ["Items: Items > menu > Export Items.", "Customers and vendors: Contacts > menu > Export."],
  Square: ["Items: Items > Item library > Actions > Export library."],
  Loyverse: ["Items: Items > Item list > Export."],
  Odoo: ["Products: Inventory > Products > select all > Action > Export (include Internal Reference, Name, Sales Price, Quantity On Hand)."],
  Other: ["Any CSV or Excel file with a header row: products, customers, suppliers, stock, employees or opening balances. Name the file after what it holds (customers.csv) if it's ambiguous."],
};

/** Pure. A big move is split into parts the server can finish one at a time (each part at most maxFiles files and
 *  maxRows records). Parts follow STEP_ORDER, so customers and suppliers are in Inaya before their open invoices
 *  and bills, and products before their stock. One part when everything fits. */
export function splitForSwitch(converted, { maxFiles = 30, maxRows = 30000 } = {}) {
  const pieces = [];
  for (const type of STEP_ORDER) for (const f of converted || []) {
    const recs = f?.records?.[type]; if (!Array.isArray(recs) || !recs.length) continue;
    for (let i = 0; i < recs.length; i += maxRows) pieces.push({ ...f, records: { [type]: recs.slice(i, i + maxRows) } });
  }
  const parts = []; let cur = []; let rows = 0;
  const DEPENDENT = new Set(["open_invoice", "open_bill", "sales_history"]); // need their customers/suppliers saved first
  for (const p of pieces) {
    const n = Object.values(p.records)[0].length; const type = Object.keys(p.records)[0];
    const needsNewPart = DEPENDENT.has(type) && cur.some((c) => !DEPENDENT.has(Object.keys(c.records)[0]));
    if (cur.length && (needsNewPart || cur.length >= maxFiles || rows + n > maxRows)) { parts.push(cur); cur = []; rows = 0; }
    cur.push(p); rows += n;
  }
  if (cur.length) parts.push(cur);
  return parts.length ? parts : [[]];
}
