// src/lib/erx/register.js -- the module coverage register (ERX SOW 2, 7, 10).
//
// Built from the product itself, not from a list someone has to remember: the screens come from the navigation, the rules from
// the workflow registry, and every company API, scheduled job, feature switch and industry edition is mapped to the module it
// belongs to. test/erx-register.test.mjs reads the real folders and fails when something new has no row here.
//
// Coverage = modules with a tested way from a finding to a checked result ÷ every module. A blocked module stays in the total.
import { NAV_ITEMS, GROUP_LABELS } from "../navigation/navItems.js";
import { WORKFLOWS, HERE, availableFor } from "./registry.js";
import { kindOfWorkflow } from "./delegation.js";
import { SUMMARY_VIEWS } from "./inbox.js";
import { getAction } from "./actions.js";
import { resolveFeature } from "../featureFlags.js";
import { moduleForPath } from "../moduleGate.js";
import { planAllows } from "../planGates.js";
import { workflowSettings } from "./store.js";

/** Shared parts that every module uses (sign-in, search, bell, start-up). They have no screen of their own to put in order. */
export const BASE = "base";
export const NETWORK = "network";
/** Leaves out what belongs to a module this version doesn't have yet. */
const here = (map) => Object.fromEntries(Object.entries(map).filter(([, m]) => m === BASE || m === NETWORK || HERE.has(m)));

