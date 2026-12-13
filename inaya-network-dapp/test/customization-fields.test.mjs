// test/customization-fields.test.mjs -- Customization Studio SOW phase D: typed custom fields.
// Definitions (types, keys locked, no deletes, options locked), values (validation, required, references scoped to the
// company, archived read-only, managers-only fields), two-tenant isolation, department access, search, CSV export safety,
// and that values survive renames, archival and a Studio reset. Test database only; every fixture is removed afterwards.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { getOrgCollections } from "../src/lib/orgs.js";
import * as F from "../src/lib/customization/fields.js";
import * as S from "../src/lib/customization/studio.js";

const RUN = randomUUID().slice(0, 8);
const made = []; let c; let A, B, deptA, deptA2, custA, custA2, custB, supA, empA;
const owner = { role: "owner", email: `o-${RUN}@fixture-shop.co` };
const ctx = (orgId, m = owner) => ({ orgId, membership: m, actorEmail: m.email || `x-${RUN}@fixture-shop.co` });

before(async () => {
  c = await getOrgCollections();
  const mk = async (n) => { const id = (await c.orgs.insertOne({ name: `${n} ${RUN}`, ownerEmail: owner.email, plan: "business", createdAt: new Date().toISOString() })).insertedId; made.push(id); return String(id); };
  A = await mk("A"); B = await mk("B");
  deptA = new ObjectId(); deptA2 = new ObjectId();
  const ins = async (coll, doc) => String((await c[coll].insertOne({ fieldsTest: RUN, deletedAt: null, createdAt: new Date(), ...doc })).insertedId);
  custA = await ins("crmContacts", { orgId: new ObjectId(A), departmentId: deptA, name: "Ali", type: "CUSTOMER" });
  custA2 = await ins("crmContacts", { orgId: new ObjectId(A), departmentId: deptA2, name: "Sara", type: "CUSTOMER" });
  custB = await ins("crmContacts", { orgId: new ObjectId(B), departmentId: new ObjectId(), name: "Other", type: "CUSTOMER" });
  supA = await ins("suppliers", { orgId: new ObjectId(A), departmentId: deptA, name: "Supply Co" });
  empA = await ins("employees", { orgId: new ObjectId(A), departmentId: deptA, fullName: "Hina", memberEmail: `hina-${RUN}@fixture-shop.co` });
});
after(async () => {
  const ids = made.map((x) => new ObjectId(x));
  for (const coll of ["crmContacts", "suppliers", "employees"]) await c[coll].deleteMany({ fieldsTest: RUN });
  await c.orgs.deleteMany({ _id: { $in: ids } });
  await c.db.collection("org_branding").deleteMany({ orgId: { $in: ids } });
  await c.db.collection("org_activity").deleteMany({ orgId: { $in: ids } });
});

test("definitions: types allowlisted, keys from names, options required for a choice list, refs need a target", () => {
  assert.throws(() => F.validateDefinitions("customer", [{ label: "Script", type: "code" }]), /type must be one of/);
  assert.throws(() => F.validateDefinitions("invoice", []), /Unknown record type/);
  assert.throws(() => F.validateDefinitions("customer", [{ label: "Tier", type: "select", options: [] }]), /at least one choice/);
  assert.throws(() => F.validateDefinitions("customer", [{ label: "Link", type: "ref", refEntity: "ledger" }]), /links to/);
  assert.throws(() => F.validateDefinitions("customer", [{ label: "X", type: "text", key: "f_forged" }]), /Unknown field/);
  const out = F.validateDefinitions("customer", [{ label: "Loyalty <b>tier</b>", type: "select", options: ["Gold", "Silver", "Gold"] }, { label: "Since", type: "date", defaultValue: "2026-01-31" }]);
  assert.equal(out[0].key, "f_loyalty_b_tier_b"); assert.equal(out[0].label, "Loyalty b tier /b");
  assert.deepEqual(out[0].options.map((o) => o.value), ["gold", "silver"]);
  assert.equal(out[1].defaultValue, "2026-01-31");
  assert.throws(() => F.validateDefinitions("customer", [{ label: "Since", type: "date", defaultValue: "2026-02-30" }]), /YYYY-MM-DD/);
});

