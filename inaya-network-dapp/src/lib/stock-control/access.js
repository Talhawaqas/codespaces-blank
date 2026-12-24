// src/lib/stock-control/access.js -- who inside a company may read or act on its stock (security test, 24 Dec 2026).
//   worksWithStock  someone with a department, a branch, or a till, quality or finance role. A member who was given nothing yet
//                   used to see every branch's stock, transfers, supplier prices and reorder list.
//   seesStockValue  what the stock is worth: owner, admin, finance, or a department manager.
//   stockProductGate  ordering or overriding a reorder: the product's own department and a branch the person is assigned to.
import { getOrgCollections, toObjectId, canManageOrg, canAccessFinance, canAccessDepartment } from "../orgs.js";
import { commerceRoleOf } from "../commerce/store.js";
import { memberLocations, allowedLocation, denyLocation } from "../workforce/scope.js";

export function worksWithStock(m) {
  if (!m) return false;
  return canManageOrg(m) || canAccessFinance(m) || !!m.qualityRole || !!commerceRoleOf(m) || [m.departmentIds, m.managedDepartmentIds, m.locationIds].some((x) => (x || []).length > 0);
}
export const seesStockValue = (m) => !!m && (canManageOrg(m) || canAccessFinance(m) || (m.managedDepartmentIds || []).length > 0);
const no = (error) => ({ error, status: 403, code: "STOCK_ACCESS" });
export const NO_STOCK = no("You don't have access to stock yet. Ask an owner or admin to add you to a department or branch.");
export const NO_VALUE = no("Only the owner, an admin, finance or a department manager can see what the stock is worth.");

/** Keeps only the rows of the branches this person is assigned to (everyone else sees all). */
export function branchRows(m, rows, field = "warehouseId") { const ids = memberLocations(m); return ids ? rows.filter((r) => ids.includes(String(r[field]))) : rows; }

export async function stockProductGate({ orgId, membership, productId, warehouseId }) {
  const { products } = await getOrgCollections(); let id; try { id = toObjectId(productId); } catch { return { error: "Product not found.", status: 404 }; }
  const p = await products.findOne({ _id: id, orgId: toObjectId(orgId), deletedAt: null }, { projection: { departmentId: 1 } }); if (!p) return { error: "Product not found.", status: 404 };
  if (p.departmentId ? !canAccessDepartment(membership, p.departmentId) : !canManageOrg(membership)) return no("That product belongs to a department you're not in.");
  if (warehouseId && !allowedLocation(membership, warehouseId)) return denyLocation();
  return null;
}
