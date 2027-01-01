// src/lib/navigation/navItems.js
//
// Command Palette + Virtual Guide SOW. The single source of truth for
// "what Business Workspace views exist and who can see them" — moved out
// of src/app/business/page.js (a "use client" component) so server-side
// lib code (src/lib/search/unified.js) can import it too. Previously
// src/lib/search/unified.js kept its own hand-written, 17-entry copy
// (PAGES) that was never updated alongside this real 72-entry list,
// which is the actual root cause of the command palette missing most
// modules. Framework-free on purpose: no React, no DB, safe to import
// from anywhere.

import { hasAdminRole } from "../orgGates.js";

// UI Enhancement Specs v2, §3 -- each item's `group` drives the sidebar's
// micro-heading chunking. Order here is also render order, so items in
// the same group stay contiguous; GROUP_LABELS below defines display order
// and text independently of these internal keys.
export const NAV_ITEMS = [
  { key: "osHome", label: "OS Home", icon: "dashboard", group: "core" },
  { key: "insights", label: "Insights", icon: "insights", group: "core" },
  { key: "brief", label: "Brief", icon: "insights", group: "core" },
  { key: "whatChanged", label: "What Changed?", icon: "insights", group: "core" },
  { key: "chat", label: "Secure Chat", icon: "aiAssistant", group: "collaboration" },
  { key: "meet", label: "Inaya Meet", icon: "aiAssistant", group: "collaboration" },
  { key: "notes", label: "Secure Notes", icon: "documents", group: "collaboration" },
  { key: "adminDashboard", label: "Admin Dashboard", icon: "insights", manageOnly: true, adminRole: ["securityAdmin", "storageAdmin", "complianceAdmin", "dataGovernanceAdmin", "deviceAdmin", "vdrAdmin", "integrationAdmin"], group: "trust" },
  { key: "webhooks", label: "Webhooks", icon: "integrations", manageOnly: true, adminRole: "integrationAdmin", group: "enterprise" },
  { key: "governance", label: "Governance", icon: "enterpriseHardening", manageOnly: true, adminRole: ["dataGovernanceAdmin", "securityAdmin"], group: "trust" },
  { key: "complianceReadiness", label: "Compliance Readiness", icon: "enterpriseHardening", manageOnly: true, adminRole: ["complianceAdmin", "securityAdmin"], group: "trust" },
  { key: "gateway", label: "Sovereign Gateway", icon: "enterpriseHardening", group: "trust" },
  { key: "deviceProtection", label: "Device Protection", icon: "enterpriseHardening", group: "trust" },
  { key: "infrastructure", label: "Infrastructure", icon: "enterpriseHardening", group: "trust" },
  { key: "ransomware", label: "Ransomware Signals", icon: "enterpriseHardening", manageOnly: true, adminRole: "securityAdmin", group: "trust" },
  { key: "shares", label: "Shares", icon: "documents", group: "collaboration" },
  { key: "fileRequests", label: "File Requests", icon: "documents", group: "collaboration" },
  { key: "office", label: "Microsoft 365 and Outlook", icon: "integrations", group: "collaboration" },
  { key: "portalRequests", label: "Customer Requests", icon: "documents", manageOnly: true, adminRole: "helpdeskAdmin", group: "collaboration" },
  { key: "departments", label: "Departments", icon: "departments", group: "operations" },
  { key: "projects", label: "Projects", icon: "projects", group: "operations" },
  { key: "documents", label: "Documents", icon: "documents", group: "operations" },
  { key: "tasks", label: "Tasks", icon: "tasks", group: "operations" },
  { key: "crm", label: "CRM", icon: "crm", group: "operations" },
  { key: "appointments", label: "Appointments", icon: "tasks", group: "operations" },
  { key: "campaigns", label: "Email Campaigns", icon: "crm", group: "operations" },
  { key: "manageOrders", label: "Manage Orders", icon: "tasks", group: "operations", opsOnly: true },
  { key: "inayaConnect", label: "Inaya Connect (WhatsApp)", icon: "crm", group: "operations", connectOnly: true },
  { key: "procurement", label: "Procurement", icon: "procurement", group: "operations" },
  { key: "inventory", label: "Inventory", icon: "inventory", group: "operations" },
  { key: "pos", label: "Point of Sale", icon: "inventory", group: "operations" },
  { key: "growth", label: "Customer Growth", icon: "crm", group: "operations" },
  { key: "online", label: "Online Store", icon: "crm", group: "operations" },
  { key: "finance", label: "Finance", icon: "finance", group: "operations" },
  { key: "bookkeeper", label: "AI Bookkeeper", icon: "finance", group: "operations" },
  { key: "documentAutomation", label: "Document Automation", icon: "documents", group: "operations" },
  { key: "hr", label: "HR", icon: "hr", group: "operations" },
  { key: "workforce", label: "Time & Rota", icon: "hr", group: "operations" },
  { key: "payroll", label: "Payroll", icon: "hr", group: "operations" },
  { key: "myPayslips", label: "My payslips", icon: "hr", group: "operations" },
  // The ERP completion screens (docs/erp-completion/SOW.md), one component: src/components/business/suite/SuiteView.js.
  { key: "finPlan", label: "Budgets, Assets & Close", icon: "finance", group: "operations" },
  { key: "sourcing", label: "Quotes & Contracts", icon: "procurement", group: "operations" },
  { key: "logistics", label: "Shipping & Stock Planning", icon: "inventory", group: "operations" },
  { key: "manufacturing", label: "Manufacturing", icon: "inventory", group: "operations" },
  { key: "qualitySafety", label: "Quality & Safety", icon: "tasks", group: "operations" },
  { key: "projectControl", label: "Project Control", icon: "projects", group: "operations" },
  { key: "serviceContracts", label: "Service Contracts & Social", icon: "crm", group: "operations" },
  { key: "fleet", label: "Maintenance, Fleet & Map", icon: "inventory", group: "operations" },
  { key: "talent", label: "Hiring & Performance", icon: "hr", group: "operations" },
  { key: "reportBuilder", label: "Reports & Forms", icon: "documents", group: "operations" },
  { key: "privacyDesk", label: "Privacy & Screening", icon: "documents", manageOnly: true, adminRole: "complianceAdmin", group: "trust" },
  { key: "sign", label: "Inaya Sign", icon: "documents", group: "operations" },
  { key: "escrow", label: "Milestone Escrow", icon: "finance", group: "operations" },
  { key: "storageManager", label: "DePIN Storage", icon: "resilience", group: "operations" },
  { key: "attestations", label: "Attestations", icon: "financial", group: "operations" },
  { key: "health", label: "Health OS", icon: "health", verticalOnly: "healthcare", group: "industry" },
  { key: "legal", label: "Legal OS", icon: "legal", verticalOnly: "legal", group: "industry" },
  { key: "regulated", label: "Regulated OS", icon: "regulated", verticalOnly: "regulated", group: "industry" },
  { key: "financial", label: "Financial OS", icon: "financial", verticalOnly: ["financial", "private_capital"], group: "industry" },
  { key: "government", label: "Government OS", icon: "government", verticalOnly: "government", group: "industry" },
  { key: "education", label: "Education OS", icon: "education", verticalOnly: "education", group: "industry" },
  { key: "hospitality", label: "Hospitality OS", icon: "hospitality", verticalOnly: "hospitality", group: "industry" },
  { key: "security", label: "Account Security", icon: "activity", group: "trust" },
  { key: "securityReview", label: "Security Score", icon: "lock", manageOnly: true, group: "trust" },
  { key: "resilience", label: "Security & Resilience Controls", icon: "resilience", manageOnly: true, group: "trust" },
  { key: "resilienceTesting", label: "Resilience Testing", icon: "resilience", manageOnly: true, group: "trust" },
  { key: "approvals", label: "Approvals", icon: "approvals", manageOnly: true, group: "trust" },
  { key: "actionInbox", label: "ERX", icon: "tasks", group: "core", erxOnly: true },
  { key: "aiActions", label: "AI Action Requests", icon: "aiAssistant", group: "trust" },
  { key: "workflows", label: "Automations", icon: "aiAssistant", group: "operations" },
  { key: "support", label: "Customer Support", icon: "activity", group: "operations" },
  { key: "help", label: "Help & Support", icon: "activity", group: "trust" },
  { key: "ideas", label: "Suggest an improvement", icon: "aiAssistant", group: "trust" },
  { key: "docIntelligence", label: "Document Intelligence", icon: "insights", group: "operations" },
  { key: "databases", label: "Databases", icon: "activity", manageOnly: true, notReady: true, // off every menu until a provider account is set up
    group: "enterprise" },
  { key: "mlStudio", label: "AI/ML Studio", icon: "aiAssistant", manageOnly: true, group: "enterprise" },
  { key: "identity", label: "Identity & Access", icon: "lock", manageOnly: true, group: "enterprise" },
  { key: "evidence", label: "Evidence", icon: "lock", group: "trust" },
  { key: "whatIf", label: "What-If Studio", icon: "insights", group: "trust" },
  { key: "auditTrail", label: "Audit Trail", icon: "activity", manageOnly: true, group: "trust" },
  { key: "complianceEvidence", label: "Compliance Evidence", icon: "lock", manageOnly: true, group: "trust" },
  { key: "trustRelationships", label: "Cross-Org Trust", icon: "activity", manageOnly: true, group: "trust" },
  { key: "activity", label: "Activity", icon: "activity", group: "trust" },
  { key: "integrations", label: "Integrations", icon: "integrations", manageOnly: true, group: "enterprise" },
  { key: "apiKeys", label: "API Keys", icon: "integrations", manageOnly: true, group: "enterprise" },
  { key: "powerBi", label: "Microsoft Power BI", icon: "integrations", group: "enterprise" },
  { key: "inayaCode", label: "Inaya Code", icon: "integrations", group: "enterprise" },
  { key: "aiAssistants", label: "AI Assistants (ChatGPT, Claude)", icon: "integrations", group: "enterprise" },
  { key: "payrollTax", label: "Payroll & Tax Providers", icon: "integrations", group: "enterprise", manageOnly: true },
  { key: "storageControlPlane", label: "Storage Control Plane", icon: "health", manageOnly: true, group: "enterprise" },
  { key: "dataSources", label: "Data Sources", icon: "integrations", manageOnly: true, group: "enterprise" },
  { key: "nas", label: "Sovereign NAS", icon: "integrations", manageOnly: true, group: "enterprise" },
  { key: "aiSecurity", label: "AI Security", icon: "lock", manageOnly: false, group: "enterprise" },
  { key: "sqlConsole", label: "SQL Console", icon: "activity", manageOnly: true, group: "enterprise" },
  { key: "s3Compat", label: "S3-Compatible Storage", icon: "integrations", manageOnly: true, group: "enterprise" },
  { key: "executive", label: "Executive", icon: "executive", manageOnly: true, group: "enterprise" },
  { key: "dataRooms", label: "Data Rooms", icon: "dataRooms", manageOnly: true, group: "enterprise" },
  { key: "cloudBackup", label: "Cloud Backup", icon: "health", manageOnly: true, group: "enterprise" },
  { key: "enterpriseHardening", label: "Export & Migration", icon: "enterpriseHardening", manageOnly: true, group: "enterprise" },
  { key: "ai", label: "AI Assistant", icon: "aiAssistant", group: "settings" },
  { key: "billing", label: "Billing", icon: "billing", manageOnly: true, group: "settings" },
  { key: "settings", label: "Settings", icon: "settings", manageOnly: true, group: "settings" },
  { key: "dataImport", label: "Import data", icon: "settings", manageOnly: true, group: "settings" },
  { key: "switchover", label: "Switch to Inaya", icon: "settings", manageOnly: true, group: "settings" },
  { key: "studio", label: "Customization Studio", icon: "settings", manageOnly: true, group: "settings" },
  // ERP mode (docs/erp-mode-plan.md): personal layout and theme, for everyone.
  { key: "appearance", label: "Appearance", icon: "settings", group: "settings" },
];

