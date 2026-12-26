// test/erp-attack.test.mjs -- every ERP record type, report, lookup and action against three attackers: another company, a person with
// no department, and rubbish input. Nothing of the victim may be read, changed or removed, and nothing may crash.
// Run: node --env-file=.env.local --import ./test/_next-loader.mjs --test --test-force-exit test/erp-attack.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { company, wipe } from "./_erp.mjs";
import { handle, TYPES, KIT, AREAS } from "../src/lib/erp/index.js";
import { ccol } from "../src/lib/commerce/store.js";
import { badInputMessage as isBadInput } from "../src/lib/badInput.js";

const CANARY = "VCTMX9"; let V, B, c; const made = {}; const T = { timeout: 300000 };
const value = (f) => f.t === "sel" ? f.o[0][0] : ["int", "num", "money", "pct"].includes(f.t) ? 5 : f.t === "bool" ? false : f.t === "date" ? "2026-12-01" : f.t === "month" ? "2026-12" : f.t === "datetime" ? "2026-12-01T10:00:00.000Z" : f.t === "ref" ? String(new ObjectId()) : ["refs", "tags", "lines"].includes(f.t) ? [] : f.t === "json" ? {} : f.t === "cur" ? "USD" : f.t === "email" ? `${CANARY.toLowerCase()}@victim.test` : `${CANARY} ${f.k}`;
const print = async () => createHash("sha256").update(JSON.stringify(await c.find({ orgId: V.orgId, kind: /^x_/, x: true }).sort({ _id: 1 }).toArray())).digest("hex");
const ctxOf = (co, m) => ({ orgId: co.ORG, membership: m, actorEmail: m.email });
const leak = (r) => JSON.stringify(r ?? null).toUpperCase().includes(CANARY);
before(async () => {
  V = await company("Victim"); B = await company("Attacker"); c = await ccol(); const now = new Date().toISOString();
  for (const [t, d] of Object.entries(TYPES)) {
    const v = Object.fromEntries(d.f.map((f) => [f.k, value(f)])); if (v.departmentId) v.departmentId = String(V.dep); if (d.own && d.own !== "createdBy") v[d.own] = "victim-person@victim.test";
    for (const status of new Set([d.start, ...Object.values(d.a).flatMap((a) => a.from)])) { const _id = new ObjectId(); (made[t] ||= []).push(String(_id)); await c.insertOne({ _id, orgId: V.orgId, kind: KIT.kindOf(t), x: true, no: `${CANARY}-${t}-${status}`, status, v, s: {}, log: [], rev: 1, createdBy: "victim-person@victim.test", createdAt: now, updatedAt: now }); }
  }
});
after(async () => { await wipe(V, B); });

test("another company's owner reaches nothing: not by reading, changing, deleting, acting, looking up or linking", T, async () => {
  const x = ctxOf(B, B.M.owner); const start = await print(); let n = 0; const bad = [];
  const go = async (what, ...a) => { n++; let r; try { r = await handle(x, ...a); } catch (e) { if (!isBadInput(e)) bad.push(`${what} crashed: ${e.message}`); return null; } if (leak(r)) bad.push(`${what} shows the victim's data`); return r; };
  for (const [t, d] of Object.entries(TYPES)) {
    await go(`list ${t}`, "GET", [d.area, "records", t], { q: CANARY }); await go(`export ${t}`, "GET", [d.area, "export", t]);
    for (const id of made[t]) {
      for (const [m, seg, body] of [["GET", []], ["PUT", [], { values: { note: "x" }, rev: 1 }], ["DELETE", []], ...Object.keys(d.a).map((a) => ["POST", [a], { values: {} }])]) { const r = await go(`${m} ${t} ${seg}`, m, [d.area, "records", t, id, ...seg], {}, body || {}); if (r && !r.error) bad.push(`${m} ${t} ${seg} was accepted`); }
    }
    const refs = d.f.filter((f) => f.t === "ref"); if (refs.length) { const values = Object.fromEntries(d.f.map((f) => [f.k, value(f)])); for (const f of refs) values[f.k] = made[f.to]?.[0] || String(V.dep); const r = await go(`create ${t} with the victim's links`, "POST", [d.area, "records", t], {}, { values }); if (r && !r.error && refs.some((f) => f.req)) bad.push(`create ${t} accepted the victim's links`); }
  }
  for (const a of Object.keys(AREAS)) {
    for (const name of Object.keys(KIT.REPORTS[a])) await go(`report ${a}/${name}`, "GET", [a, "report", name], { id: made[Object.keys(TYPES)[0]][0], departmentId: String(V.dep), from: "2026-01-01", to: "2026-12-31" });
    for (const name of Object.keys(KIT.DO[a])) for (const id of [made[Object.keys(TYPES).find((t) => TYPES[t].area === a)]?.[0] || String(V.dep)]) await go(`do ${a}/${name}`, "POST", [a, "do", name], {}, { id, ids: [id], recordId: id, departmentId: String(V.dep), orgId: V.ORG });
    for (const k of ["department", "warehouse", "product", "contact", "supplier", "employee", "member", "project", ...Object.keys(TYPES)]) await go(`lookup ${k}`, "GET", [a, "lookup", k], { q: "" });
  }
  assert.deepEqual(bad.slice(0, 25), [], `${bad.length} of ${n}`); assert.equal(await print(), start, "the victim's records changed"); assert.ok(n > 1000, `only ${n} tries`);
});

