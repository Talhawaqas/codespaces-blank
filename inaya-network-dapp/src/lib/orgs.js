// src/lib/orgs.js
//
// Data model and auth primitives for Company/Department/Project/Document
// business records management (Phase 1 of the ERP-style scope — Phase 2
// layers document workflow states on top of this).
//
// DELIBERATELY SEPARATE from the wallet-based personal file system
// (src/lib/metadata-auth.js, the `metadata_files` collection): that
// system's `owner` field is always a wallet address, cross-checked
// against on-chain data via verifyOnChainFileOwner(). Org members
// authenticate by email + session, not a wallet signature — mixing the
// two ownership semantics into one collection risked silently breaking
// that system's on-chain-ownership invariant. Org documents live in their
// own `org_documents` collection instead (see the "wire document upload"
// task), reusing the same encrypt/shard/pin/on-chain-registration
// pipeline, just recorded differently afterward — same pattern the
// Corporate Reserve/PAYG card-customer flow already uses (treasury
// wallet registers on-chain on the customer's behalf, see
// app/api/stripe-webhook/route.js's settlePaygUpload()).
//
// AUTH: magic links are generated here and emailed via Resend (see
// src/lib/email.js's sendMagicLinkEmail(), called from orgs/create,
// orgs/invite, and orgs/login/request) whenever RESEND_API_KEY is
// configured. Only falls back to returning the raw link directly to the
// caller when delivery isn't configured or a send fails — see each
// route's own comment for why that fallback is safe there specifically.
// Session tokens are opaque random values, stored SHA-256-hashed
// (not in plaintext) so a database leak doesn't directly yield usable
// sessions — there's no reason to store them recoverable, hashing costs
// nothing extra here.

