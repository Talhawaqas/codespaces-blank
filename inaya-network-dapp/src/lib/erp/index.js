// src/lib/erp/index.js -- ERP completion SOW: loads every module (they register their hooks, reports and actions in kit.js) and runs
// the daily work of all companies.
import * as KIT from "./kit.js";
import { AREAS, TYPES } from "./defs.js";
import { dailyFinance } from "./finance.js"; import { dailySourcing } from "./sourcing.js"; import { dailyLogistics } from "./logistics.js"; import { dailyMake } from "./make.js"; import { dailyQuality } from "./quality.js"; import { dailyProjects } from "./projects.js"; import { dailyPeople } from "./people.js"; import { dailyService } from "./service.js"; import { dailyAssets } from "./assets.js"; import { dailyPrivacy, refreshLists } from "./privacy.js"; import { dailyReports } from "./reports.js"; import { dailyBank } from "./bankfeed.js"; import { dailyMore } from "./more.js";
const { list, get, create, update, remove, act, lookup, levelsFor, can, need, fail, ccol, sid, REPORTS, DO, ensureErpIndexes, getOrgCollections, oid } = KIT;
export { KIT, AREAS, TYPES };

const JOBS = { bank: dailyBank, finance: dailyFinance, sourcing: dailySourcing, logistics: dailyLogistics, make: dailyMake, quality: dailyQuality, projects: dailyProjects, people: dailyPeople, service: dailyService, assets: dailyAssets, privacy: dailyPrivacy, reports: dailyReports, more: dailyMore };
/** Every company that uses any of this, once a day. One company's trouble never stops the next one, and a run that gets too long goes on
 *  with the companies that have waited longest. */
export async function runErpDaily({ budgetMs = 240000, now = Date.now() } = {}) {
  await ensureErpIndexes(); const start = Date.now(); const lists = await refreshLists().catch((e) => ({ error: e.message })); const c = await ccol(); const ids = await c.distinct("orgId", { x: true }); const { orgs } = await getOrgCollections(); const day = new Date(now).toISOString().slice(0, 10); const todo = await orgs.find({ _id: { $in: ids }, erpDailyOn: { $ne: day }, deletedAt: null }, { projection: { _id: 1, erpDailyOn: 1 } }).sort({ erpDailyOn: 1 }).toArray(); const out = { companies: 0, waiting: 0, failed: 0, lists };
  const { companyMayOperate } = await import("../licensing/gate.js");
  for (const o of todo) {
    if (Date.now() - start > budgetMs) { out.waiting += 1; continue; } const got = await orgs.updateOne({ _id: o._id, erpDailyOn: { $ne: day } }, { $set: { erpDailyOn: day } }); if (!got.modifiedCount || !(await companyMayOperate(o._id))) continue; out.companies += 1; const ctx = { orgId: sid(o._id), actorEmail: "system", system: true, membership: { role: "owner" } };
    for (const [k, fn] of Object.entries(JOBS)) { try { await fn(ctx); } catch (e) { out.failed += 1; console.error(`erp daily ${k} failed for org ${o._id}:`, e?.message); } }
  }
  return out;
}

const OWN = (o, k) => (o && typeof k === "string" && Object.hasOwn(o, k) ? o[k] : null);
const cell = (v) => { let s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v); if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, "\"\"")}"` : s; };
async function csvOf(ctx, type) { const r = await KIT.rowsOf(ctx, type); if (r.error) return r; const d = TYPES[type]; const f = d.f.filter((x) => !["secret", "json"].includes(x.t)); const val = (x, k) => (Array.isArray(x[k.k]) ? (k.t === "refs" ? x[k.k].map((i) => r.names[i] || i).join("; ") : x[k.k].map((l) => Object.entries(l).map(([a, b]) => `${a}: ${r.names[b] ?? b ?? ""}`).join(", ")).join(" | ")) : k.t === "ref" ? r.names[x[k.k]] || x[k.k] : x[k.k]); await KIT.audit(ctx, type, ctx.orgId, "ERP_EXPORTED", null, null, { rows: r.docs.length }); return { csv: `\ufeff${[["Number", "Status", ...f.map((x) => x.l), "Created by", "Created"], ...r.docs.map((x) => [x.no, x.status, ...f.map((k) => val(x, k)), x.createdBy, x.createdAt])].map((l) => l.map(cell).join(",")).join("\r\n")}\r\n`, name: `${type}.csv` }; }

/** When work was really done, for entries a device kept while it had no internet: at most 14 days back and never in the future. */
export const doneAt = (v, now = Date.now()) => { const t = Date.parse(String(v)); return Number.isFinite(t) && t <= now + 120000 && t >= now - 14 * 86400000 ? new Date(Math.min(t, now)).toISOString() : null; };
/** The whole ERP API in one place, for the app and for the open API. `seg` = path after /erp. */
export async function handle(ctx, method, seg, query = {}, body = {}) {
  await ensureErpIndexes(); const [area, what, name, id, action] = seg; if (area === "offline" && what === "pack" && method === "GET") return (await import("./offlinePack.js")).offlinePack(ctx); if (body.at && body.opId) ctx = { ...ctx, at: doneAt(body.at) }; const A = OWN(AREAS, area); if (!A) return fail("Not found.", 404); const m = ctx.membership; const G = method === "GET"; const W = method === "POST";
  if (what === "me" && G) return { area, email: ctx.actorEmail, levels: { ...levelsFor(m, area), ...(area === "reports" ? { figures: KIT.canManageOrg(m) || KIT.canAccessFinance(m) } : {}) }, types: Object.keys(TYPES).filter((t) => TYPES[t].area === area) };
  if (what === "lookup" && name && G) { if (!can(m, area, "view") && !can(m, area, "self")) return need(ctx, area); return lookup(ctx, name, query.q); }
  if (what === "report" && name && G) { const f = OWN(REPORTS[area], name); if (!f) return fail("Not found.", 404); if (!f.open) { const e = need(ctx, area, "view"); if (e) return e; } return f(ctx, query); }
  if (what === "do" && name && W) { const f = OWN(DO[area], name); if (!f) return fail("Not found.", 404); if (!f.open) { const e = need(ctx, area, "view"); if (e) return e; } return f(ctx, body); }
  const d = OWN(TYPES, name); if (!d || d.area !== area) return fail("Not found.", 404);
  if (what === "export" && G) return csvOf(ctx, name);
  if (what !== "records") return fail("Not found.", 404);
  if (!id) return G ? list(ctx, name, { q: query.q, status: query.status, limit: query.limit, skip: query.skip, by: query.by, value: query.value }) : W ? create(ctx, name, body.values ?? {}, { opId: body.opId || null }) : fail("Not allowed.", 405);
  if (!/^[0-9a-f]{24}$/i.test(id)) return fail(`${d.label} not found.`, 404);
  if (!action) return G ? get(ctx, name, id) : method === "PUT" ? update(ctx, name, id, body.values ?? {}, { rev: body.rev ?? null }) : method === "DELETE" ? remove(ctx, name, id) : fail("Not allowed.", 405);
  return W ? act(ctx, name, id, action, body.values ?? {}, { opId: body.opId || null }) : fail("Not allowed.", 405);
}
