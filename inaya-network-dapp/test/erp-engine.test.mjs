// test/erp-engine.test.mjs -- the shared part of the 70 ERP features: every one of the record types can be made, read, changed, listed,
// exported and deleted; bad input is refused with a clear text; another company or role never gets in; repeats and races are safe.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { company, wipe, ok, no, day, TYPES, KIT } from "./_erp.mjs";

let A, B; const made = {}; const errors = [];
before(async () => { A = await company("erp engine a"); B = await company("erp engine b"); });
after(async () => { await wipe(A, B); });

const base = {};
async function refFor(kind) {
  if (base[kind]) return base[kind]; const s = String;
  if (kind === "product") base.product = s(await A.product("Widget")); else if (kind === "supplier") base.supplier = s(await A.supplier("Steel Co")); else if (kind === "contact") base.contact = s(await A.contact("Buyer Ltd")); else if (kind === "warehouse") base.warehouse = s(A.w1); else if (kind === "department") base.department = s(A.dep); else if (kind === "employee") base.employee = s(await A.employee("Sam Hill")); else if (kind === "member") base.member = A.M.staff.email; else if (kind === "account") base.account = "5000"; else if (kind === "salesOrder") base.salesOrder = s((await A.c.salesOrders.insertOne({ orgId: A.orgId, departmentId: A.dep, orderNumber: "SO-T1", contactId: new KIT.ObjectId(await refFor("contact")), status: "DRAFT", channel: "MANUAL", currency: "USD", lines: [{ sku: "DS-1", description: "Drop item", productId: new KIT.ObjectId(await refFor("product")), quantity: 1, unitPrice: 9 }], total: 9, deletedAt: null, createdAt: day() })).insertedId); else if (kind === "bankSource") base.bankSource = s((await A.c.db.collection("bk_sources").insertOne({ orgId: A.orgId, type: "BANK_ACCOUNT", status: "ACTIVE", name: "Main bank", currency: "USD" })).insertedId);
  else if (kind === "project") base.project = s((await A.c.projects.insertOne({ orgId: A.orgId, departmentId: A.dep, name: "House", status: "ACTIVE", createdAt: day() })).insertedId); else if (kind === "task") base.task = s((await A.c.tasks.insertOne({ orgId: A.orgId, departmentId: A.dep, projectId: new KIT.ObjectId(await refFor("project")), title: "Dig", status: "TODO", deletedAt: null, createdAt: day() })).insertedId);
  else if (TYPES[kind]) { const r = await make(kind); base[kind] = r?.id; } else return null;
  return base[kind];
}
const SPECIAL = {};
/** What only a person would know: a real customs code, a date in the past for something that has happened, two different people. */
const FIX = { lease: async () => ({ endDate: day(300) }), contract: async () => ({ supplierId: await refFor("supplier"), endDate: day(300) }), rfid: async () => ({ epc: "E2801160600002084F1A2B3C" }), consign: async () => ({ supplierId: await refFor("supplier") }), dropship: async () => ({ salesOrderId: await refFor("salesOrder"), costs: [{ sku: "DS-1", unitPrice: 5 }] }), tradeItem: async () => ({ hsCode: "84713000", origin: "US" }), eco: async () => ({ parts: [{ productId: (base.part ||= String(await A.product("Part one"))), quantity: 2 }] }), plan: async () => ({ contactId: await refFor("contact"), startDate: day(-5), endDate: day(200) }), ptime: async () => ({ date: day(-1) }), review: async () => ({ reviewerEmail: A.M.lead.email }), svc: async () => ({ endDate: day(370) }), social: async () => ({ accountId: "123456789", pageToken: "top-secret-value", appSecret: "top-secret-value" }), mapitem: async () => ({ points: "31.5204, 74.3587" }), report: async () => ({ dataset: "invoices" }), dwh: async () => ({ bucket: "my-bucket-1" }), dsar: async () => ({ received: day(-1) }), consent: async () => ({ given: day(-1) }), breach: async () => ({ foundAt: new Date(Date.now() - 3600000).toISOString() }) };
async function valueFor(f, type) {
  switch (f.t) {
    case "text": return f.k === "months" ? null : /country/i.test(f.k) ? "US" : `T ${type}`; case "long": return "Long text"; case "tel": return "+1 555 0100"; case "int": return f.k === "year" ? 2027 : 2; case "num": case "money": return /lat|lng/i.test(f.k) ? 10 : 5; case "pct": return 10; case "bool": return true; case "date": return day(10); case "month": return "2027-02"; case "datetime": return `${day(3)}T10:00:00Z`; case "email": return `p${Math.random().toString(36).slice(2, 8)}@x.example`; case "url": return "https://example.com/x"; case "cur": return "USD"; case "sel": return f.d ?? f.o[0][0]; case "secret": return "top-secret-value"; case "json": return {}; case "ref": return refFor(f.to); case "refs": { const x = await refFor(f.to); return x ? [x] : []; }
    case "lines": { const o = {}; for (const g of f.of) { const v = await valueFor(g, type); if (v !== null && v !== undefined) o[g.k] = v; } return [o]; }
    default: return SPECIAL[f.k] ?? null;
  }
}
async function valuesFor(type, all = false) { const v = {}; for (const f of TYPES[type].f) if (f.req || (all && !["ref", "refs"].includes(f.t))) { const x = await valueFor(f, type); if (x !== null && x !== undefined) v[f.k] = x; } return FIX[type] ? { ...v, ...(await FIX[type]()) } : v; }
async function make(type) { if (made[type]) return made[type]; const v = await valuesFor(type); const r = await A.api("owner", "POST", `${TYPES[type].area}/records/${type}`, {}, { values: v }); if (r.error) { errors.push(`${type}: ${r.error}`); return null; } made[type] = r.item; return r.item; }

