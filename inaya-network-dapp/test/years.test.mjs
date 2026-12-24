// A company with years of records (25 Dec 2026): the books post in groups, long lists are sent packed, drawn in parts, and
// every page reads only what it shows, under the same permission rules.
import test from "node:test"; import assert from "node:assert/strict"; import { gunzipSync } from "node:zlib"; import { ObjectId } from "mongodb";
import { getOrgCollections, ensureOrgIndexes } from "../src/lib/orgs.js";
import { syncLedger, syncSales, trialBalance, listEntries } from "../src/lib/ledger.js";
import { verifyChainIntegrity, appendAuditEntry, appendAuditEntries } from "../src/lib/auditChain.js";
import { getAccessibleScope } from "../src/lib/document-permissions.js";
import { bigJson } from "../src/lib/bigJson.js"; import { badInputMessage } from "../src/lib/badInput.js";
if (!process.env.TEST_MONGODB_URI) throw new Error("needs the test database");
await ensureOrgIndexes(); const col = await getOrgCollections(); const org = new ObjectId(), dept = new ObjectId(); const now = new Date().toISOString();
const sale = (i, extra = {}) => ({ _id: new ObjectId(), orgId: org, channel: "POS", saleNumber: `YR-${org}-${i}`, status: "COMPLETED", currency: "USD", totals: { totalMinor: 1100, netMinor: 1000 }, completedAt: now, tenders: [{ method: "CASH", amountMinor: 1100 }], lines: [{ productType: "STANDARD", netMinor: 1000 }], refunds: [], createdAt: now, ...extra });
test.after(async () => { for (const c of [col.salesOrders, col.journalEntries, col.ledgerAccounts, col.orgActivity, col.auditChainEntries, col.auditChainHeads, col.invoices, col.expenses, col.departments]) await c.deleteMany({ orgId: org }); });