/** Every folder under src/app/api/orgs -> the module it serves. */
export const ROUTE_MODULE = here({
  actions: "actionInbox", activity: "activity", "activity-center": "whatChanged", "admin-dashboard": "adminDashboard", "admin-roles": "adminDashboard", "ai-actions": "aiActions", "ai-gateway": "aiAssistants", "ai-security": "aiSecurity", "api-keys": "apiKeys", "app-handoff": BASE, appointments: "appointments", attestations: "attestations", audit: "auditTrail",
  "backup-credentials": "cloudBackup", "backup-schedules": "cloudBackup", billing: "billing", "board-reports": "executive", branding: "studio", brief: "brief", "business-events": "evidence", campaigns: "campaigns", chat: "chat", code: "inayaCode", commerce: "pos", compliance: "complianceReadiness", connect: "inayaConnect", "continuity-plans": "resilience", create: BASE, "critical-functions": "resilience", crm: "crm", customization: "studio",
  dashboard: "osHome", "dashboard-trends": "osHome", "data-quality": "integrations", "data-residency-policy": "storageManager", "data-room-templates": "dataRooms", "data-rooms": "dataRooms", "data-sources": "dataSources", "demo-reset": BASE, departments: "departments", devices: "deviceProtection", "digital-twin": "whatIf", "doc-intelligence": "docIntelligence", documents: "documents", "documents-automation": "documentAutomation", "dr-runbooks": "resilience",
  education: "education", "endpoint-backup": "deviceProtection", escrow: "escrow", "evidence-export": "complianceEvidence", executive: "executive", "export-requests": "enterpriseHardening", "export-zip": "documents", exports: "enterpriseHardening", features: "settings", "file-locks": "documents", "file-prefs": "documents", "file-requests": "fileRequests", finance: "finance", financial: "financial", gateway: "gateway", governance: "governance", government: "government", growth: "growth", guide: BASE, "guided-tasks": BASE,
  health: "health", hospitality: "hospitality", hr: "hr", "ict-assets": "resilience", ideas: "ideas", imports: "dataImport", incidents: "resilience", infrastructure: "infrastructure", insights: "insights", integrations: "integrations", inventory: "inventory", invite: "settings", legal: "legal", license: "billing", login: BASE, logout: BASE, members: "settings", metrics: "adminDashboard", mfa: "security", migrations: "enterpriseHardening", "ml-studio": "mlStudio", nas: "nas", notes: "notes", notifications: BASE, notify: BASE,
  office: "office", online: "online", "operational-resilience": "resilience", ops: "manageOrders", passkeys: "security", payroll: "payroll", "payroll-tax": "payrollTax", "pending-approvals": "approvals", "portal-requests": "portalRequests", powerbi: "powerBi", pqc: "deviceProtection", "private-capital": "financial", "privileged-sessions": "resilience", procurement: "procurement", projects: "projects", rds: "databases", regulated: "regulated", "regulated-export-packages": "regulated", replication: "storageControlPlane", resilience: "resilience", "resilience-tests": "resilienceTesting", "risk-register": "resilience",
  "s3-compat": "s3Compat", sales: "crm", search: BASE, security: "security", session: BASE, settings: "settings", "setup-checklist": "osHome", share: "shares", shares: "shares", sign: "sign", "sod-rules": "resilience", sso: "identity", "step-up": "security", stock: "inventory", storage: "storageControlPlane", support: "support", switchover: "switchover", tasks: "tasks", training: "hr", "trust-health": "osHome", "trust-relationships": "trustRelationships", uploads: "documents", "vendor-records": "resilience", webhooks: "webhooks", workflows: "workflows", workforce: "workforce",
});
/** Every scheduled job in vercel.json -> its module. "network" jobs belong to the storage network and wallet app, not to Inaya Business OS. */
export const JOB_MODULE = here({
  "/api/cron/actions": "actionInbox", "/api/cron/invoices-mark-overdue": "finance", "/api/cron/health-report-email": "adminDashboard", "/api/cron/business-ops": "osHome", "/api/cron/online-commerce": "online", "/api/cron/share-expiry": "shares", "/api/cron/governance-lifecycle": "governance", "/api/cron/org-webhooks": "webhooks", "/api/cron/notes-purge": "notes", "/api/cron/execute-approved-ai-actions": "aiActions", "/api/cron/no-plan-reminders": "billing", "/api/cron/licenses": "billing",
  "/api/cron/resilience-tests": "resilienceTesting", "/api/cron/nas-watchdog": "nas", "/api/cron/s3-lifecycle": "s3Compat", "/api/cron/s3-notifications": "s3Compat", "/api/cron/cloud-backup-run": "cloudBackup", "/api/cron/storage-backup-run": "storageControlPlane", "/api/cron/document-automation": "documentAutomation", "/api/cron/workflows": "workflows", "/api/cron/support": "support", "/api/cron/engagement": "campaigns", "/api/cron/ai-security-anomalies": "aiSecurity", "/api/cron/identity": "identity", "/api/cron/bookkeeper": "bookkeeper", "/api/cron/ops": "manageOrders", "/api/cron/payroll-tax-sync": "payrollTax", "/api/cron/connect": "inayaConnect", "/api/cron/rag-reingest": "ai",
  "/api/cron/ha-gateway": NETWORK, "/api/nodes/settlements/release": NETWORK, "/api/cron/watcher-backup": NETWORK, "/api/security/cron/checkpoint-reputation": NETWORK, "/api/cron/db-backup": NETWORK, "/api/bridge/cron/index-events": NETWORK, "/api/bridge/cron/relay-messages": NETWORK, "/api/interop/wtt/relay": NETWORK, "/api/backup/cron/check-pins": NETWORK, "/api/backup/cron/verify-integrity": NETWORK, "/api/backup/cron/recover": NETWORK, "/api/cron/nodes-snapshot": NETWORK, "/api/cron/proof-spotcheck": NETWORK, "/api/cron/founders-journey": NETWORK, "/api/cron/uptime": NETWORK,
});
/** Every feature switch -> its module. */
export const FLAG_MODULE = here({
  FEATURE_ADVANCED_SHARING: "shares", FEATURE_AI_GATEWAY: "aiAssistants", FEATURE_COMMERCE: "online", FEATURE_COMPLIANCE_READINESS: "complianceReadiness", FEATURE_CUSTOMER_MANAGED_KEYS: "storageControlPlane", FEATURE_DATA_ROOM_V2: "dataRooms", FEATURE_DEVICE_CONTROL: "deviceProtection", FEATURE_DLP: "governance", FEATURE_DRM_VIEWER: "shares", FEATURE_ENDPOINT_BACKUP_V2: "deviceProtection", FEATURE_ERX: "actionInbox", FEATURE_FILE_GOVERNANCE: "governance", FEATURE_FILE_WORKFLOW_AUTOMATION: "documents", FEATURE_GOVERNMENT_SECURITY_PROFILE: "government", FEATURE_INAYA_CODE: "inayaCode", FEATURE_INAYA_CONNECT: "inayaConnect",
  FEATURE_INFRASTRUCTURE: "infrastructure", FEATURE_MANAGE_ORDERS: "manageOrders", FEATURE_MEET: "meet", FEATURE_PAYROLL_TAX_PROVIDERS: "payrollTax", FEATURE_POWER_BI: "powerBi", FEATURE_PQC: "deviceProtection", FEATURE_QUALITY_ATP: "inventory", FEATURE_RANSOMWARE_SIGNALS: "ransomware", FEATURE_SECURE_CHAT: "chat", FEATURE_SECURE_NOTES: "notes", FEATURE_SMART_CLASSIFICATION: "governance", FEATURE_SOVEREIGN_GATEWAY: "gateway",
});
/** Services outside Inaya. Rules that read their results were tested with stored results (fixtures), not against the live service. */
export const EXTERNAL = [
  { name: "Bank feeds and statement files", modules: ["bookkeeper", "finance"], use: "Bank lines to match", tested: "Imported statement files (real importer). A live bank feed wasn't used." },
  { name: "Payment providers (Stripe, manual transfer)", modules: ["billing", "finance", "online"], use: "Package and customer payments", tested: "Stored payment records only. No payment was made." },
  { name: "Email delivery", modules: ["campaigns", "support", "crm"], use: "Campaigns, replies", tested: "The draft is made; nothing was sent." },
  { name: "WhatsApp Business", modules: ["inayaConnect"], use: "Customer chats and orders", tested: "Stored conversations only." },
  { name: "Microsoft 365, Google and Outlook calendars", modules: ["office", "appointments", "meet"], use: "Connected accounts", tested: "Stored connection status only." },
  { name: "Identity providers (Microsoft, Google, Okta, AD/LDAP)", modules: ["identity"], use: "Joiners and leavers", tested: "Stored run results only." },
  { name: "Payroll and tax providers", modules: ["payrollTax"], use: "Pay and tax records", tested: "Stored mismatches only." },
  { name: "Cloud storage and databases (AWS, Azure, Google, NAS devices)", modules: ["cloudBackup", "storageControlPlane", "nas", "databases", "dataSources", "sqlConsole", "s3Compat", "infrastructure"], use: "Backups, databases", tested: "Stored run results only." },
  { name: "Power BI, ChatGPT and Claude", modules: ["powerBi", "aiAssistants"], use: "Connections people approve", tested: "Stored connections only." },
  { name: "Storage network nodes", modules: ["storageManager"], use: "Company storage nodes", tested: "Stored heartbeats only." },
  { name: "Code storage", modules: ["inayaCode"], use: "Private code projects", tested: "Access codes and access rules only. Its own private storage isn't set up yet." },
  { name: "AI model", modules: ["ai", "aiActions", "aiSecurity", "actionInbox"], use: "Optional wording of an explanation", tested: "With a stand-in model, and with the model off: every decision works without it." },
].map((e) => ({ ...e, modules: e.modules.filter((k) => HERE.has(k)) })).filter((e) => e.modules.length);
/** Built and tested as far as possible here, but not counted as covered until something outside this work exists. */
export const BLOCKED = Object.fromEntries(Object.entries({ inayaCode: { dependency: "Its own private storage for encrypted code (the module isn't open to customers without it).", next: "Set up the storage, then run the access code rule against a real code project." } }).filter(([k]) => HERE.has(k)));