test("every record type can be made with only its required fields, is listed, read, changed and exported", async () => {
  for (const [type, d] of Object.entries(TYPES)) {
    if (d.system) { no(await A.api("owner", "POST", `${d.area}/records/${type}`, {}, { values: {} })); continue; }
    const it = await make(type); if (!it) continue; assert.equal(it.status, d.start, type); assert.match(it.no, /^[A-Z]+-\d{5}$/);
    const l = ok(await A.api("owner", "GET", `${d.area}/records/${type}`), `list ${type}`); assert.ok(l.items.some((x) => x.id === it.id), type);
    const g = ok(await A.api("owner", "GET", `${d.area}/records/${type}/${it.id}`)); assert.equal(g.item.id, it.id);
    const e = ok(await A.api("owner", "GET", `${d.area}/export/${type}`), `export ${type}`); assert.ok(e.csv.includes(it.no), type);
    assert.ok(!JSON.stringify([l, g, e]).includes("top-secret-value"), `${type} leaks a secret`);
    if (it.canEdit) { const f = d.f.find((x) => ["long", "text"].includes(x.t) && x.k !== d.unique && !/country|code|origin|no$/i.test(x.k)); if (f) { const u = await A.api("owner", "PUT", `${d.area}/records/${type}/${it.id}`, {}, { values: { [f.k]: "Changed text" }, rev: g.item.rev }); if (u.error) errors.push(`${type} change: ${u.error}`); else { assert.equal(u.item[f.k], "Changed text", type); no(await A.api("owner", "PUT", `${d.area}/records/${type}/${it.id}`, {}, { values: { [f.k]: "Old copy" }, rev: g.item.rev }), /Someone else/); } } }
  }
  assert.deepEqual(errors, []);
});

test("no field has a name the system itself uses, and every link points to something that exists", () => {
  const own = new Set(["id", "no", "status", "log", "createdBy", "createdAt", "updatedAt", "rev", "actions", "canEdit", "saved", "orgId"]);
  for (const [t, d] of Object.entries(TYPES)) { for (const f of d.f) assert.ok(!own.has(f.k), `${t}.${f.k}`); for (const [n, a] of Object.entries(d.a)) assert.ok(["edit", "approve", "self"].includes(a.need) && a.from.length, `${t}.${n}`); }
});

