// src/lib/orgGates.js
//
// The pure permission-gate functions extracted out of orgs.js so they can
// be imported client-side too (Enterprise OS SOW, Phase 1 — OrgContext
// needs these for its `can` object). orgs.js itself imports node:crypto
// and the mongodb driver, so importing anything from it — even a function
// that never touches either — pulls those server-only modules into a
// client bundle. These seven functions only ever read plain fields off an
// already-resolved `membership` object, so they have zero server-only
// dependencies and were safe to move wholesale.
//
// orgs.js re-exports every one of these under its own name (`import {...}
// from "./orgGates.js"; export {...};`), so none of its ~60 existing
// server-side importers had to change — this file is the single source of
// truth for the logic, orgs.js is still the single import path for
// server-side code.

export function canManageOrg(membership) {
  return membership?.role === "owner" || membership?.role === "admin";
}

/** Members see documents in departments they're assigned to; owner/admin see everything
 *  in the org. Phase 1's whole permission model in one place so Phase 2's workflow logic
 *  has one function to extend rather than re-deriving this in every route. */
export function canAccessDepartment(membership, departmentId) {
  if (!membership) return false;
  if (canManageOrg(membership)) return true;
  return (membership.departmentIds || []).some((id) => id.toString() === departmentId.toString());
}

// ============================================================
// Business Operations, Phase 5 (Finance & HR) — role model
//
// financeRole/hrRole/managedDepartmentIds are new, OPTIONAL fields on the
// same org_members document, not a restructure of the existing
// role:"owner"|"admin"|"member" field. That field is checked in exactly
// one place (canManageOrg, above) and every other Business Operations
// module (Tasks/CRM/Procurement/Inventory) depends on it staying a
// stable three-value string — expanding ROLES itself would mean auditing
// every existing gate for correctness. A member simply has none, one, or
// both of financeRole/hrRole set alongside their normal role, same
// spirit as departmentIds already being an orthogonal, additive
// permission axis on the same doc.
// ============================================================

export function canManageFinance(membership) {
  // Finance Controller (owner decision 28 Nov 2026): above Finance manager; everything a Finance manager can do, finance only.
  return canManageOrg(membership) || membership?.financeRole === "manager" || membership?.financeRole === "controller";
}

export function canAccessFinance(membership) {
  return canManageFinance(membership) || membership?.financeRole === "staff";
}

/** Finance preparer (Inaya's own Finance & Sales Operations Lead, 9 Dec 2026): finance staff who may also do the bookkeeping
 *  work a Finance Manager does -- import statements, match, post receipts as DRAFT expenses, run the month-close checklist --
 *  but never approve. canManageFinance stays false for a preparer, so every approval gate keeps refusing them. */
export function canPrepareFinance(membership) {
  return canManageFinance(membership) || (membership?.financePreparer === true && canAccessFinance(membership));
}

export function canManageHR(membership) {
  return canManageOrg(membership) || membership?.hrRole === "manager";
}

export function canAccessHR(membership) {
  return canManageHR(membership) || membership?.hrRole === "staff";
}

/** "Department Manager" — a new concept; departments have no manager field
 *  today (canAccessDepartment above only distinguishes org-wide owner/
 *  admin from a plain department-scoped member). Grants read access to
 *  that department's employees without full org-wide HR visibility. */
export function isDepartmentManager(membership, departmentId) {
  if (!membership) return false;
  if (canManageOrg(membership)) return true;
  return (membership.managedDepartmentIds || []).some((id) => id.toString() === departmentId.toString());
}

// ============================================================
// Healthcare & Legal Expansion SOW — role model
//
// healthRole/legalRole are new, OPTIONAL fields on the same org_members
// document, following financeRole/hrRole's exact precedent above: never a
// restructure of the primary role field, just another orthogonal axis a
// member may or may not have set. Two-tier manager/staff shape copied
// verbatim from canManageFinance/canAccessFinance.
// ============================================================

