// src/lib/navigation/launcher.js
//
// Business Workspace redesign (2026-10-18). Turns the 72-entry NAV_ITEMS
// list into (1) a short sidebar — everyday areas + the person's pinned apps
// + the page they're on — and (2) the grouped "All apps" launcher.
// Framework-free and pure, so it is unit-tested directly. Visibility is
// NEVER decided here: callers pass items already filtered by
// isNavItemVisible(), so role and industry gating are exactly as before.

// The everyday areas shown in the sidebar for everyone who can see them.
export const PRIMARY_NAV_KEYS = ["osHome", "tasks", "documents", "crm", "finance", "inventory", "procurement", "hr", "insights", "chat"];

// An industry OS company gets its own everyday set instead: its industry
// module second, and only the general modules that kind of organization
// uses daily (a school doesn't start its day in Purchasing). Nothing is
// hidden: every other module stays in All apps and can be pinned. The
// industry is read from which industry item is visible, so no extra
// argument is needed.
export const PRIMARY_NAV_KEYS_BY_INDUSTRY = {
  health: ["osHome", "health", "tasks", "documents", "inventory", "procurement", "finance", "hr", "insights", "chat"],
  legal: ["osHome", "legal", "tasks", "documents", "sign", "finance", "crm", "hr", "insights", "chat"],
  regulated: ["osHome", "regulated", "tasks", "documents", "crm", "finance", "inventory", "procurement", "hr", "insights", "chat"],
  financial: ["osHome", "financial", "crm", "documents", "dataRooms", "sign", "finance", "tasks", "insights", "chat"],
  government: ["osHome", "government", "tasks", "documents", "procurement", "inventory", "approvals", "hr", "insights", "chat"],
  education: ["osHome", "education", "tasks", "documents", "finance", "hr", "insights", "chat"],
  hospitality: ["osHome", "hospitality", "crm", "inventory", "procurement", "campaigns", "tasks", "hr", "finance", "insights"],
};

// Simple view (22 Dec 2026): what a new user sees. A menu of at most 8 items chosen from what they said they use Inaya for;
// everything else stays under "More". An industry company always gets its own module second. The Full view is unchanged.
export const SIMPLE_NAV_KEYS = {
  run: ["osHome", "pos", "finance", "inventory", "crm", "procurement", "hr", "tasks"],
  money: ["osHome", "finance", "bookkeeper", "crm", "procurement", "documents", "insights"],
  files: ["osHome", "documents", "shares", "sign", "fileRequests", "tasks"],
  it: ["osHome", "deviceProtection", "documents", "auditTrail", "integrations", "tasks"],
};
export const SIMPLE_MAX = 8;
// Groups folded away under More in the Simple view until asked for (or searched).
export const ADVANCED_GROUPS = ["security", "it"];
export function simpleKeysFor(visible, useCase) {
  const industry = visible.find((i) => PRIMARY_NAV_KEYS_BY_INDUSTRY[i.key]);
  const own = useCase && useCase !== "run" ? SIMPLE_NAV_KEYS[useCase] : null;
  if (!industry) return own || SIMPLE_NAV_KEYS.run;
  return [...new Set(["osHome", industry.key, ...(own || PRIMARY_NAV_KEYS_BY_INDUSTRY[industry.key])])].slice(0, SIMPLE_MAX);
}

/** The primary sidebar keys for whatever industry item is in `visible` (the general set if none). */
export function primaryKeysFor(visible) {
  const industry = visible.find((i) => PRIMARY_NAV_KEYS_BY_INDUSTRY[i.key]);
  return industry ? PRIMARY_NAV_KEYS_BY_INDUSTRY[industry.key] : PRIMARY_NAV_KEYS;
}

// Friendlier sidebar/launcher wording; NAV_ITEMS labels (used by search and
// the command palette) are unchanged.
export const FRIENDLY_LABELS = { osHome: "Home", crm: "Customers", hr: "People", procurement: "Purchasing", chat: "Chat" };

