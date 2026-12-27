// app/api/orgs/stock/[[...path]]/route.js -- Inaya Commerce Phase 3: Advanced Inventory Intelligence (Master SOW 7.x).
// Session + membership first (requireMembership also applies the License Manager gate); department and role checks are
// inside src/lib/stock-control/*. Available to every Business Workspace company (stock control is core inventory, not
// part of the paid POS add-on).
//
//   GET  availability (?warehouseId&productId)                    (on hand / reserved / available / in transit / incoming / backordered / ATP)
//   GET  transfers (?status)   POST transfers { fromWarehouseId, toWarehouseId, lines:[{productId,quantity}], neededBy?, note? }
//   POST transfers/{id}/approve | dispatch { lines? } | receive { lines:[{lineIndex,received,short?,damaged?,reason?}] } | cancel { reason } | reverse { reason }
//   GET  counts   GET counts/{id}   GET counts/{id}/export (CSV)
//   POST counts { warehouseId, scope: FULL|CYCLE, category? | productIds?, blind?, note? }
//   POST counts/{id}/scan { scanId, barcode|sku|productId, quantity? }   POST counts/{id}/set { productId, counted }   POST counts/{id}/import { csv }
//   POST counts/{id}/submit { uncountedAsZero? } | approve { reason } | reject { reason } | cancel
//   GET  settings   PUT settings { poApprovalLevels?, overReceiptPercent?, duplicatePoWindowHours? }
//   GET  supplier-items (?supplierId&productId)   PUT supplier-items { supplierId, productId, supplierSku?, price?, currency?, leadTimeDays?, moq?, orderMultiple?, preferred? }
//   POST purchase-orders/{id}/landed-charges { charges:[{type,amount,allocation,note?}] }   POST purchase-orders/{id}/amend { items?, expectedDeliveryDate?, reason }
//   GET  supplier-returns (?supplierId)   POST supplier-returns { supplierId, warehouseId, lines, reason, poId? }   POST supplier-returns/{id}/send | credit | cancel
//   POST supplier-documents/{docId}/proposal { supplierId? }   POST supplier-documents/{docId}/match { poId }   POST supplier-documents/{docId}/draft-po { supplierId, departmentId?, warehouseId, currency, lines }
//   GET  replenishment (?windowDays&warehouseId)   GET replenishment/accuracy   POST replenishment/override { productId, warehouseId, quantity, suggested, reason }
//   POST replenishment/request { productId, warehouseId, quantity, supplierId?, unitPrice?, explanation? }
//   GET  valuation
// Quality-Controlled Inventory & ATP SOW (writes need FEATURE_QUALITY_ATP and a quality role; all reads are branch-scoped):
//   POST atp/promise { warehouseId, lines:[{productId,quantity,unit?}] }   (order promise check; reserves nothing)
//   GET  quality/inspections (?status&warehouseId&productId&supplierId&page)   GET quality/inspections/{id}
//   POST quality/inspections/{id}/decide { accept?, reject?, hold?, damaged?, quarantine?, reasonCode, notes?, checklist?, sampleSize?, evidenceDocumentIds?, idempotencyKey? }
//   POST quality/inspections/{id}/approve | decline { decisionId, reason? }
//   GET  quality/policies   POST quality/policies { ... }   PUT quality/policies/{id} { ... }   POST quality/policies/{id}/deactivate
//   GET  quality/settings   PUT quality/settings { returnsRequireInspection?, inspectTransfers?, inspectionAlertHours?, highValueHoldThreshold?, supplierRejectAlertPercent?, reservationAlertDays? }
//   POST quality/status { productId, warehouseId, quantity, fromStatus, toStatus, reason, lotNumber?, idempotencyKey? }   (place / release / reclassify a hold)
//   POST quality/movements/{id}/reverse { reason }   POST quality/dispose { productId, warehouseId, quantity, fromStatus, method: WRITE_OFF|SUPPLIER_RETURN, reason, supplierId?, lotNumber? }
//   GET  quality/reports/{summary|inspections|holds|restricted|suppliers|blocked|incoming|branches|history} (?warehouseId&productId&supplierId&category&status&from&to&page)
//   GET  quality/at-risk (?warehouseId&productId)   GET quality/reconcile   GET quality/me
import { csvRows, noteExport } from "../../../../../lib/exportWatch.js";
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../../lib/orgs.js";
import { availability } from "../../../../../lib/stock-control/availability.js";
import * as TR from "../../../../../lib/stock-control/transfers.js";
import * as CT from "../../../../../lib/stock-control/counts.js";
import * as PU from "../../../../../lib/stock-control/purchasing.js";
import * as RP from "../../../../../lib/stock-control/replenish.js";
import * as Q from "../../../../../lib/stock-control/quality.js";
import { promise } from "../../../../../lib/stock-control/atp.js";
import { worksWithStock, seesStockValue, branchRows, stockProductGate, NO_STOCK, NO_VALUE } from "../../../../../lib/stock-control/access.js";
import { forViewer, costsHidden, dropCostInput, NO_COSTS } from "../../../../../lib/costVisibility.js";
import { badInput } from "../../../../../lib/badInput.js";
import { bigJson } from "../../../../../lib/bigJson.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });
const plain = (r) => (r?.error ? json({ error: r.error, ...(r.code ? { code: r.code } : {}) }, r.status || 400) : json(r));
const out = plain;
const noSupplierPrice = (r) => (Array.isArray(r) ? r.map(noSupplierPrice) : r && typeof r === "object" ? Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === "price" ? null : noSupplierPrice(v)])) : r);