export function canManageHealth(membership) {
  return canManageOrg(membership) || membership?.healthRole === "manager";
}

export function canAccessHealthRecords(membership) {
  return canManageHealth(membership) || membership?.healthRole === "staff";
}

export function canManageLegal(membership) {
  return canManageOrg(membership) || membership?.legalRole === "manager";
}

export function canAccessLegalMatters(membership) {
  return canManageLegal(membership) || membership?.legalRole === "staff";
}

/** Patient/matter visibility is assignment-based, not department-based —
 *  a care team or matter team can span departments, and department
 *  membership alone must not grant patient/matter access (SOW's
 *  minimum-necessary principle). `assignments` is the caller's own
 *  already-fetched list of {patientId, email} rows from
 *  health_care_team_assignments; org owner/admin bypass as usual. */
export function isCareTeamMember(membership, patientId, assignments) {
  if (!membership) return false;
  if (canManageOrg(membership)) return true;
  return (assignments || []).some(
    (a) => a.patientId?.toString() === patientId?.toString() && a.email === membership.email
  );
}

/** Same shape as isCareTeamMember, for legal_matter_team_assignments rows. */
export function isMatterTeamMember(membership, matterId, assignments) {
  if (!membership) return false;
  if (canManageOrg(membership)) return true;
  return (assignments || []).some(
    (a) => a.matterId?.toString() === matterId?.toString() && a.email === membership.email
  );
}

// ============================================================
// Financial Services & Regulated Enterprise SOW, Phase 4 — role model
//
// complianceRole/auditRole are new, OPTIONAL fields on the same
// org_members document, following financeRole/hrRole/healthRole/legalRole's
// exact precedent above. auditRole is deliberately never given a write
// path in the API layer regardless of tier — canAccessAudit only ever
// gates reads, matching the SOW's repeated "Audit Copilot / auditor
// access is read-only by default" principle. Only canManageAudit
// (owner/admin, or an explicit "manager"-tier auditRole assigned by
// them) can create audit plans or transition findings.
// ============================================================

export function canManageCompliance(membership) {
  return canManageOrg(membership) || membership?.complianceRole === "manager";
}

export function canAccessCompliance(membership) {
  return canManageCompliance(membership) || membership?.complianceRole === "staff";
}

export function canManageAudit(membership) {
  return canManageOrg(membership) || membership?.auditRole === "manager";
}

export function canAccessAudit(membership) {
  return canManageAudit(membership) || membership?.auditRole === "staff";
}

// ============================================================
// Financial Services & Regulated Enterprise SOW, Phase 1 — role model
//
// financialRole is the org-wide manager/staff gate for the Financial
// Entity Core (funds, entities, investors, counterparties), same
// precedent as every prior domain. Fund-level visibility itself is
// assignment-based, NOT this role alone (SOW §5.3: "a user must not
// automatically inherit access across funds merely because they belong
// to the same organization") — isFundTeamMember mirrors
// isCareTeamMember/isMatterTeamMember exactly for that per-fund check.
// ============================================================

export function canManageFinancialEntities(membership) {
  return canManageOrg(membership) || membership?.financialRole === "manager";
}

export function canAccessFinancialEntities(membership) {
  return canManageFinancialEntities(membership) || membership?.financialRole === "staff";
}

/** Same shape as isCareTeamMember/isMatterTeamMember, for
 *  financial_fund_team_assignments rows. */
export function isFundTeamMember(membership, fundId, assignments) {
  if (!membership) return false;
  if (canManageOrg(membership)) return true;
  return (assignments || []).some(
    (a) => a.fundId?.toString() === fundId?.toString() && a.email === membership.email
  );
}

// ============================================================
// Government & Public Sector Sovereign OS SOW, Phase 1 — role model
//
// governmentRole is the org-wide manager/staff gate, same precedent as
// every prior domain. Citizen-record visibility itself is assignment-based,
// NOT this role alone (SOW §C: "need-to-know access", "assignment-based
// access to sensitive records") — isCitizenRecordAssignee mirrors
// isCareTeamMember/isMatterTeamMember/isFundTeamMember exactly: department
// membership (or even governmentRole:"staff") alone must never grant
// access to a specific citizen record, only an actual assignment does.
// ============================================================

