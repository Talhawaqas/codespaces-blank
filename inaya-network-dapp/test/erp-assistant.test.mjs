// test/erp-assistant.test.mjs -- the assistant reads the eleven ERP screens with the rights of the person who asks.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { company, wipe, ok, no, day } from "./_erp.mjs";
import { runModuleTool, MODULE_TOOL_DECLARATIONS } from "../src/lib/ai-module-tools.js";
import { ASK, RECORDS, trim } from "../src/lib/erp/assistant.js";

let A; let B; let P; const ask = (z, who, name, args) => runModuleTool(name, args, { orgId: z.ORG, membership: z.M[who], email: z.M[who].email });
before(async () => { A = await company("erp ask"); B = await company("erp ask starter", { plan: "starter", createdAt: new Date().toISOString() }); P = await company("erp ask pro", { plan: "professional", createdAt: new Date().toISOString() }); }); after(async () => { await wipe(A, B, P); });

test("every report and every kind of record answers the owner", async () => {
  for (const r of Object.keys(ASK)) { const x = ok(await ask(A, "owner", "erp_report", { report: r }), r); assert.ok(x.screen && x.asOf, r); } for (const t of RECORDS) assert.equal(typeof ok(await ask(A, "owner", "erp_records", { type: t }), t).total, "number", t);
  const d = MODULE_TOOL_DECLARATIONS.find((x) => x.name === "erp_report").description; for (const r of Object.keys(ASK)) assert.ok(d.includes(r), `${r} is offered`); no(await ask(A, "owner", "erp_report", { report: "constructor" }), /Choose a report/); no(await ask(A, "owner", "erp_records", { type: "__proto__" }), /Choose a type/);
});
test("the same limits as on screen: role, own records, no keys, only read", async () => {
  await A.add("contract", { title: "Rent", side: "OTHER", partyName: "Bay House", ownerEmail: A.M.owner.email, startDate: day(-5), endDate: day(90) }); const c = ok(await ask(A, "owner", "erp_records", { type: "contract", search: "rent" })); assert.equal(c.total, 1); assert.match(c.items[0].open, /view=sourcing&record=[0-9a-f]{24}/);
  no(await ask(A, "staff", "erp_report", { report: "cash_forecast" }), /role|access/i); no(await ask(A, "staff", "erp_records", { type: "candidate" }), /role/i); no(await ask(A, "staff", "erp_records", { type: "dsar" }), /role/i);
  await A.add("goal", { title: "Mine", email: A.M.staff.email, due: day(9) }, "staff"); assert.equal(ok(await ask(A, "staff", "erp_records", { type: "goal" })).total, 1); assert.equal(ok(await ask(A, "other", "erp_records", { type: "goal" })).total, 0, "a colleague's goal stays private");
  await A.add("carrier", { name: "Live", kind: "EASYPOST", apiKey: "EZTKsecret123" }); assert.doesNotMatch(JSON.stringify(await ask(A, "owner", "erp_records", { type: "carrier" })), /EZTKsecret/);
});
test("a package without the module gets the same answer as on screen, and long lists are cut", async () => {
  no(await ask(B, "owner", "erp_report", { report: "budget" }), /package|plan|Professional/i); no(await ask(P, "owner", "erp_report", { report: "budget" }), /Business and Enterprise/); for (const t of ["plan", "shipment", "ncr", "vehicle"]) no(await ask(P, "owner", "erp_records", { type: t }), /Business ERP and Enterprise/); const st = { cut: false }; assert.equal(trim({ rows: Array(60).fill({ a: 1, publicToken: "x", link: "y" }) }, st).rows.length, 25); assert.equal(st.cut, true); assert.deepEqual(trim({ a: 1, publicToken: "x", _b: 2 }), { a: 1 });
});