test("another company never sees, changes, deletes or acts on a record, and can't link to it", async () => {
  for (const [type, d] of Object.entries(TYPES)) {
    const it = made[type]; if (!it) continue; const p = `${d.area}/records/${type}/${it.id}`;
    assert.equal((await B.api("owner", "GET", p)).status, 404, type); assert.equal((await B.api("owner", "PUT", p, {}, { values: {} })).status, 404); assert.equal((await B.api("owner", "DELETE", p)).status, 404); for (const a of Object.keys(d.a)) assert.equal((await B.api("owner", "POST", `${p}/${a}`)).status, 404, `${type}.${a}`);
    assert.equal(ok(await B.api("owner", "GET", `${d.area}/records/${type}`)).total, 0);
    const v = await valuesFor(type); if (d.f.some((f) => f.req && (f.t === "ref" || f.t === "refs" || (f.t === "lines" && f.of.some((g) => g.req && g.t === "ref" && g.to !== "account"))) && f.to !== "account")) no(await B.api("owner", "POST", `${d.area}/records/${type}`, {}, { values: v }), /wasn't found|isn't yours|isn't an active member|doesn't exist/, type);
  }
});

test("a person without the role or the department can't write; every refusal is a clear 4xx", async () => {
  for (const [type, d] of Object.entries(TYPES)) {
    if (d.self || d.system) continue; const v = await valuesFor(type);
    for (const who of ["none", ...(d.f.some((f) => f.k === "departmentId" && f.req) ? ["other"] : [])]) { const r = await A.api(who, "POST", `${d.area}/records/${type}`, {}, { values: v }); assert.ok(r.error && r.status >= 400 && r.status < 500, `${who} made a ${type}`); if (made[type]) { const x = await A.api(who, "DELETE", `${d.area}/records/${type}/${made[type].id}`); assert.ok(x.error, `${who} deleted a ${type}`); for (const a of Object.entries(d.a)) if (a[1].need !== "self") assert.ok((await A.api(who, "POST", `${d.area}/records/${type}/${made[type].id}/${a[0]}`)).error, `${who} ran ${type}.${a[0]}`); } }
  }
});

test("bad input: wrong kinds of values, very large values and tricks are refused, never a crash", async () => {
  const BAD = [null, [], {}, "x".repeat(400000), { $gt: "" }, -1, 1e308, "NaN", "<script>alert(1)</script>", ["a", { $ne: 1 }], true, "0000-00-00", "../../etc/passwd", "__proto__"];
  for (const [type, d] of Object.entries(TYPES)) {
    if (d.system) continue; const good = await valuesFor(type, true);
    for (const f of d.f) for (const b of BAD) { let r; try { r = await KIT.create(A.as("owner"), type, { ...good, [f.k]: b }); } catch (e) { assert.fail(`${type}.${f.k} = ${JSON.stringify(b)?.slice(0, 40)} crashed: ${e.stack.split("\n").filter((l) => /src.lib|Error/.test(l)).slice(0, 4).join(" ")}`); } if (r.error) assert.ok(r.status >= 400 && r.status < 500, `${type}.${f.k}: ${r.status} ${r.error}`); else assert.ok(!JSON.stringify(r).includes('"$'), `${type}.${f.k} kept an operator`); }
  }
  for (const p of ["finance", "nope/records/x", "finance/records/__proto__", "finance/records/constructor", "finance/report/constructor", "finance/do/__proto__", "finance/records/budget/abc", "finance/records/budget/abc/approve", "privacy/records/budget", "finance/lookup/constructor"]) for (const m of ["GET", "POST", "PUT", "DELETE"]) { const r = await A.api("owner", m, p); assert.ok(r?.error && r.status < 500, `${m} ${p}`); }
});