test("schema evolution: type locked, fields cannot be deleted (archive instead), used choices cannot be removed", () => {
  const v1 = F.validateDefinitions("customer", [{ label: "Tier", type: "select", options: ["Gold", "Silver"] }, { label: "Visits", type: "number" }]);
  const [tier, visits] = v1;
  assert.throws(() => F.validateDefinitions("customer", [tier], v1), /cannot be deleted. Archive it/);
  assert.throws(() => F.validateDefinitions("customer", [tier, { ...visits, type: "text" }], v1), /type cannot change/);
  assert.throws(() => F.validateDefinitions("customer", [{ ...tier, options: [tier.options[0]] }, visits], v1), /cannot be removed. Rename it/);
  const v2 = F.validateDefinitions("customer", [{ ...tier, label: "Level", options: [{ value: "gold", label: "Gold+" }, tier.options[1], "Bronze"] }, { ...visits, archived: true }], v1);
  assert.equal(v2[0].key, tier.key); assert.equal(v2[0].label, "Level");
  assert.deepEqual(v2[0].options.map((o) => o.value), ["gold", "silver", "bronze"]);
  assert.equal(v2[1].archived, true);
});

test("limits: at most 40 active fields per record type", () => {
  const many = Array.from({ length: 41 }, (_, i) => ({ label: `F${i}`, type: "text" }));
  assert.throws(() => F.validateDefinitions("product", many), /40 active/);
  assert.equal(F.validateDefinitions("product", many.map((f, i) => ({ ...f, archived: i === 0 }))).length, 41);
});

test("values: typed, required, references scoped to the company, managers-only, archived read-only; tenants isolated", async () => {
  await assert.rejects(F.saveDefinitions({ ...ctx(A, { role: "member", email: "m@x.co", departmentIds: [deptA] }), entity: "customer", fields: [], version: 0 }), /owner or admin/);
  const saved = await F.saveDefinitions({ ...ctx(A), entity: "customer", version: 0, fields: [
    { label: "Tier", type: "select", options: ["Gold", "Silver"], searchable: true },
    { label: "Visits", type: "number" }, { label: "VIP", type: "boolean" }, { label: "Since", type: "date" },
    { label: "Notes", type: "text", searchable: true }, { label: "Main supplier", type: "ref", refEntity: "supplier" },
    { label: "Credit note", type: "text", visibility: "managers" },
  ] });
  assert.equal(saved.version, 1);
  await assert.rejects(F.saveDefinitions({ ...ctx(A), entity: "customer", version: 0, fields: saved.fields }), (e) => e.code === "CONFLICT");
  const k = Object.fromEntries(saved.fields.map((f) => [f.label, f.key]));

  const r = await F.setValues({ ...ctx(A), entity: "customer", recordId: custA, values: { [k.Tier]: "gold", [k.Visits]: "1,204", [k.VIP]: true, [k.Since]: "2025-06-01", [k.Notes]: "=HYPERLINK(\"x\")", [k["Main supplier"]]: supA, [k["Credit note"]]: "30 days" } });
  assert.equal(r.changed.length, 7);
  const got = await F.getValues({ ...ctx(A), entity: "customer", recordId: custA });
  assert.equal(got.values[k.Visits], 1204); assert.equal(got.labels[k["Main supplier"]], "Supply Co");

  await assert.rejects(F.setValues({ ...ctx(A), entity: "customer", recordId: custA, values: { [k.Tier]: "platinum" } }), /listed options/);
  await assert.rejects(F.setValues({ ...ctx(A), entity: "customer", recordId: custA, values: { [k.Visits]: "lots" } }), /must be a number/);
  await assert.rejects(F.setValues({ ...ctx(A), entity: "customer", recordId: custA, values: { [k.Since]: "31/01/2026" } }), /YYYY-MM-DD/);
  await assert.rejects(F.setValues({ ...ctx(A), entity: "customer", recordId: custA, values: { f_unknown: 1 } }), /Unknown field/);
  await assert.rejects(F.setValues({ ...ctx(A), entity: "customer", recordId: custA, values: { [k["Main supplier"]]: custB } }), /not found in this company/, "a reference to another company's record is refused");

  // another company: cannot read or write company A's record, and sees none of A's definitions
  await assert.rejects(F.getValues({ ...ctx(B), entity: "customer", recordId: custA }), /not found/);
  await assert.rejects(F.setValues({ ...ctx(B), entity: "customer", recordId: custA, values: { [k.Tier]: "silver" } }), /not found/);
  assert.equal((await F.getDefinitions({ ...ctx(B), entity: "customer" })).entities.customer.length, 0);

  // a member of department A: sees the record without the managers-only field and cannot write it; no access to department A2
  const mem = { role: "member", email: `m-${RUN}@fixture-shop.co`, departmentIds: [deptA] };
  const seen = await F.getValues({ ...ctx(A, mem), entity: "customer", recordId: custA });
  assert.ok(!(k["Credit note"] in seen.values)); assert.ok(!seen.fields.some((f) => f.key === k["Credit note"]));
  await assert.rejects(F.setValues({ ...ctx(A, mem), entity: "customer", recordId: custA, values: { [k["Credit note"]]: "x" } }), /Unknown field/);
  await F.setValues({ ...ctx(A, mem), entity: "customer", recordId: custA, values: { [k.Visits]: 5 } });
  await assert.rejects(F.getValues({ ...ctx(A, mem), entity: "customer", recordId: custA2 }), /do not have access/);

  // search respects department access too
  assert.deepEqual((await F.searchValues({ ...ctx(A), entity: "customer", q: "gold" })).ids, [custA]);
  await F.setValues({ ...ctx(A), entity: "customer", recordId: custA2, values: { [k.Tier]: "gold" } });
  assert.equal((await F.searchValues({ ...ctx(A), entity: "customer", q: "Gold" })).ids.length, 2);
  assert.deepEqual((await F.searchValues({ ...ctx(A, mem), entity: "customer", q: "Gold" })).ids, [custA]);
  assert.equal((await F.searchValues({ ...ctx(B), entity: "customer", q: "Gold" })).ids.length, 0);

  // archive "Visits", rename "Tier", make "VIP" required: values survive and archived is read-only; a Studio reset does not touch them
  const defs2 = saved.fields.map((f) => (f.key === k.Visits ? { ...f, archived: true } : f.key === k.Tier ? { ...f, label: "Level" } : f.key === k.VIP ? { ...f, required: true } : f));
  await F.saveDefinitions({ ...ctx(A), entity: "customer", version: 1, fields: defs2 });
  await S.resetToDefaults(ctx(A));
  const after2 = await F.getValues({ ...ctx(A), entity: "customer", recordId: custA });
  assert.equal(after2.values[k.Visits], 5, "archived values are kept and still shown");
  assert.equal(after2.fields.find((f) => f.key === k.Tier).label, "Level");
  await assert.rejects(F.setValues({ ...ctx(A), entity: "customer", recordId: custA, values: { [k.Visits]: 6 } }), /archived/);
  await assert.rejects(F.setValues({ ...ctx(A), entity: "customer", recordId: custA, values: { [k.VIP]: null } }), /required/);
  await assert.rejects(F.setValues({ ...ctx(A), entity: "customer", recordId: custA2, values: { [k.Notes]: "hello" } }), /VIP is required/);

  // CSV export: owner only, archived columns included, formula cells neutralised
  await assert.rejects(F.exportValues({ ...ctx(A, mem), entity: "customer" }), /owner or admin/);
  const { csv } = await F.exportValues({ ...ctx(A), entity: "customer" });
  assert.match(csv, /Visits \(archived\)/); assert.match(csv, /"'=HYPERLINK\(""x""\)"/); assert.match(csv, /Gold/);
  assert.doesNotMatch(csv, /Other/);
});