export const GROUP_LABELS = {
  core: "Core",
  collaboration: "Collaboration",
  operations: "Operations",
  industry: "Industry",
  trust: "Trust & Security",
  enterprise: "Enterprise",
  settings: "Settings",
};

/** The exact visibility predicate the sidebar has always used (src/app/business/page.js),
 *  lifted out so the command palette's search index can apply identical gating instead of
 *  drifting from it (the 17-vs-72 entry gap this module fixes was exactly that kind of drift). */
/** An accountant or auditor from another firm (lib/outsideAccess.js) sees only these screens; the server refuses the rest. */
export const OUTSIDE_VIEWS = ["finance", "finPlan", "reportBuilder", "security"];
export const isOutsider = (membership) => !!membership?.accessScope?.startsWith?.("outside_");
export function isNavItemVisible(item, { canManage, membership, vertical }) {
  if (item.notReady) return false;
  if (isOutsider(membership)) return OUTSIDE_VIEWS.includes(item.key);
  return (
    (!item.manageOnly || canManage || (item.adminRole && hasAdminRole(membership, item.adminRole, { read: true }))) &&
    (!item.verticalOnly || (Array.isArray(item.verticalOnly) ? item.verticalOnly.includes(vertical) : item.verticalOnly === vertical)) &&
    (!item.opsOnly || membership?.manageOrders === true) &&
    (!item.connectOnly || membership?.inayaConnect === true) &&
    (!item.erxOnly || membership?.erx === true)
  );
}