/** Shown end to end on screen in the resettable demo company. The rest passed the same automated run, without a demo story. */
export const DEMO_VERIFIED = new Set(["procurement.shortfall", "procurement.order_send", "bookkeeper.supplier_bill", "finance.overdue", "inventory.shortage", "bookkeeper.match", "finance.unmatched", "online.fulfillment", "crm.order_due", "workforce.coverage"]);
export const STATUS = { planned: "Planned", built: "Built and tested", demo: "Demo-verified", pilot: "Pilot-enabled", ga: "Generally available", blocked: "Blocked" };

const SPECIAL = {
  brief: { trigger: "A person opens the Brief", finding: "Counts decisions that wait and results that were checked in the records", action: "Shows them with a link to the same action", done: "The figures are the ones in ERX, for this person only", failure: "The Brief still opens; the action lines are left out" },
  whatChanged: { trigger: "A person opens What Changed?", finding: "Results checked in the records in the chosen period", action: "Shows them in their own section, with a link to the same action", done: "The figures are the ones in ERX, for this person only", failure: "The page still opens; the section is left out" },
  actionInbox: { trigger: "The regular check, or a person presses Check now", finding: "Every rule below", action: "Shows, approves, dismisses, pauses and stops actions", done: "One record per approved action, checked afterwards", failure: "Failed and uncertain results stay in the list until a person has looked at them" },
};
const SAMPLE = { owner: { role: "owner" }, admin: { role: "admin" }, "department manager": { managedDepartmentIds: ["d"], departmentIds: ["d"] }, "HR manager": { hrRole: "manager" }, "finance manager": { financeRole: "manager" }, "finance staff": { financeRole: "staff" }, "storage manager": { storageRole: "manager" }, "NAS manager": { nasRole: "manager" }, "data source manager": { dataSourceRole: "manager" }, "data source staff": { dataSourceRole: "staff" },
  "security admin": { adminRoles: ["securityAdmin"] }, "compliance admin": { adminRoles: ["complianceAdmin"] }, "data governance admin": { adminRoles: ["dataGovernanceAdmin"] }, "device admin": { adminRoles: ["deviceAdmin"] }, "data room admin": { adminRoles: ["vdrAdmin"] }, "integration admin": { adminRoles: ["integrationAdmin"] }, "help desk admin": { adminRoles: ["helpdeskAdmin"] }, "storage admin": { adminRoles: ["storageAdmin"] }, "any member": {} };
/** Who a rule is for, read from the rule itself. */
export function peopleFor(test) { const ok = Object.entries(SAMPLE).filter(([, m]) => { try { return test({ role: "member", status: "active", departmentIds: [], managedDepartmentIds: [], email: "sample@example.test", ...m }); } catch { return false; } }).map(([n]) => n); return ok.includes("any member") ? ["any member the record is about or open to"] : ok; }