test("a person with no department in the company sees no records that aren't theirs and changes none", T, async () => {
  const x = ctxOf(V, V.M.none); const start = await print(); const bad = [];
  for (const [t, d] of Object.entries(TYPES)) for (const id of made[t]) {
    const g = await handle(x, "GET", [d.area, "records", t, id]).catch((e) => ({ error: e.message })); if (!g.error && d.area !== "reports") bad.push(`reads ${t}`);
    const p = await handle(x, "PUT", [d.area, "records", t, id], {}, { values: {}, rev: 1 }).catch((e) => ({ error: e.message })); if (!p.error) bad.push(`changes ${t}`); const r = await handle(x, "DELETE", [d.area, "records", t, id]).catch((e) => ({ error: e.message })); if (!r.error) bad.push(`deletes ${t}`);
    for (const a of Object.keys(d.a)) { const q = await handle(x, "POST", [d.area, "records", t, id, a], {}, { values: {} }).catch((e) => ({ error: e.message })); if (!q.error) bad.push(`${a} ${t}`); }
  }
  for (const a of Object.keys(AREAS)) for (const name of Object.keys(KIT.REPORTS[a])) if (leak(await handle(x, "GET", [a, "report", name], { from: "2026-01-01", to: "2026-12-31" }).catch(() => null))) bad.push(`report ${a}/${name}`);
  assert.deepEqual([...new Set(bad)].slice(0, 25), []); assert.equal(await print(), start);
});

test("rubbish input is refused with a clear answer and never crashes", T, async () => {
  const x = ctxOf(B, B.M.owner); const str = (j) => { try { return String(j); } catch { return "[object]"; } }; const bad = []; let n = 0; const junk = [null, [], { $gt: "" }, "x".repeat(6000), -1e308, 1e308, "NaN", true, "2026-02-31", ["a", { b: 1 }], { toString: "x" }, "<script>alert(1)</script>", "\u0000", "__proto__"];
  const go = async (what, ...a) => { n++; try { const r = await handle(x, ...a); if (r === undefined) bad.push(`${what}: no answer`); } catch (e) { if (!isBadInput(e)) bad.push(`${what}: ${String(e.message).slice(0, 90)}`); } };
  for (const [t, d] of Object.entries(TYPES)) for (const j of junk) {
    await go(`create ${t}`, "POST", [d.area, "records", t], {}, { values: Object.fromEntries(d.f.map((f) => [f.k, j])) }); await go(`create ${t} raw`, "POST", [d.area, "records", t], {}, { values: j, opId: j });
    await go(`list ${t}`, "GET", [d.area, "records", t], { q: str(j), status: str(j), limit: str(j), skip: str(j), by: d.f[0].k, value: str(j) });
  }
  for (const a of Object.keys(AREAS)) for (const j of junk) { for (const r of Object.keys(KIT.REPORTS[a])) await go(`report ${a}/${r}`, "GET", [a, "report", r], { from: str(j), to: str(j), id: str(j), month: str(j), departmentId: str(j), days: str(j), year: str(j) }); for (const r of Object.keys(KIT.DO[a])) await go(`do ${a}/${r}`, "POST", [a, "do", r], {}, { id: j, ids: j, from: j, to: j, month: j, lines: j, values: j, text: j, rows: j, year: j, name: j }); }
  assert.deepEqual([...new Set(bad)].slice(0, 40), [], `${bad.length} of ${n}`);
});

test("a type with 6,500 records: all are counted, and the last page is reachable", T, async () => {
  const [t, d] = Object.entries(TYPES).find(([, q]) => !q.own && !q.unique && !q.self); const now = new Date().toISOString();
  await c.insertMany(Array.from({ length: 6500 }, (_, i) => ({ orgId: B.orgId, kind: KIT.kindOf(t), x: true, no: `M-${i}`, status: d.start, v: { name: `n${i}` }, s: {}, log: [], rev: 1, createdBy: "a@b.c", createdAt: now, updatedAt: now })));
  const a = Date.now(); const r = await handle(ctxOf(B, B.M.owner), "GET", [d.area, "records", t], { limit: 50, skip: 6450 }); assert.ok(r.total >= 6500, `total ${r.total}`); assert.equal(r.items.length >= 50, true); assert.equal(r.counts[d.start] >= 6500, true); assert.ok(Date.now() - a < 5000);
});