import { isCodeHost } from "./code/private/host.js";
import { randomBytes, createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "./mongodb.js";
// Enterprise OS SOW, Phase 1: the pure permission-gate functions live in
// orgGates.js (client-safe — no node:crypto/mongodb) so OrgContext can
// import them directly. Imported here too so this file's own internal
// callers (requireMembership, etc.) keep working, and re-exported below
// so every existing `import { canManageOrg } from "./orgs.js"` call site
// is unaffected.
import {
  canManageOrg,
  canAccessDepartment,
  canManageFinance,
  canAccessFinance,
  canPrepareFinance,
  canManageHR,
  canAccessHR,
  isDepartmentManager,
  canManageHealth,
  canAccessHealthRecords,
  canManageLegal,
  canAccessLegalMatters,
  isCareTeamMember,
  isMatterTeamMember,
  canManageCompliance,
  canAccessCompliance,
  canManageAudit,
  canAccessAudit,
  canManageFinancialEntities,
  canAccessFinancialEntities,
  isFundTeamMember,
  canManageGovernment,
  canAccessGovernment,
  isCitizenRecordAssignee,
  canManageSigning,
  canAccessSigning,
  canManageStorage,
  canAccessStorage,
  canManageDataSources,
  canAccessDataSources,
  canManageEscrow,
  canAccessEscrow,
  canManageAttestations,
  canAccessAttestations,
  canManageNAS,
  canAccessNAS,
  canManageAiSecurity,
  canAccessAiSecurity,
  canManageInfrastructure,
  canAccessInfrastructure,
} from "./orgGates.js";

export {
  canManageOrg, canAccessDepartment, canManageFinance, canAccessFinance, canPrepareFinance, canManageHR, canAccessHR, isDepartmentManager,
  canManageHealth, canAccessHealthRecords, canManageLegal, canAccessLegalMatters, isCareTeamMember, isMatterTeamMember,
  canManageCompliance, canAccessCompliance, canManageAudit, canAccessAudit,
  canManageFinancialEntities, canAccessFinancialEntities, isFundTeamMember,
  canManageGovernment, canAccessGovernment, isCitizenRecordAssignee,
  canManageSigning, canAccessSigning, canManageStorage, canAccessStorage,
  canManageDataSources, canAccessDataSources,
  canManageEscrow, canAccessEscrow, canManageAttestations, canAccessAttestations,
  canManageNAS, canAccessNAS,
  canManageAiSecurity, canAccessAiSecurity,
  canManageInfrastructure, canAccessInfrastructure,
};

export const ROLES = ["owner", "admin", "member"];
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const MAGIC_LINK_TTL_MS = 30 * 60 * 1000; // 30 minutes — short-lived, single-use
export const SESSION_COOKIE = "inaya_org_session";

export function normalizeEmail(email) {
  if (typeof email !== "string") return "";
  return email.trim().toLowerCase();
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function generateToken() {
  return randomBytes(32).toString("hex");
}

export async function getOrgCollections() {
  const { db } = await connectToDatabase();
  return {
    db,
    orgs: db.collection("orgs"),
    orgMembers: db.collection("org_members"),
    departments: db.collection("departments"),
    projects: db.collection("projects"),
    magicLinks: db.collection("magic_links"),
    sessions: db.collection("sessions"),
    orgDocuments: db.collection("org_documents"),
    documentActivity: db.collection("document_activity"),
    projectMembers: db.collection("project_members"),
    documentPermissions: db.collection("document_permissions"),
    documentShares: db.collection("document_shares"),
    // Business Operations, Phase 1 (Projects & Tasks) — tasks are a child
    // of the existing `projects` collection, not a new top-level entity.
    // orgActivity is the new additive audit-log foundation every future
    // Business Operations module (CRM, Procurement, Inventory) writes to;
    // documentActivity above is untouched, kept document-scoped exactly
    // as it already is, zero regression risk to it or its existing tests.
    tasks: db.collection("tasks"),
    orgActivity: db.collection("org_activity"),
    // Business Operations, Phase 2 (CRM) — a contact evolves in place
    // (type flips LEAD -> CUSTOMER on conversion rather than becoming a
    // new record), deals FK to both a contact and, optionally, the
    // existing `projects` collection — that single field is what
    // completes Customer -> Deal -> Project -> Task -> Document per the
    // SOW's unified-workspace requirement, no new join table needed.
    crmContacts: db.collection("crm_contacts"),
    crmDeals: db.collection("crm_deals"),
    // Business Operations, Phase 3 (Procurement) — a purchase_request can
    // optionally graduate into a purchase_order (sourceRequestId), but a
    // PO can also be created standalone; both share the org/department
    // scoping every other module here uses.
    suppliers: db.collection("suppliers"),
    purchaseRequests: db.collection("purchase_requests"),
    purchaseOrders: db.collection("purchase_orders"),
    // Business Operations, Phase 4 (Inventory) — stockLevels is a
    // materialized view (one doc per product+warehouse) updated ONLY via
    // $inc from stockMovements (append-only, the real audit trail) —
    // never set directly, same "never overwrite the ledger" discipline
    // sessions/magicLinks already follow for their own append-only data.
    warehouses: db.collection("warehouses"),
    products: db.collection("products"),
    stockLevels: db.collection("stock_levels"),
    stockMovements: db.collection("stock_movements"),
    // Batch / lot tracking (inventory-lots.js): one doc per product +
    // warehouse + lot, changed only alongside stockLevels in recordStockMovement.
    stockLots: db.collection("stock_lots"),
    // Sales (wholesale) orders: sales-orders.js.
    salesOrders: db.collection("sales_orders"),
    // Bills of materials and production orders: production.js.
    boms: db.collection("boms"),
    productionOrders: db.collection("production_orders"),
    // Business Operations, Phase 5 (Finance & HR) — a testnet demonstration/
    // validation layer per the SOW, not regulated banking/payroll. invoices
    // link to the existing crmContacts (Customer -> Invoice -> Payment, no
    // duplicate customer concept); attachments is new rather than reusing
    // org_documents, since that collection mandates projectId and its whole
    // permission model is department/project-based — wrong shape for "who
    // can see this employee's contract" (self + HR roles + org managers,
    // never department-based) and too risky to bend on the most
    // foundational, heaviest-depended-on collection in the app.
    invoices: db.collection("invoices"),
    expenses: db.collection("expenses"),
    payments: db.collection("payments"),
    employees: db.collection("employees"),
    leaveRequests: db.collection("leave_requests"),
    hrOnboardingTemplates: db.collection("hr_onboarding_templates"),
    hrOnboardingItems: db.collection("hr_onboarding_items"),
    // Business Workspace gap closure, Batch 2 — general ledger, CRM
    // activity timeline, and per-record sharing for tasks/deals.
    ledgerAccounts: db.collection("ledger_accounts"),
    journalEntries: db.collection("journal_entries"),
    crmActivities: db.collection("crm_activities"),
    recordGrants: db.collection("record_grants"),
    // Batch 3 — one dated USD-based exchange-rate snapshot per day (fx-rates.js).
    fxRates: db.collection("fx_rates"),
    attachments: db.collection("attachments"),
    // Phase 2 — cryptographic audit trail. A hash-chained overlay on top
    // of org_activity/document_activity (see src/lib/auditChain.js), not a
    // replacement — those collections keep recording the same
    // human-readable events they always have. auditChainHeads holds one
    // doc per org (the tip of that org's chain); auditChainEntries is the
    // append-only chain itself.
    auditChainEntries: db.collection("audit_chain_entries"),
    auditChainHeads: db.collection("audit_chain_heads"),
    // Phase 3/4 — Guarded Execution. An AI-proposed action request never
    // executes the real transitionX() itself — it's a row here that a
    // human with the same authority the real action would require must
    // approve, after which a 36h unlockAt (mirroring InayaNodeRegistry.sol's
    // SETTLEMENT_DELAY) must pass before a cron executor calls the real
    // workflow function. See src/lib/ai-action-requests.js.
    aiActionRequests: db.collection("ai_action_requests"),
    // Healthcare & Legal Expansion SOW, Phase 1 (Shared Industry Framework).
    // Generic, vertical-agnostic org-governance records — not health/legal
    // specific themselves, just the foundation both verticals (and any
    // future one) build compliance-adjacent tooling on top of. See
    // src/lib/classification.js, policy-engine.js, incidents.js,
    // retention.js, export-center.js, risk-register.js,
    // vendor-management.js, training.js for the logic layered on these.
    industryPolicies: db.collection("industry_policies"),
    dataClassifications: db.collection("data_classifications"),
    incidents: db.collection("incidents"),
    retentionPolicies: db.collection("retention_policies"),
    riskRegister: db.collection("risk_register"),
    vendorRecords: db.collection("vendor_records"),
    trainingRecords: db.collection("training_records"),
    exportRequests: db.collection("export_requests"),
    // Healthcare & Legal Expansion SOW, Phase 2 (Healthcare Core). Clinical
    // files themselves are NOT a new storage table — health_clinical_records
    // holds only domain metadata + a documentId pointer into the existing
    // org_documents (same encrypt/shard/pin pipeline every other document
    // already uses). health_care_team_assignments is the join table that
    // makes patient visibility assignment-based rather than purely
    // department-based (mirrors project_members' shape).
    healthPatients: db.collection("health_patients"),
    healthEncounters: db.collection("health_encounters"),
    healthProviders: db.collection("health_providers"),
    healthCareTeams: db.collection("health_care_teams"),
    healthCareTeamAssignments: db.collection("health_care_team_assignments"),
    healthAppointments: db.collection("health_appointments"),
    healthReferrals: db.collection("health_referrals"),
    healthCarePlans: db.collection("health_care_plans"),
    healthClinicalRecords: db.collection("health_clinical_records"),
    healthConsents: db.collection("health_consents"),
    healthRoiRequests: db.collection("health_roi_requests"),
    healthAccessEvents: db.collection("health_access_events"),
    // Healthcare & Legal Expansion SOW, Phase 6 (Legal Core). Same storage
    // indirection: legal_evidence (Phase 7) holds metadata + a documentId
    // pointer, never a parallel storage system.
    legalClients: db.collection("legal_clients"),
    legalProspects: db.collection("legal_prospects"),
    legalMatters: db.collection("legal_matters"),
    legalParties: db.collection("legal_parties"),
    legalConflictChecks: db.collection("legal_conflict_checks"),
    legalEngagements: db.collection("legal_engagements"),
    legalMatterTeamAssignments: db.collection("legal_matter_team_assignments"),
    // Phase 7 (Legal Evidence & Litigation)
    legalEvidence: db.collection("legal_evidence"),
    legalChainEvents: db.collection("legal_chain_events"),
    legalHolds: db.collection("legal_holds"),
    legalDiscovery: db.collection("legal_discovery"),
    legalDeadlines: db.collection("legal_deadlines"),
    // Phase 8 (Legal Operations)
    legalContracts: db.collection("legal_contracts"),
    legalTimeEntries: db.collection("legal_time_entries"),
    legalBilling: db.collection("legal_billing"),
    legalEntities: db.collection("legal_entities"),
    legalTrustLedger: db.collection("legal_trust_ledger"),
    // Financial Services & Regulated Enterprise SOW, Phase 4 (Regulated
    // Enterprise Control Plane). complianceOrgFrameworks holds one
    // enabled-frameworks doc per org (mirrors industry-config.js's
    // single-profile-doc pattern) — the framework/requirement catalog
    // itself is static reference data in compliance-frameworks.js, not a
    // collection. complianceFindings is shared by both control-testing.js
    // and internal-audit.js (one finding lifecycle, tagged by source) —
    // deliberately not two parallel finding collections.
    complianceOrgFrameworks: db.collection("compliance_org_frameworks"),
    complianceControls: db.collection("compliance_controls"),
    complianceEvidence: db.collection("compliance_evidence"),
    complianceControlTests: db.collection("compliance_control_tests"),
    complianceFindings: db.collection("compliance_findings"),
    internalAuditPlans: db.collection("internal_audit_plans"),
    compliancePolicies: db.collection("compliance_policies"),
    compliancePolicyAcknowledgements: db.collection("compliance_policy_acknowledgements"),
    complianceExceptions: db.collection("compliance_exceptions"),
    regulatoryExaminations: db.collection("regulatory_examinations"),
    regulatoryExaminationRequests: db.collection("regulatory_examination_requests"),
    regulatoryExaminerMagicLinks: db.collection("regulatory_examiner_magic_links"),
    regulatoryExaminerSessions: db.collection("regulatory_examiner_sessions"),
    // Financial Services & Regulated Enterprise SOW, Phase 1 (Financial
    // Entity Core) — shared by both the "financial" (hedge funds/asset
    // managers) and "private_capital" (PE/VC) verticals. financialEntities
    // is a generic hierarchy table (type discriminator: management_company,
    // adviser, office, committee, external_administrator, prime_broker,
    // custodian, auditor, legal_counsel, fund_administrator, valuation_agent,
    // data_provider, technology_vendor, etc.) rather than ~20 near-identical
    // collections — the Fund itself gets its own richer collection
    // (financialFunds) since it's the central, most complex object (§5.1).
    // financialFundTeamAssignments is the join table making fund visibility
    // assignment-based (mirrors health_care_team_assignments/
    // legal_matter_team_assignments exactly).
    financialEntities: db.collection("financial_entities"),
    financialFunds: db.collection("financial_funds"),
    financialFundTeamAssignments: db.collection("financial_fund_team_assignments"),
    financialInvestors: db.collection("financial_investors"),
    financialInvestorCommitments: db.collection("financial_investor_commitments"),
    financialCounterparties: db.collection("financial_counterparties"),
    // Financial Services & Regulated Enterprise SOW, Phase 2 (Investment
    // Management) — "financial" vertical only (hedge funds/asset
    // managers), unlike Phase 1's shared financial/private_capital core.
    // Research files themselves are NOT a new storage system — same
    // org_documents + documentId pointer indirection as clinical/legal
    // records; investmentResearch holds only metadata + provenance.
    // icDecisions is deliberately separate from investmentCommitteeCases:
    // a case can be amended pre-decision, but once a decision is
    // finalized it is versioned and never overwritten (§8.4).
    investmentResearch: db.collection("investment_research"),
    investmentTheses: db.collection("investment_theses"),
    investmentCommitteeCases: db.collection("investment_committee_cases"),
    icDecisions: db.collection("ic_decisions"),
    portfolios: db.collection("portfolios"),
    positions: db.collection("positions"),
    exposureThresholds: db.collection("exposure_thresholds"),
    liquidityScenarios: db.collection("liquidity_scenarios"),
    valuations: db.collection("valuations"),
    performanceMetrics: db.collection("performance_metrics"),
    // Financial Services & Regulated Enterprise SOW, Phase 3 (Private
    // Capital) — "private_capital" vertical only (PE/VC). Deliberately
    // reuses Phase 1's financialInvestors/financialFundTeamAssignments for
    // LPs/SPV investors and fund-team-style assignment, Phase 2's
    // investmentCommitteeCases/icDecisions for exit approval, and
    // riskRegister for portfolio-monitoring risk flags -- none of those are
    // duplicated here. capTableSnapshots is deliberately an ingest/evidence
    // layer, never a transactional share-issuance engine (§34: "if an
    // external cap-table system remains authoritative, Inaya should ingest
    // and preserve synchronized evidence rather than creating a conflicting
    // source of truth").
    privateCapitalDeals: db.collection("private_capital_deals"),
    dealScorecards: db.collection("deal_scorecards"),
    diligenceRequests: db.collection("diligence_requests"),
    termSheets: db.collection("term_sheets"),
    capTableSnapshots: db.collection("cap_table_snapshots"),
    portfolioCompanies: db.collection("portfolio_companies"),
    boardMeetings: db.collection("board_meetings"),
    boardResolutions: db.collection("board_resolutions"),
    valueCreationPlans: db.collection("value_creation_plans"),
    portfolioKpiDefinitions: db.collection("portfolio_kpi_definitions"),
    portfolioKpiValues: db.collection("portfolio_kpi_values"),
    fundraisingProspects: db.collection("fundraising_prospects"),
    exits: db.collection("exits"),
    spvs: db.collection("spvs"),
    // Financial Services & Regulated Enterprise SOW, Phase 5 (Security &
    // Resilience) — cross-vertical, not gated to any one vertical (every
    // org type has vendors, ICT assets, and needs resilience/privileged-
    // access controls). Deliberately does NOT touch vendorRecords'
    // existing collection name/shape wholesale -- vendor-management.js is
    // extended in place (new fields, same collection) rather than forked.
    // privilegedSessions covers BOTH §62 (planned elevation, approved in
    // advance) and §63 (break-glass, granted immediately then reviewed
    // after) in one collection -- same underlying "time-limited elevated
    // session" record, just a different `grantType` and approval timing,
    // matching health-breakglass.js's precedent of a real assignment row
    // rather than a second bypass code path.
    ictAssets: db.collection("ict_assets"),
    criticalFunctions: db.collection("critical_functions"),
    continuityPlans: db.collection("continuity_plans"),
    drRunbooks: db.collection("dr_runbooks"),
    drTests: db.collection("dr_tests"),
    resilienceTests: db.collection("resilience_tests"),
    dataResidencyPolicies: db.collection("data_residency_policies"),
    privilegedSessions: db.collection("privileged_sessions"),
    sodRules: db.collection("sod_rules"),
    // Financial Services & Regulated Enterprise SOW, Phase 7 (§95, §235-236)
    // — Integrations. Cross-vertical, same reasoning as Phase 5. Every
    // provider ships stub-by-default (configured:false) since this codebase
    // holds no real third-party credentials for any of these systems —
    // integrationConnections records an org's configuration INTENT and
    // real health/error data once actually connected, never a fabricated
    // "connected" state. integrationSyncRuns is the append-only
    // reconciliation history (§236): one row per sync attempt, never
    // mutated after the fact.
    integrationConnections: db.collection("integration_connections"),
    integrationSyncRuns: db.collection("integration_sync_runs"),
    // Financial Services & Regulated Enterprise SOW, Phase 8 (Executive /
    // Board Layer) — boardReports follows compliance-policies.js's
    // DRAFT -> PUBLISHED immutability exactly: once PUBLISHED, no function
    // touches a report's sections again.
    boardReports: db.collection("board_reports"),
    // Financial Services & Regulated Enterprise SOW, Phase 9 (External
    // Data Rooms) — investor/diligence/audit rooms. Regulatory examination
    // rooms keep their own dedicated Phase 4 collections
    // (regulatoryExaminerMagicLinks/Sessions above) — this is the
    // generalized engine for the three NEW room types only.
    dataRooms: db.collection("data_rooms"),
    dataRoomExternalMagicLinks: db.collection("data_room_external_magic_links"),
    dataRoomExternalSessions: db.collection("data_room_external_sessions"),
    dataRoomAccessLog: db.collection("data_room_access_log"),
    // Financial Services & Regulated Enterprise SOW, Phase 10 (Enterprise
    // Hardening) — regulated export packages (§218) and migration runs
    // (§273-274). Both are immutable-once-created evidentiary records,
    // same discipline as compliance-policies.js's publish step.
    regulatedExportPackages: db.collection("regulated_export_packages"),
    migrationRuns: db.collection("migration_runs"),
    // Government & Public Sector Sovereign OS SOW, Phase 1 (Government OS
    // Foundation). citizenRecordAssignments is the join table making
    // citizen-record visibility assignment-based, exact same shape as
    // healthCareTeamAssignments/legalMatterTeamAssignments/
    // financialFundTeamAssignments. governmentCases links to citizen
    // records but is its own collection (a case can span multiple
    // citizens/records, or none yet at creation). governmentDocumentReads
    // is the stricter "log every READ, not just mutations" chain-of-custody
    // trail SOW §B requires for government orgs specifically — deliberately
    // separate from the general documentActivity collection (which only
    // ever logs mutations for every other vertical) rather than changing
    // that collection's long-established meaning for everyone else.
    // policyKbEntries/policyKbAcknowledgements reuse
    // compliance-policies.js's exact versioned/publish-immutable lifecycle,
    // recontextualized as the SOW §4 "Policy Knowledge Base." Break-glass/
    // privileged access reuses the already cross-vertical privilegedSessions
    // collection above as-is — no new collection needed for that.
    citizenRecords: db.collection("citizen_records"),
    citizenRecordAssignments: db.collection("citizen_record_assignments"),
    governmentCases: db.collection("government_cases"),
    governmentDocumentReads: db.collection("government_document_reads"),
    policyKbEntries: db.collection("policy_kb_entries"),
    policyKbAcknowledgements: db.collection("policy_kb_acknowledgements"),
    // Education OS (schools and colleges). Student PII fields are stored
    // encrypted by src/lib/education/crypto.js; fee amounts are integer
    // minor units; eduCounters issues sequential receipt numbers.
    eduAcademicYears: db.collection("edu_academic_years"),
    eduClasses: db.collection("edu_classes"),
    eduClassTeachers: db.collection("edu_class_teachers"),
    eduSubjects: db.collection("edu_subjects"),
    eduStudents: db.collection("edu_students"),
    eduApplications: db.collection("edu_applications"),
    eduAttendance: db.collection("edu_attendance"),
    eduAssessments: db.collection("edu_assessments"),
    eduMarks: db.collection("edu_marks"),
    eduFeeStructures: db.collection("edu_fee_structures"),
    eduFeeInvoices: db.collection("edu_fee_invoices"),
    eduFeePayments: db.collection("edu_fee_payments"),
    eduConcessions: db.collection("edu_concessions"),
    eduCounters: db.collection("edu_counters"),
    eduGuardianLinks: db.collection("edu_guardian_links"),
    // AI-Powered Business Workspace SOW. Bookkeeping-only: tracks which
    // step of a guided-workflow-catalog.js workflow a specific user is on.
    // Never a target of a real business mutation itself — see
    // src/lib/guided-tasks.js's header comment.
    guidedTasks: db.collection("guided_tasks"),
    // Institutional Trust Infrastructure SOW, Phase 5 — cross-org trust
    // primitives only (propose/accept/reject/revoke/check). See
    // src/lib/org-trust.js's header comment for the scope limit.
    orgTrustRelationships: db.collection("org_trust_relationships"),
    // Institutional Trust Infrastructure SOW, Phase 4 — API keys for the
    // public/v1 namespace. See src/lib/api-keys.js.
    apiKeys: db.collection("api_keys"),
    // Autonomous Resilience Layer SOW. See src/lib/resilience-policy.js,
    // resilience-canary.js, resilience-orchestrator.js.
    resiliencePolicies: db.collection("resilience_policies"),
    resilienceCanaryAssets: db.collection("resilience_canary_assets"),
    resilienceTestRuns: db.collection("resilience_test_runs"),
    // Four High-Impact Business Workspace Extensions SOW.
    // Feature 1 — Inaya Sign. See src/lib/signing-workflow.js.
    signingRequests: db.collection("signing_requests"),
    // Feature 2 — Native DePIN Storage Manager. See src/lib/storage-manager.js.
    orgStorageNodes: db.collection("org_storage_nodes"),
    storagePolicies: db.collection("storage_policies"),
    // Feature 3 — Milestone Escrow. See src/lib/escrow-workflow.js.
    escrows: db.collection("escrows"),
    // Feature 4 — Cryptographic Financial Attestation. See src/lib/financial-attestation.js.
    financialAttestations: db.collection("financial_attestations"),
    // Business Workspace Integrations Test SOW — real OAuth state (CSRF
    // protection for the login/consume-style redirect flow). Short-lived,
    // TTL-indexed. See src/lib/integrationOauth.js.
    integrationOauthStates: db.collection("integration_oauth_states"),
    // Inaya AI Voice Assistant SOW — session-level usage records (start/end,
    // duration, request/tool-call/error counts, model). Never raw audio.
    // See src/lib/ai-voice-session.js.
    voiceSessions: db.collection("voice_sessions"),
    // Evidence Graph & Trusted Business Event Layer SOW — the connecting
    // layer's one new collection. Stores typed references to existing
    // records (invoices, POs, PRs, AI action requests), never a copy of
    // them. See src/lib/businessEvents.js.
    businessEvents: db.collection("business_events"),
    // Modular Enterprise Adoption Features SOW, Feature 2 -- reusable
    // Data Room configuration. Rooms themselves stay in the existing
    // dataRooms collection (external-data-room.js); this is only the
    // cloneable template shape. See src/lib/dataRoomTemplates.js.
    dataRoomTemplates: db.collection("dataRoomTemplates"),
    // Modular Enterprise Adoption Features SOW, Feature 3 -- Smart Cloud
    // Backup & Health Scheduler. backupCredentials holds an org's
    // envelope-encrypted cloud-source secret (see
    // backupCryptoAndCredentials.js); backupSchedules is the recurring
    // job definition; backupRuns is one row per execution;
    // backupObjectState is the per-object sync-state this scheduler uses
    // to detect a changed source object on the NEXT run (distinct from
    // inaya-migration-agent's own one-time Manifest, which never
    // re-checks a key once migrated -- see cloudBackupScheduler.js).
    backupCredentials: db.collection("backupCredentials"),
    backupSchedules: db.collection("backupSchedules"),
    backupRuns: db.collection("backupRuns"),
    backupObjectState: db.collection("backupObjectState"),
    // IBM Cloud VPC Storage Gap Expansion SOW. storageResources is the
    // unified registry (Workstream A) for the "volume"/"fileShare"
    // resource types this SOW adds -- a genuine gap; no generic resource
    // envelope existed before this (see storageResources.js's own header
    // for why "volume"/"fileShare" are logical-only, never a real
    // attachable block device or NFS server). storageSnapshots/
    // consistencyGroups/snapshotGrants back the Snapshot Engine,
    // Consistency Groups, and Cross-Org Snapshot Sharing (Workstreams
    // E/F/I) -- see storageSnapshots.js. storageBackupPolicies/
    // storageBackupPlans/storageBackupJobs back the tag-selector-driven
    // Backup Policy Engine (Workstreams J/K/L/M) -- see
    // storageBackupPolicies.js; distinct from backupSchedules above,
    // which is Feature 3's external-cloud-to-Inaya sync, not this SOW's
    // policy-driven native-resource snapshotting.
    storageResources: db.collection("storageResources"),
    storageSnapshots: db.collection("storageSnapshots"),
    consistencyGroups: db.collection("consistencyGroups"),
    snapshotGrants: db.collection("snapshotGrants"),
    storageBackupPolicies: db.collection("storageBackupPolicies"),
    storageBackupPlans: db.collection("storageBackupPlans"),
    storageBackupJobs: db.collection("storageBackupJobs"),
    // Mainframe & Legacy Data Access + Real-Time SQL Virtualization SOW.
    // legacyDataSources is the connector registry (one row per configured
    // source, e.g. a "relational" node:sqlite reference connector --
    // Adabas/VSAM/IMS/RMS adapters are documented as not built this pass,
    // see docs/MAINFRAME_DATA_ACCESS_CAPABILITY_AUDIT.md).
    // legacySourceCredentials holds the envelope-encrypted connection
    // secret (see legacyDataAccess/credentials.js -- same AES-256-GCM
    // shape as backupCryptoAndCredentials.js, its own dedicated key).
    // legacyVirtualSchemas/legacyVirtualTables back the metadata/virtual-
    // schema engine (Phase 2). legacyQueryLog is a query-shape audit trail
    // (never full result contents -- SOW Section 22.4) distinct from, and
    // in addition to, the shared orgActivity log every lifecycle event
    // here also writes to.
    legacyDataSources: db.collection("legacyDataSources"),
    legacySourceCredentials: db.collection("legacySourceCredentials"),
    legacyVirtualSchemas: db.collection("legacyVirtualSchemas"),
    legacyVirtualTables: db.collection("legacyVirtualTables"),
    legacyQueryLog: db.collection("legacyQueryLog"),
    // Sovereign NAS SOW
    nasAppliances: db.collection("nasAppliances"),
    nasShares: db.collection("nasShares"),
    nasUsers: db.collection("nasUsers"),
    nasBackupRuns: db.collection("nasBackupRuns"),
    nasRecoveryDrills: db.collection("nasRecoveryDrills"),
    nasGroups: db.collection("nasGroups"),
    nasPools: db.collection("nasPools"),
    nasSnapshots: db.collection("nasSnapshots"),
    nasSnapshotPolicies: db.collection("nasSnapshotPolicies"),
    nasBackupPolicies: db.collection("nasBackupPolicies"),
    nasBackupIndex: db.collection("nasBackupIndex"),
    nasReplicationPolicies: db.collection("nasReplicationPolicies"),
    nasCloudTargets: db.collection("nasCloudTargets"),
    nasThreatEvents: db.collection("nasThreatEvents"),
    nasTieringProposals: db.collection("nasTieringProposals"),
    nasJobs: db.collection("nasJobs"),
    nasEvidence: db.collection("nasEvidence"),
    nasUpdates: db.collection("nasUpdates"),
    nasStateCommitments: db.collection("nasStateCommitments"),
    nasAcls: db.collection("nasAcls"),
    nasRequests: db.collection("nasRequests"),
    nasApplianceState: db.collection("nasApplianceState"),
    // AI Security Workflow 2026 SOW
    aiSecurityChecks: db.collection("aiSecurityChecks"),
    aiSecurityPolicies: db.collection("aiSecurityPolicies"),
    // Digital Twin: the full result of every simulation, kept so a past run can be re-opened and its integrity re-checked
    digitalTwinSnapshots: db.collection("digitalTwinSnapshots"),
    aiModelRegistry: db.collection("aiModelRegistry"),
    // Native Document & Invoice Automation Engine SOW
    generatedDocuments: db.collection("generatedDocuments"),
    documentSequences: db.collection("documentSequences"),
    // Document Automation SOW (full engine): versioned templates, the
    // auditable number ledger, per-org settings, delivery/access records.
    documentTemplates: db.collection("documentTemplates"),
    documentTemplateCounters: db.collection("documentTemplateCounters"),
    documentNumberLedger: db.collection("documentNumberLedger"),
    documentAutomationSettings: db.collection("documentAutomationSettings"),
    documentDeliveries: db.collection("documentDeliveries"),
    documentAccessEvents: db.collection("documentAccessEvents"),
    documentJobs: db.collection("documentJobs"),
    documentMetrics: db.collection("documentMetrics"),
    // Customer Portal SOW: the Evidence Graph resolves ticket subjects through this shared collection map
    supportTickets: db.collection("supportTickets"),
    // AI Business Operations Manager SOW
    bkTransactions: db.collection("bk_transactions"), // AI Bookkeeper SOW -- Evidence Graph subjects
    bkDocuments: db.collection("bk_documents"),
    diResults: db.collection("di_results"), // RDS/SageMaker/Document Intelligence Gap Expansion SOW -- Evidence Graph subjects (see docIntelligence/record.js)
    rdsInstances: db.collection("rds_instances"), // same SOW, Workstream A (see rds/record.js)
    mlModels: db.collection("ml_model_versions"), // same SOW, Workstream B governance slice (see mlStudio/record.js) -- matches mlStudio/db.js's mlModelVersions collection name exactly
    identityRuns: db.collection("identity_runs"), // Identity Integration SOW -- an identity lifecycle run is an Evidence Graph subject (see identity/evidence.js)
    workflows: db.collection("workflows"),
    workflowVersions: db.collection("workflowVersions"),
    workflowExecutions: db.collection("workflowExecutions"),
    workflowEffects: db.collection("workflowEffects"),
    workflowMemory: db.collection("workflowMemory"),
    workflowCredentials: db.collection("workflowCredentials"),
    workflowEvidence: db.collection("workflowEvidence"),
    workflowEvaluations: db.collection("workflowEvaluations"),
    workflowRequests: db.collection("workflowRequests"),
    workflowWebhookHits: db.collection("workflowWebhookHits"),
  };
}

let indexesEnsured = false;
let indexesPending = null;

// Most API routes call this first, and every Vercel cold start used to send
// all ~330 createIndex commands through the instance's 10-connection pool
// before serving the request (2026-10-26: ~13 s from a dev machine; on
// Vercel, a delay on the first request of each instance, several per ERP
// screen). The index set is now fingerprinted from the source of
// createAllOrgIndexes and recorded in _meta once applied, so a cold start
// costs one findOne; the full set only runs again when a deploy changes it.
export async function ensureOrgIndexes() {
  if (indexesEnsured) return;
  indexesPending ||= (async () => {
    const { db } = await connectToDatabase();
    const signature = createHash("sha256").update(createAllOrgIndexes.toString()).digest("hex");
    // One marker per fingerprint: dev (plain source) and production (minified) differ, and must not undo each other.
    const markerId = `orgIndexes:${signature}`;
    if (!(await db.collection("_meta").findOne({ _id: markerId }))) {
      // An index that can't be made (27 Dec 2026: "already using 500 collections of 500") must never close every company page.
      // It is logged as an error and tried again by the next instance; the pages work without it.
      try {
        await createAllOrgIndexes();
        await db.collection("_meta").updateOne({ _id: markerId }, { $set: { appliedAt: new Date().toISOString() } }, { upsert: true });
      } catch (e) { console.error("ensureOrgIndexes: an index could not be made:", e.message); }
    }
    indexesEnsured = true;
  })().finally(() => { indexesPending = null; });
  return indexesPending;
}

async function createAllOrgIndexes() {
  const {
    db, orgMembers, departments, projects, magicLinks, sessions, orgDocuments, documentActivity,
    projectMembers, documentPermissions, documentShares, tasks, orgActivity,
    crmContacts, crmDeals, suppliers, purchaseRequests, purchaseOrders,
    warehouses, products, stockLevels, stockMovements, stockLots, salesOrders, boms, productionOrders,
    invoices, expenses, payments, employees, leaveRequests, attachments,
    hrOnboardingTemplates, hrOnboardingItems,
    ledgerAccounts, journalEntries, crmActivities, recordGrants, fxRates,
    auditChainEntries, auditChainHeads, aiActionRequests,
    industryPolicies, dataClassifications, incidents, retentionPolicies,
    riskRegister, vendorRecords, trainingRecords, exportRequests,
    healthPatients, healthEncounters, healthProviders, healthCareTeams, healthCareTeamAssignments,
    healthAppointments, healthReferrals, healthCarePlans, healthClinicalRecords,
    healthConsents, healthRoiRequests, healthAccessEvents,
    legalClients, legalProspects, legalMatters, legalParties, legalConflictChecks,
    legalEngagements, legalMatterTeamAssignments, legalEvidence, legalChainEvents,
    legalHolds, legalDiscovery, legalDeadlines, legalContracts, legalTimeEntries,
    legalBilling, legalEntities, legalTrustLedger,
    complianceOrgFrameworks, complianceControls, complianceEvidence, complianceControlTests,
    complianceFindings, internalAuditPlans, compliancePolicies, compliancePolicyAcknowledgements,
    complianceExceptions, regulatoryExaminations, regulatoryExaminationRequests,
    regulatoryExaminerMagicLinks, regulatoryExaminerSessions,
    financialEntities, financialFunds, financialFundTeamAssignments,
    financialInvestors, financialInvestorCommitments, financialCounterparties,
    investmentResearch, investmentTheses, investmentCommitteeCases, icDecisions,
    portfolios, positions, exposureThresholds, liquidityScenarios, valuations, performanceMetrics,
    privateCapitalDeals, dealScorecards, diligenceRequests, termSheets, capTableSnapshots,
    portfolioCompanies, boardMeetings, boardResolutions, valueCreationPlans,
    portfolioKpiDefinitions, portfolioKpiValues, fundraisingProspects, exits, spvs,
    ictAssets, criticalFunctions, continuityPlans, drRunbooks, drTests,
    resilienceTests, dataResidencyPolicies, privilegedSessions, sodRules,
    integrationConnections, integrationSyncRuns, boardReports,
    dataRooms, dataRoomExternalMagicLinks, dataRoomExternalSessions, dataRoomAccessLog,
    regulatedExportPackages, migrationRuns,
    citizenRecords, citizenRecordAssignments, governmentCases, governmentDocumentReads,
    policyKbEntries, policyKbAcknowledgements,
    eduAcademicYears, eduClasses, eduClassTeachers, eduSubjects, eduStudents, eduApplications, eduAttendance,
    eduAssessments, eduMarks, eduFeeStructures, eduFeeInvoices, eduFeePayments, eduConcessions, eduCounters, eduGuardianLinks,
    guidedTasks, orgTrustRelationships, apiKeys,
    resiliencePolicies, resilienceCanaryAssets, resilienceTestRuns,
    signingRequests, orgStorageNodes, storagePolicies, escrows, financialAttestations,
    integrationOauthStates, voiceSessions, businessEvents, dataRoomTemplates,
    backupCredentials, backupSchedules, backupRuns, backupObjectState,
    storageResources, storageSnapshots, consistencyGroups, snapshotGrants,
    storageBackupPolicies, storageBackupPlans, storageBackupJobs,
    legacyDataSources, legacySourceCredentials, legacyVirtualSchemas, legacyVirtualTables, legacyQueryLog,
    nasAppliances, nasShares, nasUsers, nasBackupRuns, nasRecoveryDrills,
    nasGroups, nasPools, nasSnapshots, nasSnapshotPolicies, nasBackupPolicies, nasBackupIndex, nasReplicationPolicies, nasCloudTargets, nasThreatEvents, nasTieringProposals, nasJobs, nasEvidence, nasUpdates, nasStateCommitments, nasAcls, nasRequests, nasApplianceState,
    aiSecurityChecks, aiSecurityPolicies, aiModelRegistry, digitalTwinSnapshots,
    generatedDocuments,
    documentTemplates, documentNumberLedger, documentAutomationSettings, documentDeliveries, documentAccessEvents, documentJobs, documentMetrics,
    workflows, workflowVersions, workflowExecutions, workflowEffects, workflowMemory, workflowCredentials, workflowEvidence, workflowEvaluations, workflowRequests, workflowWebhookHits,
  } = await getOrgCollections();

  await Promise.all([
    orgMembers.createIndex({ orgId: 1, email: 1 }, { unique: true }),
    orgMembers.createIndex({ email: 1 }),
    departments.createIndex({ orgId: 1 }),
    projects.createIndex({ orgId: 1, departmentId: 1 }),
    magicLinks.createIndex({ tokenHash: 1 }, { unique: true }),
    magicLinks.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    sessions.createIndex({ tokenHash: 1 }, { unique: true }),
    sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    sessions.createIndex({ email: 1, createdAt: -1 }),
    orgDocuments.createIndex({ orgId: 1, departmentId: 1, projectId: 1 }),
    orgDocuments.createIndex({ fileHash: 1 }, { unique: true }),
    documentActivity.createIndex({ documentId: 1, timestamp: 1 }),
    documentActivity.createIndex({ eventId: 1 }, { unique: true }),
    // Phase 3 — permissions & secure sharing
    projectMembers.createIndex({ orgId: 1, projectId: 1, email: 1 }, { unique: true }),
    projectMembers.createIndex({ orgId: 1, email: 1 }),
    documentPermissions.createIndex({ orgId: 1, documentId: 1, email: 1 }, { unique: true }),
    documentPermissions.createIndex({ orgId: 1, email: 1 }),
    documentShares.createIndex({ tokenHash: 1 }, { unique: true }),
    documentShares.createIndex({ documentId: 1 }),
    documentShares.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    // Business Operations, Phase 1 (Projects & Tasks)
    tasks.createIndex({ orgId: 1, projectId: 1 }),
    tasks.createIndex({ orgId: 1, departmentId: 1 }),
    tasks.createIndex({ orgId: 1, assigneeEmail: 1, status: 1 }),
    tasks.createIndex({ orgId: 1, dueDate: 1 }),
    tasks.createIndex({ orgId: 1, parentTaskId: 1 }),
    // Partial: only tasks that belong to a recurring series carry
    // recurrenceSeriesId, so no pre-existing task can violate uniqueness.
    tasks.createIndex(
      { recurrenceSeriesId: 1, recurrenceOccurrence: 1 },
      { unique: true, partialFilterExpression: { recurrenceSeriesId: { $type: "string" } } }
    ),
    orgActivity.createIndex({ eventId: 1 }, { unique: true }),
    orgActivity.createIndex({ orgId: 1, recordType: 1, recordId: 1, timestamp: 1 }),
    orgActivity.createIndex({ orgId: 1, timestamp: 1 }),
    // Business Operations, Phase 2 (CRM)
    crmContacts.createIndex({ orgId: 1, departmentId: 1 }),
    crmContacts.createIndex({ orgId: 1, type: 1 }),
    crmDeals.createIndex({ orgId: 1, departmentId: 1 }),
    crmDeals.createIndex({ orgId: 1, contactId: 1 }),
    crmDeals.createIndex({ orgId: 1, projectId: 1 }),
    crmDeals.createIndex({ orgId: 1, stage: 1 }),
    // Business Operations, Phase 3 (Procurement)
    suppliers.createIndex({ orgId: 1, departmentId: 1 }),
    purchaseRequests.createIndex({ orgId: 1, departmentId: 1 }),
    purchaseRequests.createIndex({ orgId: 1, status: 1 }),
    purchaseRequests.createIndex({ orgId: 1, reorderForProductId: 1, status: 1 }),
    purchaseOrders.createIndex({ orgId: 1, departmentId: 1 }),
    purchaseOrders.createIndex({ orgId: 1, supplierId: 1 }),
    purchaseOrders.createIndex({ orgId: 1, status: 1 }),
    // Business Operations, Phase 4 (Inventory)
    warehouses.createIndex({ orgId: 1, departmentId: 1 }),
    products.createIndex({ orgId: 1, sku: 1 }, { unique: true }),
    products.createIndex({ orgId: 1, departmentId: 1 }),
    stockLevels.createIndex({ orgId: 1, productId: 1, warehouseId: 1 }, { unique: true }),
    stockMovements.createIndex({ orgId: 1, productId: 1, createdAt: 1 }),
    stockMovements.createIndex({ orgId: 1, relatedPurchaseOrderId: 1 }),
    stockMovements.createIndex({ orgId: 1, "lots.lotNumber": 1 }),
    // Inaya Commerce (Master SOW 5.4): a retried stock request with the same idempotency key never moves stock twice.
    stockMovements.createIndex({ orgId: 1, idempotencyKey: 1 }, { unique: true, name: "stock_idempotency", partialFilterExpression: { idempotencyKey: { $type: "string" } } }),
    stockLots.createIndex({ orgId: 1, productId: 1, warehouseId: 1, lotNumber: 1 }, { unique: true }),
    stockLots.createIndex({ orgId: 1, expiryDate: 1 }),
    salesOrders.createIndex({ orgId: 1, departmentId: 1, createdAt: -1 }),
    salesOrders.createIndex({ orgId: 1, contactId: 1 }),
    // Inaya Commerce: POS sales share sales_orders (channel "POS"); a resubmitted sale can never create a second one.
    salesOrders.createIndex({ orgId: 1, idempotencyKey: 1 }, { unique: true, name: "sale_idempotency", partialFilterExpression: { idempotencyKey: { $type: "string" } } }),
    salesOrders.createIndex({ orgId: 1, saleNumber: 1 }, { unique: true, name: "pos_sale_number", partialFilterExpression: { channel: "POS" } }),
    salesOrders.createIndex({ orgId: 1, channel: 1, completedAt: -1 }, { name: "sale_channel_time", partialFilterExpression: { channel: { $type: "string" } } }),
    boms.createIndex({ orgId: 1, productId: 1 }, { unique: true, partialFilterExpression: { deletedAt: null } }),
    productionOrders.createIndex({ orgId: 1, status: 1, dueDate: 1 }),
    stockMovements.createIndex({ orgId: 1, relatedProductionOrderId: 1 }),
    // Business Operations, Phase 5 (Finance & HR)
    invoices.createIndex({ orgId: 1, departmentId: 1 }),
    invoices.createIndex({ orgId: 1, contactId: 1 }),
    invoices.createIndex({ orgId: 1, status: 1, dueDate: 1 }),
    expenses.createIndex({ orgId: 1, departmentId: 1 }),
    expenses.createIndex({ orgId: 1, status: 1 }),
    payments.createIndex({ orgId: 1, departmentId: 1 }),
    payments.createIndex({ orgId: 1, relatedInvoiceId: 1 }),
    payments.createIndex({ orgId: 1, relatedExpenseId: 1 }),
    employees.createIndex({ orgId: 1, departmentId: 1 }),
    employees.createIndex({ orgId: 1, memberEmail: 1 }),
    leaveRequests.createIndex({ orgId: 1, employeeId: 1 }),
    leaveRequests.createIndex({ orgId: 1, status: 1 }),
    employees.createIndex({ orgId: 1, managerEmployeeId: 1 }),
    hrOnboardingTemplates.createIndex({ orgId: 1 }, { unique: true }),
    hrOnboardingItems.createIndex({ orgId: 1, employeeId: 1, position: 1 }),
    ledgerAccounts.createIndex({ orgId: 1, code: 1 }, { unique: true }),
    // Automatic postings are idempotent on their source event; manual
    // entries have no source and are excluded from the uniqueness rule.
    journalEntries.createIndex({ orgId: 1, "source.type": 1, "source.id": 1, "source.event": 1 }, { unique: true, partialFilterExpression: { "source.type": { $type: "string" } } }),
    journalEntries.createIndex({ orgId: 1, date: 1 }),
    crmActivities.createIndex({ orgId: 1, contactId: 1, at: -1 }),
    recordGrants.createIndex({ orgId: 1, recordType: 1, recordId: 1, email: 1 }, { unique: true }),
    fxRates.createIndex({ date: 1 }, { unique: true }),
    // Batch 3 — a barcode identifies one product per org; products without one are unaffected.
    products.createIndex({ orgId: 1, barcode: 1 }, { unique: true, partialFilterExpression: { barcode: { $type: "string" } } }),
    attachments.createIndex({ orgId: 1, relatedRecordType: 1, relatedRecordId: 1 }),
    // Phase 2 — cryptographic audit trail
    auditChainEntries.createIndex({ orgId: 1, seq: 1 }, { unique: true }),
    auditChainEntries.createIndex({ orgId: 1, timestamp: 1 }),
    auditChainHeads.createIndex({ orgId: 1 }, { unique: true }),
    // Phase 3/4 — Guarded Execution
    aiActionRequests.createIndex({ orgId: 1, status: 1 }),
    aiActionRequests.createIndex({ orgId: 1, unlockAt: 1 }),
    aiActionRequests.createIndex({ idempotencyKey: 1 }, { unique: true }),
    // Healthcare & Legal Expansion SOW, Phase 1 (Shared Industry Framework)
    industryPolicies.createIndex({ orgId: 1, key: 1 }, { unique: true }),
    dataClassifications.createIndex({ orgId: 1, key: 1 }, { unique: true }),
    incidents.createIndex({ orgId: 1, status: 1 }),
    incidents.createIndex({ orgId: 1, severity: 1, createdAt: 1 }),
    retentionPolicies.createIndex({ orgId: 1, recordType: 1 }, { unique: true }),
    riskRegister.createIndex({ orgId: 1, status: 1 }),
    riskRegister.createIndex({ orgId: 1, reviewDate: 1 }),
    vendorRecords.createIndex({ orgId: 1, name: 1 }),
    trainingRecords.createIndex({ orgId: 1, memberEmail: 1 }),
    trainingRecords.createIndex({ orgId: 1, policyKey: 1 }),
    exportRequests.createIndex({ orgId: 1, status: 1 }),
    exportRequests.createIndex({ orgId: 1, requestedByEmail: 1, createdAt: 1 }),
    // Healthcare & Legal Expansion SOW, Phase 2 (Healthcare Core)
    healthPatients.createIndex({ orgId: 1, status: 1 }),
    healthEncounters.createIndex({ orgId: 1, patientId: 1, createdAt: 1 }),
    healthProviders.createIndex({ orgId: 1, departmentId: 1 }),
    healthCareTeams.createIndex({ orgId: 1, patientId: 1 }),
    healthCareTeamAssignments.createIndex({ orgId: 1, patientId: 1, email: 1 }, { unique: true }),
    healthCareTeamAssignments.createIndex({ orgId: 1, email: 1 }),
    healthAppointments.createIndex({ orgId: 1, patientId: 1, startAt: 1 }),
    healthAppointments.createIndex({ orgId: 1, providerId: 1, startAt: 1 }),
    healthReferrals.createIndex({ orgId: 1, patientId: 1 }),
    healthCarePlans.createIndex({ orgId: 1, patientId: 1 }),
    healthClinicalRecords.createIndex({ orgId: 1, patientId: 1, createdAt: 1 }),
    healthClinicalRecords.createIndex({ orgId: 1, documentId: 1 }),
    healthConsents.createIndex({ orgId: 1, patientId: 1, status: 1 }),
    healthRoiRequests.createIndex({ orgId: 1, patientId: 1, status: 1 }),
    healthAccessEvents.createIndex({ orgId: 1, patientId: 1, timestamp: 1 }),
    // Phase 6 (Legal Core)
    legalClients.createIndex({ orgId: 1, status: 1 }),
    legalProspects.createIndex({ orgId: 1, status: 1 }),
    legalMatters.createIndex({ orgId: 1, clientId: 1 }),
    legalMatters.createIndex({ orgId: 1, status: 1 }),
    legalParties.createIndex({ orgId: 1, matterId: 1 }),
    legalConflictChecks.createIndex({ orgId: 1, createdAt: 1 }),
    legalEngagements.createIndex({ orgId: 1, matterId: 1 }),
    legalMatterTeamAssignments.createIndex({ orgId: 1, matterId: 1, email: 1 }, { unique: true }),
    legalMatterTeamAssignments.createIndex({ orgId: 1, email: 1 }),
    // Phase 7 (Legal Evidence & Litigation)
    legalEvidence.createIndex({ orgId: 1, matterId: 1 }),
    legalEvidence.createIndex({ orgId: 1, documentId: 1 }),
    legalChainEvents.createIndex({ orgId: 1, evidenceId: 1, timestamp: 1 }),
    legalHolds.createIndex({ orgId: 1, status: 1 }),
    legalHolds.createIndex({ orgId: 1, matterId: 1 }),
    legalDiscovery.createIndex({ orgId: 1, matterId: 1 }),
    legalDeadlines.createIndex({ orgId: 1, matterId: 1, dueAt: 1 }),
    // Phase 8 (Legal Operations)
    legalContracts.createIndex({ orgId: 1, status: 1 }),
    legalTimeEntries.createIndex({ orgId: 1, matterId: 1, lawyerEmail: 1 }),
    legalTimeEntries.createIndex({ orgId: 1, billed: 1 }),
    legalBilling.createIndex({ orgId: 1, clientId: 1, status: 1 }),
    legalEntities.createIndex({ orgId: 1 }),
    legalTrustLedger.createIndex({ orgId: 1, matterId: 1, createdAt: 1 }),
    // Financial Services & Regulated Enterprise SOW, Phase 4 (Regulated Enterprise Control Plane)
    complianceOrgFrameworks.createIndex({ orgId: 1 }, { unique: true }),
    complianceControls.createIndex({ orgId: 1, status: 1 }),
    complianceControls.createIndex({ orgId: 1, "linkedRequirements.frameworkId": 1 }),
    complianceEvidence.createIndex({ orgId: 1, controlId: 1 }),
    complianceEvidence.createIndex({ orgId: 1, validUntil: 1 }),
    complianceControlTests.createIndex({ orgId: 1, controlId: 1, testedAt: 1 }),
    complianceFindings.createIndex({ orgId: 1, status: 1 }),
    complianceFindings.createIndex({ orgId: 1, controlId: 1 }),
    internalAuditPlans.createIndex({ orgId: 1, status: 1 }),
    compliancePolicies.createIndex({ orgId: 1, key: 1, version: 1 }, { unique: true }),
    compliancePolicies.createIndex({ orgId: 1, status: 1 }),
    compliancePolicyAcknowledgements.createIndex({ orgId: 1, policyId: 1, memberEmail: 1 }, { unique: true }),
    complianceExceptions.createIndex({ orgId: 1, status: 1 }),
    complianceExceptions.createIndex({ orgId: 1, expiresAt: 1 }),
    regulatoryExaminations.createIndex({ orgId: 1, status: 1 }),
    regulatoryExaminationRequests.createIndex({ orgId: 1, examinationId: 1, status: 1 }),
    regulatoryExaminerMagicLinks.createIndex({ tokenHash: 1 }, { unique: true }),
    regulatoryExaminerMagicLinks.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    regulatoryExaminerSessions.createIndex({ tokenHash: 1 }, { unique: true }),
    regulatoryExaminerSessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    regulatoryExaminerSessions.createIndex({ orgId: 1, examinationId: 1, examinerEmail: 1 }),
    // Financial Services & Regulated Enterprise SOW, Phase 1 (Financial Entity Core)
    financialEntities.createIndex({ orgId: 1, type: 1 }),
    financialEntities.createIndex({ orgId: 1, parentEntityId: 1 }),
    financialFunds.createIndex({ orgId: 1, status: 1 }),
    financialFundTeamAssignments.createIndex({ orgId: 1, fundId: 1, email: 1 }, { unique: true }),
    financialFundTeamAssignments.createIndex({ orgId: 1, email: 1 }),
    financialInvestors.createIndex({ orgId: 1, fundId: 1 }),
    financialInvestorCommitments.createIndex({ orgId: 1, investorId: 1, fundId: 1 }),
    financialCounterparties.createIndex({ orgId: 1, type: 1 }),
    // Financial Services & Regulated Enterprise SOW, Phase 2 (Investment Management)
    investmentResearch.createIndex({ orgId: 1, fundId: 1, createdAt: 1 }),
    investmentTheses.createIndex({ orgId: 1, key: 1, version: 1 }, { unique: true }),
    investmentTheses.createIndex({ orgId: 1, status: 1 }),
    investmentCommitteeCases.createIndex({ orgId: 1, status: 1 }),
    icDecisions.createIndex({ orgId: 1, caseId: 1, version: 1 }),
    portfolios.createIndex({ orgId: 1, fundId: 1 }),
    positions.createIndex({ orgId: 1, portfolioId: 1 }),
    exposureThresholds.createIndex({ orgId: 1, fundId: 1, metric: 1 }),
    liquidityScenarios.createIndex({ orgId: 1, fundId: 1, createdAt: 1 }),
    valuations.createIndex({ orgId: 1, positionId: 1, valuationDate: 1 }),
    performanceMetrics.createIndex({ orgId: 1, fundId: 1, period: 1 }),
    // Financial Services & Regulated Enterprise SOW, Phase 3 (Private Capital)
    privateCapitalDeals.createIndex({ orgId: 1, fundId: 1, stage: 1 }),
    dealScorecards.createIndex({ orgId: 1, dealId: 1, version: 1 }),
    diligenceRequests.createIndex({ orgId: 1, dealId: 1, domain: 1 }),
    termSheets.createIndex({ orgId: 1, dealId: 1, version: 1 }),
    capTableSnapshots.createIndex({ orgId: 1, portfolioCompanyId: 1, version: 1 }),
    portfolioCompanies.createIndex({ orgId: 1, fundId: 1 }),
    boardMeetings.createIndex({ orgId: 1, portfolioCompanyId: 1, scheduledAt: 1 }),
    boardResolutions.createIndex({ orgId: 1, meetingId: 1 }),
    valueCreationPlans.createIndex({ orgId: 1, portfolioCompanyId: 1, status: 1 }),
    portfolioKpiDefinitions.createIndex({ orgId: 1, portfolioCompanyId: 1, key: 1 }, { unique: true }),
    portfolioKpiValues.createIndex({ orgId: 1, kpiDefinitionId: 1, period: 1 }, { unique: true }),
    fundraisingProspects.createIndex({ orgId: 1, fundId: 1, stage: 1 }),
    exits.createIndex({ orgId: 1, portfolioCompanyId: 1 }),
    spvs.createIndex({ orgId: 1 }),
    // Financial Services & Regulated Enterprise SOW, Phase 5 (Security & Resilience)
    ictAssets.createIndex({ orgId: 1, type: 1 }),
    criticalFunctions.createIndex({ orgId: 1 }),
    continuityPlans.createIndex({ orgId: 1, functionId: 1 }),
    drRunbooks.createIndex({ orgId: 1, functionId: 1 }),
    drTests.createIndex({ orgId: 1, runbookId: 1, testedAt: -1 }),
    resilienceTests.createIndex({ orgId: 1, testType: 1, testedAt: -1 }),
    dataResidencyPolicies.createIndex({ orgId: 1 }, { unique: true }),
    privilegedSessions.createIndex({ orgId: 1, status: 1 }),
    sodRules.createIndex({ orgId: 1, ruleType: 1 }, { unique: true }),
    // Financial Services & Regulated Enterprise SOW, Phase 7 (Integrations)
    integrationConnections.createIndex({ orgId: 1, providerId: 1 }, { unique: true }),
    integrationSyncRuns.createIndex({ orgId: 1, providerId: 1, startedAt: -1 }),
    // Financial Services & Regulated Enterprise SOW, Phase 8 (Executive / Board Layer)
    boardReports.createIndex({ orgId: 1, status: 1, draftedAt: -1 }),
    // Financial Services & Regulated Enterprise SOW, Phase 9 (External Data Rooms)
    dataRooms.createIndex({ orgId: 1, roomType: 1 }),
    dataRoomExternalMagicLinks.createIndex({ tokenHash: 1 }, { unique: true }),
    dataRoomExternalMagicLinks.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    dataRoomExternalSessions.createIndex({ tokenHash: 1 }, { unique: true }),
    dataRoomExternalSessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    dataRoomAccessLog.createIndex({ orgId: 1, roomId: 1, accessedAt: -1 }),
    // Financial Services & Regulated Enterprise SOW, Phase 10 (Enterprise Hardening)
    regulatedExportPackages.createIndex({ orgId: 1, requestId: 1 }),
    migrationRuns.createIndex({ orgId: 1, status: 1, createdAt: -1 }),
    // Government & Public Sector Sovereign OS SOW, Phase 1 (Government OS Foundation)
    citizenRecords.createIndex({ orgId: 1, status: 1 }),
    citizenRecordAssignments.createIndex({ orgId: 1, recordId: 1, email: 1 }, { unique: true }),
    citizenRecordAssignments.createIndex({ orgId: 1, email: 1 }),
    governmentCases.createIndex({ orgId: 1, status: 1 }),
    governmentCases.createIndex({ orgId: 1, citizenRecordId: 1 }),
    governmentDocumentReads.createIndex({ orgId: 1, documentId: 1, readAt: -1 }),
    policyKbEntries.createIndex({ orgId: 1, key: 1, version: 1 }, { unique: true }),
    policyKbEntries.createIndex({ orgId: 1, status: 1 }),
    policyKbAcknowledgements.createIndex({ orgId: 1, entryId: 1, memberEmail: 1 }, { unique: true }),
    // Education OS
    eduAcademicYears.createIndex({ orgId: 1, name: 1 }, { unique: true }),
    eduClasses.createIndex({ orgId: 1, academicYearId: 1, name: 1, section: 1 }, { unique: true }),
    eduClassTeachers.createIndex({ orgId: 1, classId: 1, email: 1 }, { unique: true }),
    eduClassTeachers.createIndex({ orgId: 1, email: 1 }),
    eduSubjects.createIndex({ orgId: 1, name: 1 }, { unique: true }),
    eduStudents.createIndex({ orgId: 1, admissionNo: 1 }, { unique: true }),
    eduStudents.createIndex({ orgId: 1, classId: 1, status: 1 }),
    eduApplications.createIndex({ orgId: 1, status: 1, createdAt: -1 }),
    eduAttendance.createIndex({ orgId: 1, classId: 1, date: 1 }, { unique: true }),
    eduAssessments.createIndex({ orgId: 1, classId: 1, status: 1 }),
    eduMarks.createIndex({ orgId: 1, assessmentId: 1, studentId: 1 }, { unique: true }),
    eduMarks.createIndex({ orgId: 1, studentId: 1 }),
    eduFeeStructures.createIndex({ orgId: 1, classId: 1 }),
    eduFeeInvoices.createIndex({ orgId: 1, studentId: 1, period: 1, structureId: 1 }, { unique: true }),
    eduFeeInvoices.createIndex({ orgId: 1, status: 1, dueDate: 1 }),
    eduFeePayments.createIndex({ orgId: 1, invoiceId: 1 }),
    eduFeePayments.createIndex({ orgId: 1, receiptNo: 1 }, { unique: true }),
    eduConcessions.createIndex({ orgId: 1, studentId: 1, status: 1 }),
    eduGuardianLinks.createIndex({ tokenHash: 1 }, { unique: true }),
    eduGuardianLinks.createIndex({ orgId: 1, studentId: 1 }),
    // AI-Powered Business Workspace SOW
    guidedTasks.createIndex({ orgId: 1, userEmail: 1, status: 1 }),
    guidedTasks.createIndex({ orgId: 1, workflowKey: 1 }),
    guidedTasks.createIndex({ orgId: 1, updatedAt: 1 }),
    // Institutional Trust Infrastructure SOW, Phase 5
    orgTrustRelationships.createIndex({ fromOrgId: 1, status: 1 }),
    orgTrustRelationships.createIndex({ toOrgId: 1, status: 1 }),
    apiKeys.createIndex({ tokenHash: 1 }, { unique: true }),
    apiKeys.createIndex({ orgId: 1, revokedAt: 1 }),
    // Autonomous Resilience Layer SOW
    resiliencePolicies.createIndex({ orgId: 1, status: 1 }),
    resilienceCanaryAssets.createIndex({ orgId: 1, policyId: 1, categoryLabel: 1 }, { unique: true }),
    resilienceTestRuns.createIndex({ orgId: 1, policyId: 1, startedAt: -1 }),
    resilienceTestRuns.createIndex({ orgId: 1, status: 1 }),
    // Four High-Impact Business Workspace Extensions SOW
    signingRequests.createIndex({ orgId: 1, documentId: 1 }),
    signingRequests.createIndex({ orgId: 1, status: 1 }),
    signingRequests.createIndex({ orgId: 1, "signers.email": 1 }),
    orgStorageNodes.createIndex({ orgId: 1, nodeWallet: 1 }, { unique: true }),
    storagePolicies.createIndex({ orgId: 1, key: 1, version: 1 }, { unique: true }),
    escrows.createIndex({ orgId: 1, purchaseOrderId: 1 }),
    escrows.createIndex({ orgId: 1, status: 1 }),
    financialAttestations.createIndex({ orgId: 1, statementType: 1, period: 1 }),
    financialAttestations.createIndex({ orgId: 1, status: 1 }),
    integrationOauthStates.createIndex({ state: 1 }, { unique: true }),
    integrationOauthStates.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    // Inaya AI Voice Assistant SOW
    voiceSessions.createIndex({ orgId: 1, startedAt: -1 }),
    voiceSessions.createIndex({ orgId: 1, userEmail: 1, startedAt: -1 }),
    // Evidence Graph & Trusted Business Event Layer SOW
    businessEvents.createIndex({ orgId: 1, departmentId: 1, createdAt: -1 }),
    businessEvents.createIndex({ orgId: 1, subjectType: 1, subjectId: 1 }),
    businessEvents.createIndex({ orgId: 1, status: 1 }),
    // Modular Enterprise Adoption Features SOW, Feature 2
    dataRoomTemplates.createIndex({ orgId: 1, deletedAt: 1 }),
    // Modular Enterprise Adoption Features SOW, Feature 3
    backupCredentials.createIndex({ orgId: 1, revokedAt: 1 }),
    backupSchedules.createIndex({ orgId: 1, status: 1, nextRunAt: 1 }),
    backupRuns.createIndex({ scheduleId: 1, startedAt: -1 }),
    backupObjectState.createIndex({ scheduleId: 1, sourceKey: 1 }, { unique: true }),
    // IBM Cloud VPC Storage Gap Expansion SOW
    storageResources.createIndex({ orgId: 1, type: 1, deletedAt: 1 }),
    storageSnapshots.createIndex({ orgId: 1, sourceResourceId: 1, deletedAt: 1 }),
    consistencyGroups.createIndex({ orgId: 1, createdAt: -1 }),
    snapshotGrants.createIndex({ recipientOrgId: 1, revokedAt: 1 }),
    storageBackupPolicies.createIndex({ orgId: 1, enabled: 1 }),
    storageBackupPlans.createIndex({ policyId: 1 }),
    storageBackupJobs.createIndex({ policyId: 1, startedAt: -1 }),
    legacyDataSources.createIndex({ orgId: 1, deletedAt: 1 }),
    legacySourceCredentials.createIndex({ orgId: 1, dataSourceId: 1, revokedAt: 1 }),
    legacyVirtualSchemas.createIndex({ orgId: 1, dataSourceId: 1 }),
    legacyVirtualTables.createIndex({ orgId: 1, virtualSchemaId: 1, name: 1 }),
    legacyQueryLog.createIndex({ orgId: 1, dataSourceId: 1, startedAt: -1 }),
    // Sovereign NAS SOW
    nasAppliances.createIndex({ orgId: 1, deletedAt: 1 }),
    nasShares.createIndex({ orgId: 1, applianceId: 1, deletedAt: 1 }),
    nasUsers.createIndex({ orgId: 1, applianceId: 1, revokedAt: 1 }),
    nasBackupRuns.createIndex({ orgId: 1, shareId: 1, startedAt: -1 }),
    nasRecoveryDrills.createIndex({ orgId: 1, shareId: 1, startedAt: -1 }),
    nasGroups.createIndex({ orgId: 1, applianceId: 1, name: 1 }, { unique: true, partialFilterExpression: { deletedAt: null } }),
    nasPools.createIndex({ orgId: 1, applianceId: 1, name: 1 }, { unique: true, partialFilterExpression: { deletedAt: null } }),
    nasSnapshots.createIndex({ orgId: 1, shareId: 1, createdAt: -1 }),
    nasSnapshots.createIndex({ shareId: 1, name: 1 }, { unique: true }),
    nasSnapshotPolicies.createIndex({ orgId: 1, shareId: 1 }, { unique: true }),
    nasBackupPolicies.createIndex({ orgId: 1, shareId: 1 }, { unique: true }),
    nasBackupIndex.createIndex({ orgId: 1, shareId: 1, targetKey: 1, relativePath: 1 }, { unique: true }),
    nasReplicationPolicies.createIndex({ orgId: 1, shareId: 1, createdAt: -1 }),
    nasCloudTargets.createIndex({ orgId: 1, deletedAt: 1 }),
    nasThreatEvents.createIndex({ orgId: 1, shareId: 1, detectedAt: -1 }),
    nasTieringProposals.createIndex({ orgId: 1, shareId: 1, createdAt: -1 }),
    nasJobs.createIndex({ orgId: 1, idempotencyKey: 1 }, { unique: true }),
    nasJobs.createIndex({ status: 1, nextAttemptAt: 1 }),
    nasEvidence.createIndex({ orgId: 1, applianceId: 1, createdAt: -1 }),
    nasEvidence.createIndex({ orgId: 1, subjectId: 1, createdAt: -1 }),
    nasUpdates.createIndex({ orgId: 1, applianceId: 1, createdAt: -1 }),
    nasStateCommitments.createIndex({ orgId: 1, applianceId: 1, createdAt: -1 }),
    nasAcls.createIndex({ orgId: 1, shareId: 1 }),
    nasRequests.createIndex({ orgId: 1, key: 1 }, { unique: true }),
    nasRequests.createIndex({ createdAt: 1 }, { expireAfterSeconds: 86400 }),
    nasApplianceState.createIndex({ orgId: 1, applianceId: 1 }, { unique: true }),
    // AI Security Workflow 2026 SOW
    aiSecurityChecks.createIndex({ orgId: 1, createdAt: -1 }),
    aiSecurityChecks.createIndex({ orgId: 1, decision: 1, createdAt: -1 }),
    aiSecurityChecks.createIndex({ requestId: 1 }),
    aiSecurityPolicies.createIndex({ orgId: 1, active: 1 }),
    digitalTwinSnapshots.createIndex({ orgId: 1, simulationId: 1 }, { unique: true }),
    aiModelRegistry.createIndex({ id: 1 }, { unique: true }),
    // Native Document & Invoice Automation Engine SOW
    generatedDocuments.createIndex({ orgId: 1, sourceRecordType: 1, sourceRecordId: 1, createdAt: -1 }),
    generatedDocuments.createIndex({ orgId: 1, documentNumber: 1 }),
    generatedDocuments.createIndex({ orgId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } }),
    generatedDocuments.createIndex({ orgId: 1, seriesKey: 1, documentVersion: 1 }, { unique: true, partialFilterExpression: { seriesKey: { $type: "string" } } }),
    generatedDocuments.createIndex({ orgId: 1, status: 1, createdAt: -1 }),
    generatedDocuments.createIndex({ orgId: 1, departmentId: 1, createdAt: -1 }),
    documentTemplates.createIndex({ orgId: 1, templateKey: 1, version: 1 }, { unique: true }),
    documentTemplates.createIndex({ orgId: 1, documentType: 1, status: 1 }),
    documentNumberLedger.createIndex({ orgId: 1, number: 1 }, { unique: true }),
    documentNumberLedger.createIndex({ orgId: 1, documentType: 1, fiscalYear: 1, sequence: 1 }),
    documentAutomationSettings.createIndex({ orgId: 1 }, { unique: true }),
    documentDeliveries.createIndex({ orgId: 1, documentId: 1, createdAt: -1 }),
    documentDeliveries.createIndex({ orgId: 1, deliveryKey: 1 }, { unique: true, partialFilterExpression: { deliveryKey: { $type: "string" } } }),
    documentAccessEvents.createIndex({ orgId: 1, documentId: 1, at: -1 }),
    documentJobs.createIndex({ orgId: 1, documentId: 1, kind: 1, status: 1 }),
    documentJobs.createIndex({ status: 1, nextAttemptAt: 1 }),
    // AI Business Operations Manager SOW
    workflows.createIndex({ orgId: 1, deletedAt: 1, updatedAt: -1 }),
    workflows.createIndex({ orgId: 1, name: 1 }, { unique: true, partialFilterExpression: { deletedAt: null } }),
    workflows.createIndex({ status: 1, "schedule.nextRunAt": 1 }),
    workflowVersions.createIndex({ orgId: 1, workflowId: 1, version: 1 }, { unique: true }),
    workflowExecutions.createIndex({ orgId: 1, workflowId: 1, createdAt: -1 }),
    workflowExecutions.createIndex({ orgId: 1, createdAt: -1 }),
    workflowExecutions.createIndex({ orgId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } }),
    workflowExecutions.createIndex({ status: 1, nextAttemptAt: 1 }),
    workflowEffects.createIndex({ orgId: 1, effectKey: 1 }, { unique: true }),
    workflowMemory.createIndex({ orgId: 1, workflowId: 1, createdAt: -1 }),
    workflowMemory.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    workflowCredentials.createIndex({ orgId: 1, status: 1 }),
    workflowEvidence.createIndex({ orgId: 1, executionId: 1, createdAt: 1 }),
    workflowEvaluations.createIndex({ orgId: 1, workflowId: 1, createdAt: -1 }),
    workflowRequests.createIndex({ orgId: 1, key: 1 }, { unique: true }),
    workflowRequests.createIndex({ createdAt: 1 }, { expireAfterSeconds: 86400 }),
    workflowWebhookHits.createIndex({ workflowId: 1, nonce: 1 }, { unique: true }),
    workflowWebhookHits.createIndex({ createdAt: 1 }, { expireAfterSeconds: 3600 }),
    documentMetrics.createIndex({ orgId: 1, metric: 1, at: -1 }),
    documentMetrics.createIndex({ atDate: 1 }, { expireAfterSeconds: 90 * 24 * 3600 }),
  ]);
}