export const LAUNCHER_GROUPS = [
  { id: "work", name: "Everyday work", blurb: "Your team’s day-to-day", keys: ["tasks", "documents", "projects", "departments", "notes", "chat", "meet", "approvals", "actionInbox", "sign", "fileRequests", "shares", "office", "ai", "help", "ideas"] },
  { id: "money", name: "Money", blurb: "Sales, billing and books", keys: ["finance", "crm", "pos", "growth", "online", "appointments", "campaigns", "inventory", "procurement", "manageOrders", "finPlan", "sourcing", "logistics", "manufacturing", "qualitySafety", "projectControl", "serviceContracts", "fleet", "bookkeeper", "documentAutomation", "escrow", "attestations", "support", "portalRequests", "inayaConnect"] },
  { id: "people", name: "People & insight", blurb: "Team, reports and automation", keys: ["hr", "workforce", "payroll", "myPayslips", "talent", "reportBuilder", "insights", "brief", "whatChanged", "activity", "workflows", "whatIf", "executive", "docIntelligence"] },
  { id: "industry", name: "Your industry", blurb: "Built for your kind of organization", keys: ["health", "legal", "regulated", "financial", "government", "education", "hospitality"] },
  { id: "security", name: "Security & compliance", blurb: "Mostly for admins", keys: ["security", "securityReview", "aiActions", "adminDashboard", "governance", "privacyDesk", "complianceReadiness", "ransomware", "resilience", "resilienceTesting", "evidence", "auditTrail", "complianceEvidence", "trustRelationships", "aiSecurity", "identity"] },
  { id: "it", name: "Storage & IT", blurb: "For IT and admins", keys: ["deviceProtection", "gateway", "infrastructure", "storageManager", "nas", "cloudBackup", "storageControlPlane", "s3Compat", "dataSources", "databases", "sqlConsole", "inayaCode", "mlStudio", "dataRooms", "integrations", "webhooks", "apiKeys", "aiAssistants", "payrollTax", "powerBi", "enterpriseHardening"] },
  { id: "settings", name: "Account & settings", blurb: "Your company’s setup", keys: ["billing", "settings", "switchover", "dataImport", "studio", "appearance"] },
];

// The first-run "What will you mainly use Inaya for?" choices and the apps
// each one pins. Pins the person can't see are dropped by the caller's filter.
export const USE_CASES = [
  { id: "run", title: "Running my business", desc: "Tasks, customers, invoices, stock and team in one place.", pins: ["approvals", "documentAutomation"] },
  { id: "money", title: "Finance and invoicing", desc: "Send invoices, track expenses and keep the books up to date.", pins: ["bookkeeper", "documentAutomation", "approvals"] },
  { id: "files", title: "Secure files and sharing", desc: "Store documents encrypted and share them safely with outsiders.", pins: ["shares", "sign", "fileRequests", "notes"] },
  { id: "it", title: "IT and security", desc: "Backups, devices, compliance and who has access to what.", pins: ["deviceProtection", "auditTrail", "complianceReadiness", "integrations"] },
];

export const labelFor = (item) => (item.customLabel ? item.label : FRIENDLY_LABELS[item.key] || item.label); // a company's own name (Customization Studio) wins

// Descriptions for modules that have no page title entry of their own.
export const EXTRA_DESCRIPTIONS = {
  documents: "Encrypted files, organized by department and project.",
  projects: "Group work, tasks and documents by project.",
  departments: "Your company’s teams and who belongs to each.",
  bookkeeper: "Categorize transactions, match receipts and reconcile your bank.",
  docIntelligence: "Pull fields and answers out of uploaded documents.",
  databases: "Managed databases for your own applications.",
  mlStudio: "Run and evaluate AI and machine-learning models.",
  identity: "Connect Entra ID, Active Directory or SCIM and control who has access.",
  appointments: "Online booking page, team calendars, reminders and Google/Outlook sync.",
  campaigns: "Newsletters, offers and follow-up emails to your CRM contacts, with approvals and reports.",
};