export function canManageGovernment(membership) {
  return canManageOrg(membership) || membership?.governmentRole === "manager";
}

export function canAccessGovernment(membership) {
  return canManageGovernment(membership) || membership?.governmentRole === "staff";
}

/** Same shape as isCareTeamMember/isMatterTeamMember/isFundTeamMember, for
 *  citizen_record_assignments rows. */
export function isCitizenRecordAssignee(membership, recordId, assignments) {
  if (!membership) return false;
  if (canManageOrg(membership)) return true;
  return (assignments || []).some(
    (a) => a.recordId?.toString() === recordId?.toString() && a.email === membership.email
  );
}

// ============================================================
// Education OS — role model
//
// educationRole is an optional field on org_members, same precedent as
// governmentRole. principal manages the whole module; admissions keeps the
// student register; accounts handles fees; teacher sees and marks only the
// classes they're assigned to (isClassTeacher), never the whole school.
// ============================================================

export const EDUCATION_ROLES = ["principal", "admissions", "accounts", "teacher"];

export function canManageEducation(membership) {
  return canManageOrg(membership) || membership?.educationRole === "principal";
}

export function canAccessEducation(membership) {
  return canManageEducation(membership) || EDUCATION_ROLES.includes(membership?.educationRole);
}

/** Principal/admissions/owner/admin: full student records. */
export function canKeepStudentRegister(membership) {
  return canManageEducation(membership) || membership?.educationRole === "admissions";
}

export function canHandleFees(membership) {
  return canManageEducation(membership) || membership?.educationRole === "accounts";
}

/** Same shape as isCitizenRecordAssignee, for edu_class_teachers rows. */
export function isClassTeacher(membership, classId, assignments) {
  if (!membership) return false;
  if (canManageEducation(membership)) return true;
  return (assignments || []).some(
    (a) => a.classId?.toString() === classId?.toString() && a.email === membership.email
  );
}

// ============================================================
// Four High-Impact Business Workspace Extensions SOW — role model
//
// signRole/storageRole/escrowRole/attestationRole are new, OPTIONAL fields
// on the same org_members document, following financeRole/hrRole's exact
// precedent above: never a restructure of the primary role field, just
// another orthogonal axis a member may or may not have set. The SOW itself
// suggested a generic permission-string registry (documents.sign,
// escrow.create, etc.) — deliberately not adopted, since no such registry
// exists anywhere else in this codebase (confirmed by inspection) and every
// other domain uses this manager/staff role-field shape instead.
// ============================================================

export function canManageSigning(membership) {
  return canManageOrg(membership) || membership?.signRole === "manager";
}

export function canAccessSigning(membership) {
  return canManageSigning(membership) || membership?.signRole === "staff";
}

export function canManageStorage(membership) {
  return canManageOrg(membership) || membership?.storageRole === "manager";
}

export function canAccessStorage(membership) {
  return canManageStorage(membership) || membership?.storageRole === "staff";
}

export function canManageDataSources(membership) {
  return canManageOrg(membership) || membership?.dataSourceRole === "manager";
}

export function canAccessDataSources(membership) {
  return canManageDataSources(membership) || membership?.dataSourceRole === "staff";
}

export function canManageNAS(membership) {
  return canManageOrg(membership) || membership?.nasRole === "manager";
}

export function canAccessNAS(membership) {
  return canManageNAS(membership) || membership?.nasRole === "staff";
}

// AI Security Workflow 2026 SOW. Policy changes and model approvals are
// manage-only (canManageOrg); viewing the security event feed/dashboard
// and asking "Why?" about a decision is available to any authenticated
// org member, since a blocked/redacted request should always be
// explainable to the person it happened to.
export function canManageAiSecurity(membership) {
  return canManageOrg(membership);
}

