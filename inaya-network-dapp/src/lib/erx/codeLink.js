// src/lib/erx/codeLink.js -- the ERX side of Inaya Code: small helpers its service calls, so it never writes ERX data itself.
import { getOrgCollections, toObjectId } from "../orgs.js";
import { canAccessDepartment, canManageOrg, canPrepareFinance } from "../orgGates.js";
import { isSupportedCurrency } from "../currency.js";
import { getErxSettings, mutateSettings } from "./store.js";

/** After a company said yes: rules that were never set start by watching only. A mode somebody chose stays as it is. */
export async function observe({ orgId, email, rules }) {
  const now = await getErxSettings(orgId); if (rules.every((k) => now.workflows?.[k])) return; await mutateSettings(orgId, email, (s) => ({ ...s, workflows: { ...Object.fromEntries(rules.map((k) => [k, { mode: "OBSERVE" }])), ...s.workflows } }));
}
/** May this member prepare an invoice for this customer in this department? Asked when the plan is made and again when the draft is made. */
export async function mayInvoice({ orgId, member, map }) {
  if (!canPrepareFinance(member) || !(canManageOrg(member) || canAccessDepartment(member, map.departmentId)) || !isSupportedCurrency(map.currency)) return false; const { crmContacts, departments } = await getOrgCollections(); const o = toObjectId(orgId);
  const [a, b] = await Promise.all([crmContacts.findOne({ _id: toObjectId(map.contactId), orgId: o, deletedAt: null }, { projection: { name: 1 } }), departments.findOne({ _id: toObjectId(map.departmentId), orgId: o }, { projection: { name: 1 } })]); return a && b ? { contact: a, department: b } : false;
}
