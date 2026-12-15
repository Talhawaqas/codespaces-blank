// src/lib/foundersJourney/db.js -- storage adapter for The Founder's Journey (founders-only history archive).
//
// MongoDB Atlas is at its collection limit, so this archive lives in Supabase Postgres (tables fj_*, migration in
// supabase/migrations/fj_0001_init.sql). Access is server-side only with the service-role key; the tables have RLS on
// and no policies, so the public anon key can read nothing. Unlike src/app/api/points, there is NO fallback to the
// anon key: without the service key the archive is simply unavailable.
//
// One small interface so tests (and a local dev copy) can run without Supabase:
//   insert(table, rows) -> rows      select(table, q) -> rows      update(table, where, patch) -> rows
//   remove(table, where) -> number    textSearch(table, column, query, q) -> rows
// where = { col: value | { in: [...] } | { lte } | { gte } | { is: null } | { not: null } }
// q = { where, order: [col, "asc"|"desc"], limit }

import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

export const TABLES = ["fj_sources", "fj_source_versions", "fj_excerpts", "fj_chapters", "fj_milestones", "fj_milestone_revisions", "fj_links", "fj_access_grants", "fj_reading_progress", "fj_import_jobs", "fj_audit"];

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

function matches(row, where = {}) {
  for (const [k, cond] of Object.entries(where)) {
    const v = row[k];
    if (cond && typeof cond === "object" && !Array.isArray(cond)) {
      if ("in" in cond && !cond.in.includes(v)) return false;
      if ("lte" in cond && !(v != null && v <= cond.lte)) return false;
      if ("gte" in cond && !(v != null && v >= cond.gte)) return false;
      if ("is" in cond && cond.is === null && v != null) return false;
      if ("not" in cond && cond.not === null && v == null) return false;
    } else if (v !== cond) return false;
  }
  return true;
}

/** In-memory adapter (tests; local dev with FJ_LOCAL_STORE=<file> persists to a JSON file). */
export function memoryAdapter({ file = null } = {}) {
  let data = Object.fromEntries(TABLES.map((t) => [t, []]));
  if (file && existsSync(file)) data = { ...data, ...JSON.parse(readFileSync(file, "utf8")) };
  const save = () => { if (file) writeFileSync(file, JSON.stringify(data)); };
  const tbl = (t) => { if (!data[t]) throw new Error(`Unknown table ${t}`); return data[t]; };
  return {
    kind: "memory",
    async insert(t, rows) {
      const list = (Array.isArray(rows) ? rows : [rows]).map((r) => ({ id: r.id || randomUUID(), created_at: new Date().toISOString(), ...clone(r) }));
      tbl(t).push(...list); save(); return clone(list);
    },
    async select(t, { where = {}, order, limit } = {}) {
      let out = tbl(t).filter((r) => matches(r, where));
      if (order) { // same as Postgres: NULLs sort last ascending, first descending
        const [c, dir] = order; const sign = dir === "desc" ? -1 : 1;
        out = out.slice().sort((a, b) => { const x = a[c], y = b[c]; if (x == null && y == null) return 0; if (x == null) return sign; if (y == null) return -sign; return (x < y ? -1 : x > y ? 1 : 0) * sign; });
      }
      if (limit) out = out.slice(0, limit);
      return clone(out);
    },
    async update(t, where, patch) {
      const out = [];
      for (const r of tbl(t)) if (matches(r, where)) { Object.assign(r, clone(patch)); out.push(clone(r)); }
      save(); return out;
    },
    async remove(t, where) {
      const before = tbl(t).length; data[t] = tbl(t).filter((r) => !matches(r, where)); save(); return before - data[t].length;
    },
    async textSearch(t, column, query, { where = {}, limit = 50 } = {}) {
      const terms = String(query).toLowerCase().split(/\s+/).filter(Boolean);
      if (!terms.length) return [];
      return clone(tbl(t).filter((r) => matches(r, where) && terms.every((w) => String(r[column] || "").toLowerCase().includes(w))).slice(0, limit));
    },
    dump() { return clone(data); },
  };
}

/** Supabase adapter (production). `client` is a supabase-js client created with the service-role key. */
export function supabaseAdapter(client) {
  const apply = (qb, where = {}) => {
    for (const [k, cond] of Object.entries(where)) {
      if (cond && typeof cond === "object" && !Array.isArray(cond)) {
        if ("in" in cond) qb = qb.in(k, cond.in);
        if ("lte" in cond) qb = qb.lte(k, cond.lte);
        if ("gte" in cond) qb = qb.gte(k, cond.gte);
        if ("is" in cond) qb = qb.is(k, null);
        if ("not" in cond) qb = qb.not(k, "is", null);
      } else qb = qb.eq(k, cond);
    }
    return qb;
  };
  const run = async (p) => { const { data, error, count } = await p; if (error) throw Object.assign(new Error(`Archive database error: ${error.message}`), { status: 502 }); return data ?? count; };
  return {
    kind: "supabase",
    insert: (t, rows) => run(client.from(t).insert(rows).select()),
    async select(t, { where, order, limit } = {}) {
      let qb = apply(client.from(t).select("*"), where);
      if (order) qb = qb.order(order[0], { ascending: order[1] !== "desc" });
      if (limit) qb = qb.limit(limit);
      return run(qb);
    },
    update: (t, where, patch) => run(apply(client.from(t).update(patch), where).select()),
    async remove(t, where) { const rows = await run(apply(client.from(t).delete(), where).select("id")); return rows.length; },
    textSearch: (t, column, query, { where, limit = 50 } = {}) => run(apply(client.from(t).select("*"), where).textSearch("fts", query, { type: "websearch", config: "english" }).limit(limit)),
  };
}

let override = null;
let cached = null;
/** Tests (and the offline import script) swap in their own adapter. */
export function setArchiveDbForTests(adapter) { override = adapter; }

export async function archiveDb() {
  if (override) return override;
  if (cached) return cached;
  if (process.env.FJ_LOCAL_STORE && process.env.NODE_ENV !== "production") return (cached = memoryAdapter({ file: process.env.FJ_LOCAL_STORE }));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL; const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw Object.assign(new Error("The archive database is not configured on this server."), { status: 503 });
  const { createClient } = await import("@supabase/supabase-js");
  return (cached = supabaseAdapter(createClient(url, key, { auth: { persistSession: false } })));
}