/** Extracts the raw session token from a request. Web clients send it as the
 *  inaya_org_session cookie (set by GET /api/orgs/login/consume). Mobile has no
 *  cookie jar shared with the app's own fetch calls (a magic link opened from an
 *  email opens the device's system browser, not the app, so any cookie it gets
 *  set stays trapped there) — so the mobile client instead consumes its login
 *  token via POST /api/orgs/login/consume-token, gets the raw session token back
 *  in the JSON body, and sends it back as `Authorization: Bearer <token>` on
 *  every subsequent request. Both paths resolve to the same sessions collection,
 *  so nothing else about session validation differs between web and mobile. */
export function getRawSessionToken(req) {
  const authHeader = req.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice("Bearer ".length).trim();
  }
  return req.cookies.get(SESSION_COOKIE)?.value || null;
}

/** Looks up the active session for a request's session cookie value (the raw token,
 *  not the hash). Returns null for missing/expired/unknown tokens rather than throwing —
 *  callers decide whether that's a 401 or an anonymous view. */
export async function getSession(rawToken) {
  if (!rawToken) return null;
  const { sessions } = await getOrgCollections();
  const session = await sessions.findOne({ tokenHash: hashToken(rawToken) });
  if (!session) return null;
  if (new Date(session.expiresAt).getTime() < Date.now()) return null;
  return session;
}