export const covers = (wf, key) => wf.module === key || !!wf.modules?.includes(key);
export const workflowStatus = (wf) => (BLOCKED[wf.module] ? "blocked" : DEMO_VERIFIED.has(wf.key) ? "demo" : "built");

const READY = WORKFLOWS.filter((w) => !w.own); // Inaya's own checks; what companies make themselves is listed apart and never counted as coverage
/** One row per module. `tests` (workflow key -> test files) is only known where the test files are; the running app leaves it out. */
export function buildRegister({ tests = null } = {}) {
  const parts = (map, key) => Object.keys(map).filter((k) => map[k] === key);
  const modules = NAV_ITEMS.map((n) => {
    const rules = READY.filter((w) => covers(w, n.key)); const own = WORKFLOWS.filter((w) => w.own && covers(w, n.key)).map((w) => w.key); const special = SPECIAL[n.key] || null; const blocked = BLOCKED[n.key] || null; const proven = rules.length ? rules.some((w) => !tests || tests[w.key]?.length) : !!special;
    return { key: n.key, label: n.label, group: GROUP_LABELS[n.group] || n.group, apis: parts(ROUTE_MODULE, n.key), jobs: parts(JOB_MODULE, n.key), flags: parts(FLAG_MODULE, n.key), own, industry: n.verticalOnly ? [].concat(n.verticalOnly) : [], external: EXTERNAL.filter((e) => e.modules.includes(n.key)).map((e) => e.name), special, blocked, covered: proven && !blocked, status: blocked ? "blocked" : rules.some((w) => DEMO_VERIFIED.has(w.key)) ? "demo" : proven ? "built" : "planned",
      rules: rules.map((w) => ({ key: w.key, label: w.label, home: w.module, owner: w.owner, people: peopleFor(w.audience), approvers: peopleFor((m) => w.approver(m)), trigger: w.trigger, about: w.about, action: getAction(w.action)?.label || w.action, record: getAction(w.action)?.record || null, done: w.done, nothing: w.nothing || null, recheckHours: w.recheckHours ?? null, confirmBy: w.confirmBy || "record", delegable: !!kindOfWorkflow(w), private: !!w.sensitive || w.scope === "person", needs: [w.entitlement && `package: ${w.entitlement}`, w.feature, w.vertical && `industry: ${[].concat(w.vertical).join(" or ")}`].filter(Boolean), status: workflowStatus(w), tests: tests?.[w.key] || [] })) };
  });
  const covered = modules.filter((m) => m.covered).length; return { modules, totals: { modules: modules.length, covered, blocked: modules.filter((m) => m.blocked).length, percent: Math.round((covered / modules.length) * 1000) / 10, rules: READY.length, own: WORKFLOWS.length - READY.length, demo: READY.filter((w) => DEMO_VERIFIED.has(w.key)).length } };
}

/** The same register for one company: which modules it has, and which rules are on. */
export function companyRegister({ org, settings }) {
  const { modules, totals } = buildRegister(); const features = org?.features; const on = (w) => workflowSettings(settings, w.key);
  const has = (n) => { const nav = NAV_ITEMS.find((x) => x.key === n.key); if (nav.verticalOnly && ![].concat(nav.verticalOnly).includes(org?.vertical || "general")) return false; const gate = moduleForPath(`/api/orgs/${n.apis[0] || ""}`); if (gate && !planAllows(org, gate)) return false; const own = n.flags.filter((f) => n.rules.every((r) => r.needs.includes(f)) && n.rules.length); return own.every((f) => resolveFeature(f, features, process.env, org?.plan || null, org || {})); };
  const rows = modules.map((m) => { const mine = READY.filter((w) => covers(w, m.key)); const usable = [...mine, ...WORKFLOWS.filter((w) => w.own && covers(w, m.key))].filter((w) => availableFor(w, org)); const active = usable.filter((w) => on(w).mode !== "OFF" && !on(w).paused); const available = has(m) && (!mine.length || usable.some((w) => !w.own)); return { key: m.key, label: m.label, group: m.group, status: m.status, available, rules: usable.filter((w) => !w.own || active.includes(w)).map((w) => ({ key: w.key, label: w.label, mode: on(w).mode, paused: on(w).paused })), on: active.length > 0 || (SUMMARY_VIEWS.includes(m.key) || m.key === "actionInbox" ? Object.values(settings.workflows || {}).some((w) => w.mode && w.mode !== "OFF") : false), blocked: m.blocked }; });
  return { totals: { ...totals, available: rows.filter((r) => r.available).length, enabled: rows.filter((r) => r.available && r.on).length }, modules: rows, statusWords: STATUS };
}
