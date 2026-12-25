// src/lib/erp/openApi.js -- open API (item 65). Three ways in, all with the company's own API key and all on code the app itself uses:
// every ERP record (kit.js), reading any data set (analytics/datasets.js) and adding rows in bulk (businessImport.js).
import { handle } from "./index.js";
import { TYPES, AREAS } from "./defs.js";
import { catalogue, readDataset } from "../analytics/datasets.js";
import { IMPORT_TYPES, commitImport, previewImport } from "../businessImport.js";
import { fail } from "../commerce/store.js";

const TYPE = { text: "string", long: "string", email: "string", url: "string", num: "number", int: "integer", money: "number", pct: "number", bool: "boolean", date: "string (YYYY-MM-DD)", ref: "record id", refs: "list of record ids", lines: "list", sel: "one of", json: "object", secret: "string (never sent back)", cur: "currency code", month: "string (YYYY-MM)", datetime: "string (ISO time)", tel: "string", tags: "list of strings" };
const field = (x) => ({ key: x.k, label: x.l, type: TYPE[x.t] || x.t, required: !!x.req, ...(x.o ? { options: x.o.map(([v]) => v) } : {}), ...(x.to ? { of: x.to } : {}), ...(x.of ? { fields: x.of.map(field) } : {}) });
/** What each record type holds and what can be done with it, so another system can be set up without guessing. */
export function describeErp() { return { areas: Object.entries(AREAS).map(([k, a]) => ({ area: k, label: a.label, records: Object.entries(TYPES).filter(([, d]) => d.area === k).map(([t, d]) => ({ type: t, label: d.label, start: d.start, fields: d.f.map(field), actions: Object.entries(d.a || {}).map(([n, x]) => ({ action: n, label: x.l, from: x.from, to: x.to, fields: (x.ask || []).map(field) })) })) })) }; }
export async function erpApi(ctx, method, seg, query, body) { return !seg.length && method === "GET" ? describeErp() : handle(ctx, method, seg, query, body); }

export async function dataApi(ctx, method, seg, query, body) {
  const [name] = seg;
  if (method === "GET") { if (!name) return { read: catalogue(ctx.membership), add: Object.entries(IMPORT_TYPES).map(([type, t]) => ({ type, label: t.label, needsDepartment: !!t.needsDepartment, fields: Object.entries(t.fields).map(([key, [label, required]]) => ({ key, label, required: !!required })) })) }; return readDataset({ orgId: ctx.orgId, membership: ctx.membership, name, query }); }
  if (method !== "POST") return fail("Not allowed.", 405); const t = Object.hasOwn(IMPORT_TYPES, String(name)) ? IMPORT_TYPES[name] : null; if (!t) return fail(`Unknown record type. Use one of: ${Object.keys(IMPORT_TYPES).join(", ")}.`, 404);
  const rows = Array.isArray(body.rows) ? body.rows : null; if (!rows?.length || rows.some((r) => !r || typeof r !== "object" || Array.isArray(r))) return fail("Send rows: a list of objects."); if (rows.length > 1000) return fail("At most 1,000 rows in one call."); const keys = Object.keys(t.fields); const wrong = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => !keys.includes(k)); if (wrong.length) return fail(`Unknown fields: ${wrong.slice(0, 5).join(", ")}. Use: ${keys.join(", ")}.`);
  if (rows.some((r) => Object.values(r).some((v) => v !== null && typeof v === "object"))) return fail("Every value must be a text, a number or empty.");
  const a = { orgId: ctx.orgId, membership: ctx.membership, actorEmail: ctx.actorEmail, type: name, table: { headers: keys, rows: rows.map((r) => keys.map((k) => r[k] ?? "")) }, mapping: Object.fromEntries(keys.map((k, i) => [k, i])), departmentId: body.departmentId || null };
  const see = await previewImport(a); if (see.error) return see; if (body.check === true) return { checked: true, summary: see.summary, rows: see.rows.filter((r) => r.errors.length || r.duplicate) }; if (see.summary.errors) return { ...fail(`${see.summary.errors} of ${rows.length} rows aren't right. Nothing was saved.`, 422, "ROWS"), errors: see.rows.filter((r) => r.errors.length).slice(0, 100).map((r) => ({ row: r.row - 1, errors: r.errors })) };
  const r = await commitImport({ ...a, fileName: "open API" }); return r;
}