/** Fetches the caller's membership + role for a specific org, or null if they aren't a
 *  member. Every org-scoped route should call this rather than trusting a client-supplied
 *  role — role is only ever read from the stored org_members doc. */
export async function getMembership(orgId, email) {
  const { orgMembers } = await getOrgCollections();
  const m = await orgMembers.findOne({ orgId: toObjectId(orgId), email: normalizeEmail(email), status: "active" });
  // Access with an end date (lib/outsideAccess.js) stops at that moment; the worker closes the membership minutes later.
  return m?.accessEndsAt && !(new Date(m.accessEndsAt).getTime() > Date.now()) ? null : m;
}

export function toObjectId(id) {
  return id instanceof ObjectId ? id : new ObjectId(id);
}

/** The session-cookie -> membership resolution every org-scoped route needs. Returns
 *  { session, membership } or a { error, status } pair to return directly — callers do:
 *    const auth = await requireMembership(req, orgId);
 *    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
 *  Pass requireManage:true for owner/admin-only actions (inviting members, creating
 *  departments/projects); omit it for anything any active member can do. */
export async function requireMembership(req, orgId, { requireManage = false } = {}) {
  const rawToken = getRawSessionToken(req); const codeHost = isCodeHost(req);
  // Inaya Code's own address has its own sessions, good for nothing else (lib/code/private/enter.js).
  const session = codeHost ? await import("./code/private/enter.js").then((m) => m.webSession(req.cookies.get(m.WEB_COOKIE)?.value, "org")) : await getSession(rawToken);
  if (!session) return { error: codeHost ? "Go back to Business OS and press Open Inaya Code again." : "Not signed in.", status: 401, ...(codeHost && { code: "SIGN_IN" }) };

  let membership;
  try {
    membership = await getMembership(orgId, session.email);
  } catch {
    return { error: "Invalid company ID.", status: 400 };
  }
  if (!membership) return { error: "You're not a member of this company.", status: 403 };
  // Restricted members (e.g. Inaya's Finance & Sales Operations Lead): only an allow-list of APIs, whatever their roles say.
  if (membership.accessScope) {
    const { accessScopeGate } = await import("./accessScope.js");
    const denied = accessScopeGate(req, membership);
    if (denied) return denied;
    // An outside accountant looks at the books of the whole company, so every department counts as theirs inside that scope.
    if (membership.accessScope.startsWith?.("outside_")) { const { departments } = await getOrgCollections(); membership.departmentIds = (await departments.find({ orgId: toObjectId(orgId) }, { projection: { _id: 1 } }).limit(500).toArray()).map((d) => d._id); }
  }
  if (requireManage && !canManageOrg(membership)) {
    return { error: "Only the owner or an admin can do that.", status: 403 };
  }
  // Device control (Competitive Expansion SOW G3): a session bound to a blocked, revoked or (by policy) untrusted device is refused.
  if (session.deviceId) {
    const { deviceGate } = await import("./devices/devices.js");
    const verdict = await deviceGate({ orgId, session });
    if (verdict) return { error: verdict.error, status: verdict.status, code: verdict.code };
  }
  // The company can only be opened from certain countries or offices (lib/signInPlaces.js).
  { const { placeGate } = await import("./signInPlaces.js"); const stop = await placeGate({ req, orgId, membership }); if (stop) return stop; }
  // The company requires an authenticator app (lib/companyMfa.js). Inaya Code's own address is only reached from here, already checked.
  if (!codeHost) { const { companyMfaGate } = await import("./companyMfa.js"); const stop = await companyMfaGate({ orgId, session }); if (stop) return stop; }
  // Company license (License Manager SOW section 9): a suspended / cancelled / expired company keeps only Billing,
  // its data export, read-only document download and the session; every other API is refused here, centrally.
  const { licenseGate } = await import("./licensing/gate.js");
  const blocked = await licenseGate(req, orgId, { isManager: canManageOrg(membership) });
  if (blocked) return { error: blocked.error, status: blocked.status, code: blocked.code, licenseState: blocked.licenseState };
  // Business modules by package (founder decision 30 Nov 2026): finance, inventory and HR start at Professional.
  const { moduleGate } = await import("./moduleGate.js");
  const gated = await moduleGate(req, orgId);
  if (gated) return gated;

  return { session, membership };
}