export function canAccessAiSecurity(membership) {
  return Boolean(membership);
}

export function canManageEscrow(membership) {
  return canManageOrg(membership) || membership?.escrowRole === "manager";
}

export function canAccessEscrow(membership) {
  return canManageEscrow(membership) || membership?.escrowRole === "staff";
}

export function canManageAttestations(membership) {
  return canManageOrg(membership) || membership?.attestationRole === "manager";
}

export function canAccessAttestations(membership) {
  return canManageAttestations(membership) || membership?.attestationRole === "staff";
}

// ============================================================
// Role-based administration (Competitive Expansion SOW workstream T). Like financeRole/hrRole, these are OPTIONAL, additive fields on the same
// org_members document, so the three-value role field and every existing gate stay untouched. Owner and admin ("super admin") hold every scope;
// a member can additionally hold any of the scoped roles below. There is no role proliferation: each exists because a real scope split does
// (a device administrator need not read DLP events; an auditor reads but changes nothing).
// ============================================================
export const ADMIN_ROLES = {
  securityAdmin: "Security: ransomware signals, DLP decisions, device blocking",
  storageAdmin: "Storage: backup health and restores, storage settings",
  complianceAdmin: "Compliance: readiness, controls, evidence exports",
  dataGovernanceAdmin: "Data governance: policies, metadata, classification",
  helpdeskAdmin: "Helpdesk: support tickets and portal",
  departmentAdmin: "Department administration",
  vdrAdmin: "Data rooms: rooms, visitors, evidence",
  auditor: "Read-only access to security, device, backup and governance records",
  deviceAdmin: "Devices: trust, block, remove, wipe app data",
  aiSecurityAdmin: "AI security: gateway policy and events",
  integrationAdmin: "Integrations: API keys, webhooks, connectors",
};
/** Does this member hold the scope? Owner/admin always do. `role` may be one name or a list (any). `read: true` also admits auditors. */
export function hasAdminRole(membership, role, { read = false } = {}) {
  if (canManageOrg(membership)) return true;
  const mine = Array.isArray(membership?.adminRoles) ? membership.adminRoles : [];
  if (read && mine.includes("auditor")) return true;
  return (Array.isArray(role) ? role : [role]).some((r) => mine.includes(r));
}

// ============================================================
// Sovereign Infrastructure Fabric SOW (Spinifex-inspired). `infrastructureRole`
// is one more optional, additive org_members field, same shape as
// storageRole/dataSourceRole/nasRole above -- gates the whole Infrastructure
// console/API surface (clusters, nodes, compute, volumes, networks).
// ============================================================
export function canManageInfrastructure(membership) {
  return canManageOrg(membership) || membership?.infrastructureRole === "manager";
}

export function canAccessInfrastructure(membership) {
  return canManageInfrastructure(membership) || membership?.infrastructureRole === "staff";
}

// ============================================================
// Appointments & Campaigns SOW (2026-11-13) -- optional calendarRole /
// marketingRole on org_members, same additive pattern as financeRole/hrRole.
//   calendarRole : "manager" (all calendars, types, pages, settings) | "staff"
//                  (any active member already keeps their own calendar)
//   marketingRole: "manager" | "editor" (create, edit, submit) | "approver" (approve/reject)
// ============================================================

export const CALENDAR_ROLES = ["manager", "staff"];
export const MARKETING_ROLES = ["manager", "editor", "approver"];

export function canManageCalendar(membership) {
  return canManageOrg(membership) || membership?.calendarRole === "manager";
}

export function canManageMarketing(membership) {
  return canManageOrg(membership) || membership?.marketingRole === "manager";
}

export function canEditCampaigns(membership) {
  return canManageMarketing(membership) || membership?.marketingRole === "editor";
}

export function canApproveCampaigns(membership) {
  return canManageMarketing(membership) || membership?.marketingRole === "approver";
}

export function canViewCampaigns(membership) {
  return canEditCampaigns(membership) || canApproveCampaigns(membership);
}