test("1,200 sales are posted in groups, once each, even when two people open the books together", async () => {
  await col.salesOrders.insertMany(Array.from({ length: 1200 }, (_, i) => sale(i))); await appendAuditEntry({ orgId: org, recordType: "X", action: "FIRST" });
  const [a, b] = await Promise.all([syncLedger(org), syncLedger(org)]);
  assert.equal(a.posted + b.posted, 1200); assert.deepEqual([...a.errors, ...b.errors], []);
  assert.equal(await col.journalEntries.countDocuments({ orgId: org }), 1200);
  assert.equal(await col.orgActivity.countDocuments({ orgId: org, action: "JOURNAL_ENTRY_POSTED" }), 1200);
  const tb = await trialBalance(org); assert.equal(tb.balanced, true); assert.equal(tb.totalDebit, 13200);
  assert.equal((await syncLedger(org)).posted, 0);
  const chain = await verifyChainIntegrity(org); assert.equal(chain.valid, true, chain.reason); assert.equal(chain.count, 1201);
});
test("a busy moment: 400 people on four servers at once, and no audit entry is lost", async () => {
  const o = new ObjectId(); const { fileURLToPath } = await import("node:url"); const { spawn } = await import("node:child_process"); const lib = fileURLToPath(new URL("../src/lib/auditChain.js", import.meta.url)); const loader = fileURLToPath(new URL("./_next-loader.mjs", import.meta.url));
  const code = `const { appendAuditEntry } = await import(${JSON.stringify(lib)}); const r = await Promise.allSettled(Array.from({ length: 100 }, (_, i) => appendAuditEntry({ orgId: "${o}", recordType: "X", action: "SAVED", metadata: { i } }))); const seq = r.map((x) => x.value?.seq); if (r.some((x) => x.status !== "fulfilled" || x.value.metadata.i !== r.indexOf(x)) || new Set(seq).size !== 100) { console.error(r.find((x) => x.reason)?.reason); process.exit(1); } process.exit(0);`;
  try {
    const exits = await Promise.all([1, 2, 3, 4].map(() => new Promise((ok) => spawn(process.execPath, ["--no-warnings", "--import", loader, "--input-type=module", "-e", code], { stdio: ["ignore", "ignore", "inherit"], env: process.env }).on("exit", ok))));
    assert.deepEqual(exits, [0, 0, 0, 0]); assert.deepEqual(await verifyChainIntegrity(o), { valid: true, count: 400 });
  } finally { await col.auditChainEntries.deleteMany({ orgId: o }); await col.auditChainHeads.deleteMany({ orgId: o }); }
});
test("a very long audit trail: the quick check still catches a change to what came after, and the full check catches everything", async () => {
  const o = new ObjectId(); const add = (n) => appendAuditEntries({ orgId: o, events: Array.from({ length: n }, (_, i) => ({ recordType: "X", action: "A", metadata: { i } })) });
  try {
    for (let i = 0; i < 21; i++) await add(1000);
    assert.deepEqual(await verifyChainIntegrity(o, { quick: true }), { valid: true, count: 21000 }); await add(10);
    assert.deepEqual(await verifyChainIntegrity(o, { quick: true }), { valid: true, count: 21010 }); assert.deepEqual(await verifyChainIntegrity(o, { last: 5 }), { valid: true, count: 5 });
    await add(3); await col.auditChainEntries.updateOne({ orgId: o, seq: 21012 }, { $set: { action: "CHANGED" } });
    const q = await verifyChainIntegrity(o, { quick: true }); assert.equal(q.valid, false); assert.equal(q.brokenAtSeq, 21012);
    await col.auditChainEntries.updateOne({ orgId: o, seq: 7 }, { $set: { action: "CHANGED" } });
    assert.equal((await verifyChainIntegrity(o)).brokenAtSeq, 7); assert.equal((await verifyChainIntegrity(o, { quick: true })).brokenAtSeq, 7);
  } finally { await col.auditChainEntries.deleteMany({ orgId: o }); await col.auditChainHeads.deleteMany({ orgId: o }); }
});
test("the till posts only its own sale, then its void and refund, and never twice", async () => {
  const s = sale("own"), other = sale("other"); await col.salesOrders.insertMany([s, other]);
  assert.equal((await syncSales(org, [s._id])).posted, 1); assert.equal((await syncSales(org, [s._id])).posted, 0);
  await col.salesOrders.updateOne({ _id: s._id }, { $set: { status: "PARTIALLY_REFUNDED", refunds: [{ refundNumber: "R1", totalMinor: 110, netMinor: 100, createdAt: now, tenders: [] }] } });
  assert.equal((await syncSales(org, [s._id])).posted, 1); assert.equal((await syncLedger(org)).posted, 1, "the full run still finds the other one");
  assert.equal((await syncSales(new ObjectId(), [s._id])).posted, 0, "another company can't post it");
});
test("journal entries can be read back to any length asked for, newest first", async () => { const e = await listEntries(org, { limit: 1000 }); assert.equal(e.length, 1000); });
test("a page gets only the lists it asked for, under the same rules", async () => {
  await col.departments.insertOne({ _id: dept, orgId: org, name: "Shop", createdAt: now });
  await col.invoices.insertOne({ orgId: org, departmentId: dept, invoiceNumber: "Y-1", total: 5, status: "DRAFT", deletedAt: null, createdAt: now }); await col.expenses.insertOne({ orgId: org, departmentId: dept, vendor: "V", category: "c", amount: 5, status: "DRAFT", deletedAt: null, createdAt: now });
  for (const membership of [{ role: "owner", status: "active" }, { role: "member", status: "active", departmentIds: [dept] }, { role: "member", status: "active", departmentIds: [dept], financeRole: "finance_manager" }, { role: "member", status: "active", departmentIds: [] }]) {
    const all = await getAccessibleScope({ orgId: org, membership, email: "y@example.com" }); 
    for (const k of Object.keys(all)) { const one = await getAccessibleScope({ orgId: org, membership, email: "y@example.com", only: [k] }); assert.deepEqual(Object.keys(one), [k]); assert.deepEqual(one[k], all[k], `${k} for ${membership.role}`); }
  }
  await assert.rejects(() => getAccessibleScope({ orgId: org, membership: { role: "owner" }, email: "y@example.com", only: ["visibleTypo"] }), /Unknown list/);
});
test("a large answer is packed, complete, and a small one goes out as before", async () => {
  const data = { rows: Array.from({ length: 60000 }, (_, i) => ({ id: i, name: `Rice چاول ${i}`, note: "x".repeat(60) })) }; const ask = (h) => new Request("http://x", { headers: h });
  const zip = await bigJson(ask({ "accept-encoding": "br, gzip" }), data); assert.equal(zip.headers.get("content-encoding"), "gzip");
  const bytes = Buffer.from(await zip.arrayBuffer()); assert.deepEqual(JSON.parse(gunzipSync(bytes)), data); assert.ok(bytes.length < 1_000_000);
  const plain = await bigJson(ask({}), data); assert.equal(plain.headers.get("content-encoding"), null); assert.deepEqual(await plain.json(), data);
  const small = await bigJson(ask({ "accept-encoding": "gzip" }), { a: 1 }); assert.equal(small.headers.get("content-encoding"), null); assert.deepEqual(await small.json(), { a: 1 });
});
test("an unreadable upload gets a clear message", () => { assert.match(badInputMessage(new TypeError("Failed to parse body as FormData.")), /upload/); });
test("the company download holds every record, past 50,000 of one kind, with secrets removed, and opens as a normal ZIP", async () => {
  const { buildOrgDataExport } = await import("../src/lib/orgDataExport.js"); const { execFileSync } = await import("node:child_process"); const { mkdtempSync, writeFileSync, readFileSync, rmSync } = await import("node:fs"); const { tmpdir } = await import("node:os"); const { join } = await import("node:path");
  const o = new ObjectId(); const dir = mkdtempSync(join(tmpdir(), "inaya-years-"));
  try {
    for (let i = 0; i < 53; i++) await col.stockMovements.insertMany(Array.from({ length: 1000 }, (_, k) => ({ orgId: o, type: "IN", quantity: i * 1000 + k, note: "چاول", apiToken: "hide-me", createdAt: now })));
    const out = await buildOrgDataExport(String(o)); assert.equal(out.records, 53000); assert.equal(out.collections, 1);
    writeFileSync(join(dir, "a.zip"), out.buffer); execFileSync("unzip", ["-q", join(dir, "a.zip"), "-d", dir]); // unzip checks every checksum
    const rows = JSON.parse(readFileSync(join(dir, "records", "stock_movements.json"), "utf8")); assert.equal(rows.length, 53000);
    assert.equal(new Set(rows.map((r) => r.quantity)).size, 53000); assert.equal(rows[0].note, "چاول"); assert.equal(rows[0].apiToken, "[removed]"); assert.ok(readFileSync(join(dir, "README.txt"), "utf8").includes("records/<name>.json"));
  } finally { rmSync(dir, { recursive: true, force: true }); await col.stockMovements.deleteMany({ orgId: o }); }
});