/** Issues a fresh session for an email whose identity has already been verified by the
 *  caller — a consumed magic-link token, or a verified Google ID token. Returns
 *  { email, sessionToken }. Does NOT set a cookie — callers decide how to hand it back.
 *  `via` "passkey", or "sso" with the company whose sign-in it was, is kept for companies that require a second step (companyMfa.js). */
export async function createSession(email, { via = null, ssoOrgId = null, quiet = false } = {}) {
  const { sessions } = await getOrgCollections(); const { whereFrom, recordSignIn } = await import("./signIns.js"); const from = await whereFrom();
  const sessionToken = generateToken();
  await sessions.insertOne({
    tokenHash: hashToken(sessionToken),
    email,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    createdAt: new Date().toISOString(),
    ...(via && { via }), ...(ssoOrgId && { ssoOrgId: String(ssoOrgId) }), ...(from.device && { device: from.device }), ...(from.country && { country: from.country }),
  });
  const { finishLater } = await import("./finishLater.js"); finishLater(recordSignIn({ email, ...from, via, quiet }));
  return { email, sessionToken };
}

/** The package's user limit, checked when somebody joins. Inviting checks it too, but open invitations don't count there, so ten
 *  invitations sent on a five-user package all used to get in. The earliest to join keep their places; a later one goes back to
 *  "invited". Exact when several people join at the same moment. */