async function ctx(req, orgId) {
  if (!orgId) return { error: json({ error: "orgId is required." }, 400) };
  await ensureOrgIndexes();
  const auth = await requireMembership(req, orgId);
  if (auth.error) return { error: json({ error: auth.error }, auth.status) };
  return { membership: auth.membership, actorEmail: auth.session.email };
}

export async function GET(req, { params }) {
  let who = null; const seen = (r) => (who ? forViewer(who.orgId, who.membership, r) : r); // without costs, when the owner hid them from this role
  const out = async (r) => (r?.error ? plain(r) : bigJson(req, await seen(r), { headers: { "Cache-Control": "no-store" } })); // stock lists can be large
  const json = async (d, s = 200) => NextResponse.json(await seen(d), { status: s, headers: { "Cache-Control": "no-store" } });
  params = await params; const seg = params.path || []; const path = seg.join("/");
  try {
    const qs = new URL(req.url).searchParams; const orgId = qs.get("orgId"); const c = await ctx(req, orgId); if (c.error) return c.error;
    const base = { orgId, membership: c.membership }; who = base;
    if (path !== "quality/me" && !worksWithStock(c.membership)) return out(NO_STOCK);
    if (path === "availability") return out(await availability({ orgId, membership: c.membership, warehouseId: qs.get("warehouseId"), productIds: qs.get("productId") ? [qs.get("productId")] : null }));
    if (seg[0] === "quality") {
      const f = (k) => qs.get(k) || null;
      if (path === "quality/me") return json({ enabled: await Q.qualityEnabled(orgId), role: Q.qualityRoleOf(c.membership), reasonCodes: Q.REASON_CODES });
      if (path === "quality/inspections") return out(await Q.listInspections({ ...base, status: f("status"), warehouseId: f("warehouseId"), productId: f("productId"), supplierId: f("supplierId"), page: f("page") }));
      if (seg[1] === "inspections" && seg[2] && !seg[3]) return out(await Q.getInspection({ ...base, inspectionId: seg[2] }));
      if (path === "quality/policies") return out(await Q.listPolicies({ orgId }));
      if (path === "quality/settings") return json({ settings: await Q.getQualitySettings(orgId) });
      if (path === "quality/reports/holds") return out(await Q.holdsByAge({ ...base, warehouseId: f("warehouseId") }));
      if (seg[1] === "reports" && seg[2]) return out(await Q.qualityReport({ ...base, type: seg[2], warehouseId: f("warehouseId"), productId: f("productId"), supplierId: f("supplierId"), category: f("category"), status: f("status"), from: f("from"), to: f("to"), page: f("page") }));
      if (path === "quality/at-risk") return out(await Q.ordersAtRisk({ ...base, warehouseId: f("warehouseId"), productId: f("productId") }));
      if (path === "quality/reconcile") return out(await Q.qualityReconcile(base));
    }
    if (path === "transfers") return json(await TR.listTransfers({ orgId, status: qs.get("status") }));
    if (path === "counts") return json(await CT.listCounts({ orgId }));
    if (seg[0] === "counts" && seg[1] && seg[2] === "export") { const r = await CT.exportCountCsv({ ...base, countId: seg[1] }); if (r.error) return out(r); noteExport({ orgId: base.orgId, actorEmail: c.actorEmail, what: r.filename, rows: csvRows(r.csv) }); return new NextResponse(r.csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${r.filename}"`, "Cache-Control": "no-store" } }); }
    if (seg[0] === "counts" && seg[1] && !seg[2]) return out(await CT.getCount({ ...base, countId: seg[1] }));
    if (path === "settings") return json({ settings: await PU.getStockSettings(orgId) });
    if (path === "supplier-items") { const r = await PU.listSupplierItems({ orgId, supplierId: qs.get("supplierId"), productId: qs.get("productId") }); return json((await costsHidden(orgId, c.membership)) ? noSupplierPrice(r) : r); }
    if (path === "supplier-returns") return json(await PU.listSupplierReturns({ orgId, supplierId: qs.get("supplierId") }));
    if (path === "replenishment") { const r = await RP.recommendations({ orgId, windowDays: qs.get("windowDays"), warehouseId: qs.get("warehouseId"), record: true }); const rows = branchRows(c.membership, r.rows || []); return json({ ...r, rows: (await costsHidden(orgId, c.membership)) ? rows.map(noSupplierPrice) : rows }); }
    if (path === "replenishment/accuracy") return json(await RP.forecastAccuracy({ orgId }));
    if (path === "valuation") { if (!seesStockValue(c.membership)) return out(NO_VALUE); return json(await RP.valuation({ orgId })); }
    return json({ error: "Not found." }, 404);
  } catch (err) { const bad = badInput(err); if (bad) return bad; console.error("orgs/stock GET failed:", path, err?.message); return json({ error: "Could not load stock data." }, 500); }
}

async function write(req, params, method) {
  params = await params; const seg = params.path || []; const path = seg.join("/");
  try {
    let body = {}; try { body = (await req.json()) ?? {}; } catch { body = {}; }
    const orgId = body.orgId || new URL(req.url).searchParams.get("orgId"); const c = await ctx(req, orgId); if (c.error) return c.error;
    const base = { orgId, membership: c.membership, actorEmail: c.actorEmail };
    if (!worksWithStock(c.membership)) return out(NO_STOCK);
    if (await costsHidden(orgId, c.membership)) { if (path === "supplier-items" || seg[2] === "landed-charges") return out(NO_COSTS); body = dropCostInput(body); }
    if (method === "POST" && path === "transfers") return out(await TR.createTransfer({ ...base, input: body }));
    if (method === "POST" && seg[0] === "transfers" && seg[1] && seg[2]) return out(await TR.transitionTransfer({ ...base, transferId: seg[1], action: seg[2], input: body }));
    if (method === "POST" && path === "counts") return out(await CT.createCount({ ...base, input: body }));
    if (method === "POST" && seg[0] === "counts" && seg[1] && seg[2] === "scan") return out(await CT.recordCount({ ...base, countId: seg[1], input: { ...body, mode: "scan" } }));
    if (method === "POST" && seg[0] === "counts" && seg[1] && seg[2] === "set") return out(await CT.recordCount({ ...base, countId: seg[1], input: { ...body, mode: "set" } }));
    if (method === "POST" && seg[0] === "counts" && seg[1] && seg[2] === "import") return out(await CT.importCountCsv({ ...base, countId: seg[1], csv: body.csv }));
    if (method === "POST" && seg[0] === "counts" && seg[1] && seg[2]) return out(await CT.transitionCount({ ...base, countId: seg[1], action: seg[2], input: body }));
    if (method === "PUT" && path === "settings") return out(await PU.updateStockSettings({ ...base, input: body }));
    if (method === "PUT" && path === "supplier-items") return out(await PU.saveSupplierItem({ ...base, input: body }));
    if (method === "POST" && seg[0] === "purchase-orders" && seg[1] && seg[2] === "landed-charges") { const r = await PU.setLandedCharges({ ...base, poId: seg[1], charges: body.charges }); return r.error ? out(r) : json({ ok: true, landedCharges: r.po.landedCharges, allocationPerUnit: r.allocation }); }
    if (method === "POST" && seg[0] === "purchase-orders" && seg[1] && seg[2] === "amend") { const r = await PU.amendPurchaseOrder({ ...base, poId: seg[1], input: body }); return r.error ? out(r) : json({ ok: true, status: r.po.status, amendments: r.po.amendments }); }
    if (method === "POST" && path === "supplier-returns") return out(await PU.createSupplierReturn({ ...base, input: body }));
    if (method === "POST" && seg[0] === "supplier-returns" && seg[1] && seg[2]) return out(await PU.transitionSupplierReturn({ ...base, returnId: seg[1], action: seg[2], input: body }));
    if (method === "POST" && seg[0] === "supplier-documents" && seg[1] && seg[2] === "proposal") return out(await PU.proposeFromSupplierDocument({ ...base, documentId: seg[1], supplierId: body.supplierId }));
    if (method === "POST" && seg[0] === "supplier-documents" && seg[1] && seg[2] === "match") return out(await PU.matchInvoiceToPo({ ...base, documentId: seg[1], poId: body.poId }));
    if (method === "POST" && seg[0] === "supplier-documents" && seg[1] && seg[2] === "draft-po") return out(await PU.draftPoFromProposal({ ...base, documentId: seg[1], input: body }));
    if (method === "POST" && path === "atp/promise") return out(await promise({ orgId, membership: c.membership, warehouseId: body.warehouseId, lines: body.lines }));
    if (seg[0] === "quality") {
      if (method === "POST" && seg[1] === "inspections" && seg[2] && seg[3] === "decide") return out(await Q.decideInspection({ ...base, inspectionId: seg[2], input: body }));
      if (method === "POST" && seg[1] === "inspections" && seg[2] && ["approve", "decline"].includes(seg[3])) return out(await Q.approveDecision({ ...base, inspectionId: seg[2], decisionId: body.decisionId, action: seg[3], reason: body.reason }));
      if (method === "POST" && path === "quality/policies") return out(await Q.savePolicy({ ...base, input: body }));
      if (method === "PUT" && seg[1] === "policies" && seg[2] && !seg[3]) return out(await Q.savePolicy({ ...base, policyId: seg[2], input: body }));
      if (method === "POST" && seg[1] === "policies" && seg[2] && seg[3] === "deactivate") return out(await Q.deactivatePolicy({ ...base, policyId: seg[2] }));
      if (method === "PUT" && path === "quality/settings") return out(await Q.updateQualitySettings({ ...base, input: body }));
      if (method === "POST" && path === "quality/status") return out(await Q.moveStatus({ ...base, input: body }));
      if (method === "POST" && seg[1] === "movements" && seg[2] && seg[3] === "reverse") return out(await Q.reverseStatusMovement({ ...base, movementId: seg[2], reason: body.reason }));
      if (method === "POST" && path === "quality/dispose") return out(await Q.disposeHeld({ ...base, input: body }));
    }
    if (method === "POST" && ["replenishment/override", "replenishment/request"].includes(path)) { const g = await stockProductGate({ ...base, productId: body.productId, warehouseId: body.warehouseId }); if (g) return out(g); }
    if (method === "POST" && path === "replenishment/override") return out(await RP.overrideRecommendation({ ...base, input: body }));
    if (method === "POST" && path === "replenishment/request") return out(await RP.requestFromRecommendation({ ...base, input: body }));
    return json({ error: "Not found." }, 404);
  } catch (err) { const bad = badInput(err); if (bad) return bad; console.error(`orgs/stock ${method} failed:`, path, err?.message); return json({ error: "Could not save." }, 500); }
}
export const POST = (req, a) => write(req, a.params, "POST");
export const PUT = (req, a) => write(req, a.params, "PUT");