// A handful of modules whose label alone is a weak search term (acronyms,
// or a name that doesn't suggest what you'd actually search for). Every
// item without an override here still gets a real, matchable search string
// from its label + group — this map only improves matching, it's never
// required for an item to be findable.
const SEARCH_SYNONYMS = {
  finPlan: "budget budgets forecast cash flow cashflow month end close lock period fixed assets asset register depreciation amortisation revenue recognition deferred income group accounts consolidation intercompany multi company tax return vat calendar credit limit bank feed plaid",
  sourcing: "rfq request for quote quotation compare quotes supplier contract contracts renewal spend analysis supplier portal punchout punch-out oci cxml catalogue",
  logistics: "shipping shipment shipments carrier courier dhl fedex ups tracking parcel delivery trip route planning transport rfid consignment abc analysis dead stock slow moving dropship direct shipment customs commercial invoice packing list hs code tariff branch planning control tower supply chain",
  manufacturing: "mrp material requirements planning production schedule machine work centre work center routing shop floor job subcontract outside processing engineering change eco bill of materials bom version configurator configure options oee",
  qualitySafety: "quality ncr nonconformance non-conformance capa corrective preventive action spc statistical process control chart calibration gauge measuring haccp food safety iso 9001 14001 45001 audit",
  projectControl: "gantt chart project plan milestones critical path timesheet project invoice project budget profit resources workload subcontractor percentage of completion portfolio baseline",
  serviceContracts: "service contract sla maintenance contract warranty visit facebook instagram social media inbox comments messenger",
  fleet: "maintenance equipment machine condition sensor iot predictive maintenance fleet vehicle car truck van fuel insurance registration map gis geo location",
  talent: "recruitment recruiting hiring applicant ats vacancy job candidate interview performance review appraisal goals okr training course lms learning benefits insurance headcount workforce planning",
  reportBuilder: "report builder custom report self service bi dashboard chart pivot data warehouse export s3 prediction predictive analytics forecast form builder web form survey explain report",
  privacyDesk: "gdpr privacy dsar subject access request erasure right to be forgotten consent record of processing breach sanctions screening denied party ofac watchlist",
  education: "education school college students fees attendance exams admissions results guardians parents",
  hospitality: "hospitality restaurant cafe reservations tables waitlist menu recipes wastage shifts roster checklists guests",
  inayaConnect: "whatsapp whats app inbox chat messages customer messages business assistant document intake bills on whatsapp",
  manageOrders: "work order work orders repair order repair orders job card technician mechanic workshop dispatch scheduler maintenance cheque cheques check checks purchase orders",
  ideas: "idea ideas suggestion suggest feature request improvement feedback roadmap vote",
  workforce: "time clock clock in clock out break attendance timesheet rota shifts schedule commission tips checklist incident branch location manage users roles permissions staff attendance machine fingerprint biometric import zkteco",
  online: "online store ecommerce e-commerce web shop website storefront shopify woocommerce woo sync channel checkout cart stripe safepay card payments cash on delivery bank transfer delivery shipping",
  growth: "customer 360 loyalty points rewards gift cards store credit promotions coupons offers membership segments win-back retention",
  pos: "pos point of sale register till checkout cashier receipt sell retail shop counter barcode",
  crm: "crm customers leads deals pipeline sales contacts forecast target sales area campaign results",
  studio: "customization customise customize studio brand branding logo colour color colours colors font theme white label rename modules words terminology",
  appointments: "appointments calendar booking bookings schedule meetings availability reminders consultations",
  campaigns: "email campaigns marketing newsletter mass email mailing promotions sequences unsubscribe",
  hr: "hr employees staff leave",
  payrollTax: "payroll tax provider employment hero keypay deel hmrc vat mtd making tax digital avalara return filing",
  aiAssistants: "ai gateway mcp chatgpt claude openai anthropic assistant connector connectors",
  payroll: "payroll salary salaries payslip payslips wages tax eobi wps gratuity bank file",
  myPayslips: "my payslip payslips salary slip download",
  procurement: "procurement purchase orders rfq suppliers vendors",
  finance: "finance invoices expenses payments accounting",
  aiActions: "ai actions approvals pending review",
  actionInbox: "erx enterprise resource execution action inbox proposals recommendations approve transfer shortage exceptions rules automation",
  mlStudio: "ai ml machine learning models",
  s3Compat: "s3 storage api compatible credentials",
  sqlConsole: "sql database query console",
  nas: "nas network attached storage appliances shares",
  dataRooms: "data rooms vdr diligence investors",
  whatIf: "what if simulation digital twin scenario",
  appearance: "appearance layout simple view erp mode classic theme display",
};

/** Search terms for one nav item -- used by the command palette (unifiedSearch). */
export function searchWordsFor(item) {
  const override = SEARCH_SYNONYMS[item.key];
  if (override) return override.toLowerCase();
  return `${item.label} ${GROUP_LABELS[item.group] || ""}`.toLowerCase();
}