test("employees: only HR managers can read or change custom fields (the employee can read their own)", async () => {
  const saved = await F.saveDefinitions({ ...ctx(A), entity: "employee", version: (await F.getDefinitions(ctx(A))).version, fields: [{ label: "Shirt size", type: "select", options: ["S", "M", "L"] }] });
  const key = saved.fields[0].key;
  await F.setValues({ ...ctx(A), entity: "employee", recordId: empA, values: { [key]: "m" } });
  const other = { role: "member", email: `z-${RUN}@fixture-shop.co`, departmentIds: [deptA] };
  await assert.rejects(F.getValues({ ...ctx(A, other), entity: "employee", recordId: empA }), /HR managers/);
  const self = { role: "member", email: `hina-${RUN}@fixture-shop.co`, departmentIds: [deptA] };
  assert.equal((await F.getValues({ ...ctx(A, self), entity: "employee", recordId: empA })).values[key], "m");
  await assert.rejects(F.setValues({ ...ctx(A, self), entity: "employee", recordId: empA, values: { [key]: "l" } }), /HR managers/);
  const hr = { role: "member", hrRole: "manager", email: `hr-${RUN}@fixture-shop.co`, departmentIds: [] };
  await F.setValues({ ...ctx(A, hr), entity: "employee", recordId: empA, values: { [key]: "l" } });
});

test("csvCell neutralises formulas and quotes separators", () => {
  assert.equal(F.csvCell("=1+1"), "'=1+1"); assert.equal(F.csvCell("-2"), "'-2"); assert.equal(F.csvCell("@SUM"), "'@SUM");
  assert.equal(F.csvCell("a,b"), '"a,b"'); assert.equal(F.csvCell(null), ""); assert.equal(F.csvCell(12), "12");
});