/** Pins for a use case, or the default for people who skipped the question. */
export function defaultPins(useCaseId) {
  return (USE_CASES.find((u) => u.id === useCaseId) || USE_CASES[0]).pins.slice();
}

/**
 * The sidebar: primary areas, then pinned apps, then (if the current page is
 * neither) the current page, so the active item is always visible.
 * `visible` = NAV_ITEMS already filtered by isNavItemVisible.
 */
export function sidebarSections({ visible, pins = [], activeKey = null, simple = false, useCase = null, hide = [] }) {
  const byKey = new Map(visible.map((i) => [i.key, i]));
  const primary = (simple ? simpleKeysFor(visible, useCase).filter((k) => !hide.includes(k)) : primaryKeysFor(visible)).map((k) => byKey.get(k)).filter(Boolean);
  const shown = new Set(primary.map((i) => i.key));
  const pinned = [...new Set(pins)].map((k) => byKey.get(k)).filter((i) => i && !shown.has(i.key));
  pinned.forEach((i) => shown.add(i.key));
  // "browse" (Departments / Projects / Documents) is reached through "documents".
  const activeNavKey = activeKey === "browse" ? "documents" : activeKey;
  const current = activeNavKey && !shown.has(activeNavKey) && byKey.get(activeNavKey) ? byKey.get(activeNavKey) : null;
  return { primary, pinned, current, moreCount: Math.max(0, visible.length - primary.length - pinned.length) };
}

/** Launcher groups for the visible items, filtered by a search string and group id. */
export function launcherGroups({ visible, query = "", groupId = "all", describe = () => "" }) {
  const q = query.trim().toLowerCase();
  const byKey = new Map(visible.map((i) => [i.key, i]));
  const placed = new Set();
  const groups = LAUNCHER_GROUPS.map((g) => ({ ...g, items: g.keys.map((k) => byKey.get(k)).filter(Boolean) }));
  groups.forEach((g) => g.items.forEach((i) => placed.add(i.key)));
  const rest = visible.filter((i) => !placed.has(i.key));
  if (rest.length) groups.push({ id: "more", name: "More", blurb: "", items: rest });
  return groups
    .filter((g) => groupId === "all" || g.id === groupId)
    .map((g) => ({ ...g, items: g.items.filter((i) => !q || `${labelFor(i)} ${i.label} ${describe(i.key)}`.toLowerCase().includes(q)) }))
    .filter((g) => g.items.length);
}

// Per-person, per-company preferences kept in the browser (a convenience:
// losing them only means the defaults come back).
const prefKey = (orgId) => `inaya_bw_nav:${orgId}`;
// The Simple view and its own pins; left out entirely for someone who has never used it.
const simplePart = (v) => ({ ...(v.simple ? { simple: true } : {}), ...(Array.isArray(v.simplePins) && v.simplePins.length ? { simplePins: v.simplePins.filter((p) => typeof p === "string").slice(0, 20) } : {}) });
export function readNavPrefs(storage, orgId) {
  try {
    const v = JSON.parse(storage.getItem(prefKey(orgId)) || "null");
    if (v && Array.isArray(v.pins)) return { pins: v.pins.filter((p) => typeof p === "string").slice(0, 20), useCase: v.useCase || null, welcomed: !!v.welcomed, ...simplePart(v) };
  } catch { /* storage blocked or bad JSON: defaults */ }
  return null;
}
export function writeNavPrefs(storage, orgId, prefs) {
  try { storage.setItem(prefKey(orgId), JSON.stringify({ pins: prefs.pins || [], useCase: prefs.useCase || null, welcomed: !!prefs.welcomed, ...simplePart(prefs) })); return true; } catch { return false; }
}