test("a repeated press makes one record, and two people changing at once: one is told", async () => {
  const v = await valuesFor("ncr"); const p = "quality/records/ncr"; const many = await Promise.all(Array.from({ length: 12 }, () => A.api("owner", "POST", p, {}, { values: v, opId: "press-0001" }))); many.forEach((r) => ok(r)); assert.equal(new Set(many.map((r) => r.item.id)).size, 1);
  const it = many[0].item; const two = await Promise.all(["a", "b", "c", "d"].map((x) => A.api("owner", "PUT", `${p}/${it.id}`, {}, { values: { title: x }, rev: it.rev }))); assert.equal(two.filter((r) => !r.error).length, 1);
  const del = ok(await A.api("owner", "POST", p, {}, { values: v })); ok(await A.api("owner", "DELETE", `${p}/${del.item.id}`)); assert.equal((await A.api("owner", "GET", `${p}/${del.item.id}`)).status, 404);
});

test("every report opens for the owner and answers without an error, also in an empty company", async () => {
  for (const co of [A, B]) for (const [area, reps] of Object.entries(KIT.REPORTS)) for (const name of Object.keys(reps)) { let r; try { r = await co.rep(area, name, {}); } catch (e) { assert.fail(`${area}.${name} crashed: ${e.stack.split("\n").slice(0, 3).join(" ")}`); } if (r?.error) assert.ok(r.status >= 400 && r.status < 500, `${area}.${name}: ${r.error}`); }
  for (const [area, dos] of Object.entries(KIT.DO)) for (const name of Object.keys(dos)) for (const b of [{}, { id: "x", ids: [{}], values: null }, { projectId: { $ne: 1 }, months: "x", month: 5 }]) { let r; try { r = await B.run(area, name, b); } catch (e) { assert.fail(`${area}.${name} crashed: ${e.stack.split("\n").slice(0, 3).join(" ")}`); } if (r?.error) assert.ok(!r.status || r.status < 503 || r.code === "LISTS", `${area}.${name}: ${r.error}`); }
});

test("no action saves its result under the name of a field, so nothing a person typed is ever hidden", async () => {
  const { readFile, readdir } = await import("node:fs/promises"); const dir = new URL("../src/lib/erp/", import.meta.url); const src = (await Promise.all((await readdir(dir)).map((f) => readFile(new URL(f, dir), "utf8")))).join("\n"); const fine = { dsar: ["email"], vehicle: ["fuel"] };
  for (const [t, d] of Object.entries(TYPES)) { const i = src.indexOf(`H.${t} = {`); if (i < 0) continue; const ends = ["\nH.", "\nREPORTS."].map((x) => src.indexOf(x, i + 5)).filter((x) => x > 0); const body = src.slice(i, Math.min(...ends, src.length)); const saved = new Set([...body.matchAll(/"s\.([a-zA-Z]+)/g)].map((m) => m[1])); const hit = d.f.map((x) => x.k).filter((k) => saved.has(k) && !fine[t]?.includes(k)); assert.deepEqual(hit, [], `${t} hides a field`); }
  const pre = Object.values(TYPES).map((d) => d.pre); assert.equal(new Set(pre).size, pre.length, "every kind of record has its own number");
});
test("every alert leads to a screen and section that exist", async () => {
  const fs = await import("node:fs"); const path = await import("node:path"); const { NAV_ITEMS } = await import("../src/lib/navigation/navItems.js"); const { linkTo } = await import("../src/lib/erp/kit.js"); const keys = new Set(NAV_ITEMS.map((x) => x.key)); const files = [...fs.readdirSync("src/lib/erp").map((f) => path.join("src/lib/erp", f)), "src/lib/support/shop.js"].filter((f) => f.endsWith(".js")); let n = 0;
  const sections = { crm: "src/components/business/CRMView.js", procurement: "src/components/business/ProcurementView.js" };
  for (const f of files) for (const m of fs.readFileSync(f, "utf8").matchAll(/view: "([A-Za-z:]+)"/g)) { const [v, part] = m[1].split(":"); assert.ok(keys.has(v), `${f}: ${m[1]}`); if (part) assert.match(fs.readFileSync(sections[v], "utf8"), new RegExp(`useErpSection\\([^)]*"${part}"`), m[1]); n += 1; }
  assert.ok(n > 30); assert.equal(linkTo("crm:orders", "ab"), "/business?view=crm&section=orders&record=ab"); assert.equal(linkTo("fleet"), "/business?view=fleet"); assert.equal(linkTo(null, "ab"), "/business");
});