export async function keepSeat(orgId, email) {
  const { orgs, orgMembers } = await getOrgCollections(); const id = toObjectId(orgId);
  const { getOrgPlan } = await import("./orgPlans.js"); const { maxUsers } = getOrgPlan(await orgs.findOne({ _id: id })); if (!Number.isFinite(maxUsers)) return true;
  const inside = await orgMembers.find({ orgId: id, status: "active" }, { projection: { email: 1 } }).sort({ joinedAt: 1, _id: 1 }).limit(maxUsers).toArray();
  if (inside.some((m) => m.email === email)) return true;
  await orgMembers.updateOne({ orgId: id, email, status: "active" }, { $set: { status: "invited" }, $unset: { joinedAt: "" } }); return false;
}

/** Validates and consumes a magic-link token (shared by the web GET redirect route and
 *  the mobile POST JSON route) — marks it used, flips an invite's membership to active,
 *  and issues a fresh session via createSession(). Returns { error, status } or
 *  { email, sessionToken }. Does NOT set a cookie or build a response — callers decide
 *  how to hand the token back. */
export async function consumeLoginToken(token) {
  if (!token) return { error: "missing_token", status: 400 };

  await ensureOrgIndexes();
  const { magicLinks, orgMembers } = await getOrgCollections();

  // Claimed in one step, so a link opened twice at the same moment still gives one sign-in.
  const now = new Date().toISOString();
  const link = await magicLinks.findOneAndUpdate({ tokenHash: hashToken(String(token)), usedAt: null, expiresAt: { $gt: now } }, { $set: { usedAt: now } });
  if (!link) return { error: "invalid_or_expired", status: 400 };

  if (link.purpose === "invite" && link.orgId) {
    // Only an open invitation becomes a membership: a link kept from before never brings back someone whose access was removed.
    const joined = await orgMembers.updateOne({ orgId: link.orgId, email: link.email, status: { $in: ["invited", "pending"] } }, { $set: { status: "active", joinedAt: now } });
    if (joined.modifiedCount && !(await keepSeat(link.orgId, link.email))) {
      await magicLinks.updateOne({ _id: link._id }, { $set: { usedAt: null } }); // the same link works once a place is free
      return { error: "team_full", status: 403 };
    }
  }

  const session = await createSession(link.email);
  return link.returnTo ? { ...session, returnTo: link.returnTo } : session;
}

/** "Employee" (the SOW's 7th role, "personal HR information and permitted
 *  documents") is deliberately NOT a role string — it's a data-scoping
 *  rule: any active member can always read (never edit) the employees
 *  record whose memberEmail matches their own session email, regardless
 *  of hrRole. Callers check this alongside canAccessHR, not instead of it. */
export function isSelfEmployeeRecord(employee, email) {
  return !!employee?.memberEmail && !!email && employee.memberEmail === email;
}
