// app/api/orgs/procurement/orders/route.js
//
// GET  /api/orgs/procurement/orders?orgId=...&departmentId=...&status=...&supplierId=...
// POST /api/orgs/procurement/orders  { orgId, departmentId, supplierId, sourceRequestId?, items }
//   items: [{ description, sku?, productId?, warehouseId?, quantity, unitPrice? }]
//   -> create at status DRAFT. An item with BOTH productId and
//      warehouseId set is one that receivePurchaseOrder() (see
//      purchase-order-workflow.js) will actually move real inventory
//      for when it's received — an item without them is just a line
//      item for record-keeping (e.g. a service, or a product not yet
//      tracked in Inventory).

import { NextResponse } from "next/server";
import { getOrgCollections, ensureOrgIndexes, requireMembership, canAccessDepartment, toObjectId } from "../../../../../lib/orgs.js";
import { getAccessibleScope } from "../../../../../lib/document-permissions.js";
import { PURCHASE_ORDER_STATES, createPurchaseOrder } from "../../../../../lib/purchase-order-workflow.js";
import { computePoTotals } from "../../../../../lib/purchase-order-totals.js";
import { badInput } from "../../../../../lib/badInput.js";
import { bigJson } from "../../../../../lib/bigJson.js";

function serializeOrder(po) {
  return {
    id: po._id.toString(), orgId: po.orgId.toString(), departmentId: po.departmentId.toString(),
    supplierId: po.supplierId.toString(), sourceRequestId: po.sourceRequestId ? po.sourceRequestId.toString() : null,
    items: po.items.map((item) => ({
      description: item.description, sku: item.sku || null,
      productId: item.productId ? item.productId.toString() : null,
      warehouseId: item.warehouseId ? item.warehouseId.toString() : null,
      quantity: item.quantity, unitPrice: item.unitPrice ?? null, receivedQuantity: item.receivedQuantity || 0, damagedQuantity: item.damagedQuantity || 0,
      unit: item.unit || null, unitsPerPurchaseUnit: item.unitsPerPurchaseUnit ?? null, stockUnit: item.stockUnit || null,
    })),
    currency: po.currency || "USD",
    status: po.status, createdByEmail: po.createdByEmail, selfApproved: !!po.selfApproved, createdAt: po.createdAt, updatedAt: po.updatedAt,
    expectedDeliveryDate: po.expectedDeliveryDate || null, orderedAt: po.orderedAt || null,
    landedCharges: po.landedCharges || [], landedTotal: Math.round((po.landedCharges || []).reduce((n, c) => n + c.amount, 0) * 100) / 100,
    approvals: po.approvals || [], amendments: po.amendments || [], receipts: (po.receipts || []).slice(-20),
    ...computePoTotals(po),
  };
}

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const orgId = searchParams.get("orgId");
    const departmentId = searchParams.get("departmentId");
    const status = searchParams.get("status");
    const supplierId = searchParams.get("supplierId");
    if (!orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });

    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

    let list;
    if (departmentId) {
      if (!canAccessDepartment(auth.membership, departmentId)) {
        return NextResponse.json({ error: "You don't have access to this department." }, { status: 403 });
      }
      const { purchaseOrders } = await getOrgCollections();
      list = await purchaseOrders.find({ orgId: toObjectId(orgId), departmentId: toObjectId(departmentId), deletedAt: null }).sort({ createdAt: -1 }).toArray();
    } else {
      const scope = await getAccessibleScope({ orgId, membership: auth.membership, email: auth.session.email, only: ["visiblePurchaseOrders"] });
      list = scope.visiblePurchaseOrders;
    }

    if (status && PURCHASE_ORDER_STATES.includes(status)) list = list.filter((po) => po.status === status);
    if (supplierId) list = list.filter((po) => po.supplierId.toString() === supplierId);

    return await bigJson(req, { orders: list.map(serializeOrder) });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/procurement/orders GET failed:", err);
    return NextResponse.json({ error: "Could not fetch purchase orders." }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    let body = {}; try { body = (await req.json()) ?? {}; } catch { body = {}; }
    const { orgId, departmentId, supplierId } = body;
    if (!orgId || !departmentId || !supplierId) return NextResponse.json({ error: "orgId, departmentId, and supplierId are required." }, { status: 400 });
    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const { orgId: _o, ...input } = body;
    const r = await createPurchaseOrder({ orgId, membership: auth.membership, actorEmail: auth.session.email, input });
    if (r.error) return NextResponse.json({ error: r.error, ...(r.code ? { code: r.code } : {}), ...(r.existingId ? { existingId: r.existingId } : {}) }, { status: r.status || 400 });
    return NextResponse.json({ ...serializeOrder(r.po), warnings: r.warnings });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/procurement/orders POST failed:", err);
    return NextResponse.json({ error: "Could not create the purchase order." }, { status: 500 });
  }
}
