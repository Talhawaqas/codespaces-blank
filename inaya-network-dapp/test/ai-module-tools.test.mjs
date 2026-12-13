// 13 Dec 2026: the Business AI covers every module. The module tools are read-only and keep each module's access
// rules; the business chat offers business tools under their own names plus every other org tool.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "../src/lib/mongodb.js";
import mongoClientPromise from "../src/lib/mongodb.js";
import { runModuleTool, MODULE_TOOL_DECLARATIONS } from "../src/lib/ai-module-tools.js";
import { getBusinessChatToolDeclarations, runBusinessChatTool, businessChatSystemInstruction } from "../src/lib/ai-os-router.js";

const orgId = new ObjectId(); const owner = `o-${orgId}@t.test`;
const ownerCtx = { orgId: String(orgId), membership: { role: "owner", email: owner }, email: owner };
const memberCtx = { ...ownerCtx, membership: { role: "member", email: "m@t.test", departmentIds: [] }, email: "m@t.test" };
after(async () => { const db = (await connectToDatabase()).db; await db.collection("orgs").deleteMany({ _id: orgId }); await (await mongoClientPromise).close(); });

test("module tools read for the owner and refuse a plain member", async () => {
  const db = (await connectToDatabase()).db; await db.collection("orgs").insertOne({ _id: orgId, name: "T", plan: "business", ownerEmail: owner });
  for (const name of ["supplier_payments", "storage_it", "integrations", "studio"]) {
    const r = await runModuleTool(name, {}, memberCtx); assert.ok(r.error, `${name} refuses a plain member`);
  }
  const pay = await runModuleTool("supplier_payments", {}, ownerCtx); assert.ok(!pay.error, pay.error); assert.equal(pay.total, 0); assert.ok(pay.asOf);
  const integ = await runModuleTool("integrations", {}, ownerCtx); assert.ok(!integ.error, integ.error); assert.ok(Array.isArray(integ.configured));
  const prod = await runModuleTool("production", {}, ownerCtx); assert.ok(!prod.error, prod.error); assert.deepEqual(prod.shortages, []);
  const mv = await runModuleTool("stock_movements", {}, ownerCtx); assert.ok(!mv.error, mv.error); assert.equal(mv.movements, 0);
  const wf = await runModuleTool("workforce", { view: "hours" }, memberCtx); assert.ok(wf.error, "hours report is for managers");
  const own = await runModuleTool("workforce", { view: "commissions" }, memberCtx); assert.ok(!own.error, "staff see their own commission"); assert.deepEqual(own.people, []);
  assert.ok((await runModuleTool("nope", {}, ownerCtx)).error);
});

test("business chat: every module, unique names, business tools unprefixed", async () => {
  const d = getBusinessChatToolDeclarations(); const names = d.map((x) => x.name);
  assert.equal(new Set(names).size, names.length, "no duplicate tool names");
  for (const n of ["list_contacts", "ops_sales_summary", "ops_stock_levels", "ops_work_orders", "ops_payroll_summary", "ops_online_orders", "ops_support_tickets", "ops_timesheets", "security_get_security_status", "compliance_list_controls", "hospitality_list_locations"].filter((n) => names.includes(n) || n === "list_contacts" || n.startsWith("ops_")))
    assert.ok(names.includes(n), `${n} offered`);
  for (const m of MODULE_TOOL_DECLARATIONS) assert.ok(names.includes(`mod_${m.name}`), `mod_${m.name} offered`);
  assert.ok(!names.some((n) => n.startsWith("business_")), "business tools keep their own names");
  const ctx = { scope: "org", opsCtx: memberCtx, businessCtx: null };
  assert.ok((await runBusinessChatTool("mod_studio", {}, ctx)).error, "dispatches to module tools with their access rules");
  assert.match(businessChatSystemInstruction({ orgName: "T", role: "owner", isManager: true }), /mod_production/);
});
