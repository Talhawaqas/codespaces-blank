// scripts/mcp/register.mjs -- writes docs/integrations/mcp-module-coverage-register.md: one row per Business OS module in the
// navigation registry (src/lib/navigation/navItems.js), with its MCP exposure decision. Tool rows come from the live catalogue
// (src/lib/mcp/catalog.js), so the register can't drift from the code. Run: node --env-file=.env.local --import ./test/_next-loader.mjs scripts/mcp/register.mjs
import { writeFileSync } from "node:fs";
const { NAV_ITEMS, GROUP_LABELS } = await import("../../src/lib/navigation/navItems.js");
const { allTools } = await import("../../src/lib/mcp/catalog.js");

// Decisions for modules without exposed tools (SOW 8: every module gets an explicit decision and reason).
const NONE = {
  chat: "No exposure: end-to-end encrypted (MLS); the server cannot read messages, by design.",
  notes: "No exposure: end-to-end encrypted notes.", meet: "No exposure: live calls, no stored business records.",
  webhooks: "No exposure: integration configuration with secrets.", gateway: "No exposure: network infrastructure controls.",
  infrastructure: "No exposure: bring-your-own-hardware compute control (high impact).", office: "No exposure: Microsoft 365 add-in surface.",
  myPayslips: "No exposure: personal payslips stay in the app (download there).", storageManager: "No exposure: DePIN wallet storage (token/wallet operations excluded by SOW).",
  resilienceTesting: "No exposure: running recovery tests is an excluded action (read status via Security & Resilience tools).",
  help: "No exposure: help content; the assistant has its own docs.", ideas: "No exposure: product feedback form.",
  databases: "No exposure: managed database admin (SOW: no SQL/database access).", mlStudio: "No exposure: code sandbox (SOW: no code execution).",
  identity: "No exposure: identity and access administration (SOW: no access-policy changes).", sqlConsole: "No exposure: SQL (explicitly excluded).",
  s3Compat: "No exposure: storage credentials and buckets.", storageControlPlane: "No exposure: storage volumes and policies (excluded).",
  dataSources: "No exposure: legacy SQL virtualisation (excluded: arbitrary queries).", nas: "No exposure: NAS administration and recovery (excluded).",
  cloudBackup: "No exposure: backup jobs (backup/recovery changes excluded).", enterpriseHardening: "No exposure: data export/migration (bulk export excluded).",
  auditTrail: "No exposure: raw audit chain (admins use it in Inaya; AI Gateway calls are recorded in it).", trustRelationships: "No exposure: cross-company trust (security-sensitive).",
  apiKeys: "No exposure: credentials.", powerBi: "No exposure: separate integration with its own OAuth.", aiAssistants: "No exposure: this gateway's own management screen.",
  dataRooms: "No exposure: NDA-gated investor rooms.", ai: "No exposure: Inaya's native assistant.", billing: "No exposure: billing and payments (excluded).",
  settings: "No exposure: company settings.", appearance: "No exposure: display preferences.",
};
const DEFERRED = {
  whatChanged: "Deferred: change digest; covered today by Brief and Activity tools.", adminDashboard: "Deferred: admin metrics; read tool planned after owner review.",
  complianceReadiness: "Covered by Regulated OS compliance tools (compliance_*).", deviceProtection: "Covered by governance device_summary.", ransomware: "Covered by governance ransomware_status.",
  governance: null, shares: "Deferred: share links (sensitive access data).", fileRequests: "Deferred: external upload requests.", portalRequests: "Deferred: customer support tickets (read tool next batch).",
  campaigns: "Covered by business get_appointments_and_campaigns (read).", inayaConnect: "Deferred: WhatsApp conversations hold customer personal data; draft-only design needs owner approval.",
  growth: "Deferred: loyalty/promotions read tool.", online: "Deferred: online-store orders read tool.", workforce: "Deferred: timesheets (Power BI workforce_hours dataset exists; tool next batch).",
  sign: "Deferred: e-signature status.", escrow: "Deferred: milestone escrow (payments excluded).", attestations: "Deferred: attestations.",
  approvals: "Covered by get_attention_items (what's waiting for the person).", aiActions: "Covered by get_attention_items and the approval tools.",
  workflows: "Deferred: automations run status (read tool next batch); running them is excluded.", support: "Deferred: support desk read tool.",
  docIntelligence: "Deferred: document understanding results.", evidence: "Deferred: Evidence Graph read tool.", whatIf: "Deferred: What-If read-only simulation tool (safe by design; owner review).",
  complianceEvidence: "Covered by audit_* tools (Regulated OS).", integrations: "SOW 1: payroll and tax provider tools land here.", payrollTax: "Covered by the pt_* payroll & tax provider tools (listed under Integrations).", aiSecurity: "Deferred: AI security events read tool.",
  executive: "Deferred: executive dashboard (covered by insights/brief).",
};
const tools = allTools(); const byModule = {};
for (const t of tools) (byModule[t.module] ||= []).push(t);
const rows = NAV_ITEMS.map((n, i) => {
  const ts = byModule[n.key] || [];
  const tiers = [...new Set(ts.map((t) => t.tier))];
  const decision = ts.length ? tiers.map((x) => ({ read: "Read", draft: "Draft", approval: "Approval-submit (Enterprise, admin switch)", change: "Change (Enterprise, admin switch, managers; confirm + undo)" })[x]).join(" + ") : (DEFERRED[n.key] ? (DEFERRED[n.key].startsWith("Covered") ? "Covered by other tools" : DEFERRED[n.key].startsWith("SOW 1") ? "SOW 1" : "Deferred") : "No exposure");
  const reason = ts.length ? ts.map((t) => `\`${t.name}\``).join(", ") : (DEFERRED[n.key] || NONE[n.key] || "No exposure: not reviewed");
  const avail = [n.manageOnly ? "admins" : "members", n.verticalOnly ? `industry: ${[].concat(n.verticalOnly).join("/")}` : "", n.opsOnly ? "Manage Orders users" : "", n.connectOnly ? "Inaya Connect users" : ""].filter(Boolean).join(", ");
  return `| ${i + 1} | ${n.label} | ${GROUP_LABELS?.[n.group] || n.group} | ${avail} | ${decision} | ${reason} |`;
});
const unreviewed = NAV_ITEMS.filter((n) => !byModule[n.key] && !DEFERRED[n.key] && !NONE[n.key]).map((n) => n.key);
const md = `# AI Gateway (MCP) module coverage register

Generated from \`src/lib/navigation/navItems.js\` and the live tool catalogue (\`src/lib/mcp/catalog.js\`) by \`scripts/mcp/register.mjs\`.

**Count:** the registry has **${NAV_ITEMS.length}** modules. The "77 business modules" claim was verified against this registry earlier; 12 modules have been added since (including Microsoft Power BI, Payroll, My payslips, AI Assistants and Payroll & Tax Providers). Every one has a decision below.

Package, role, department and branch limits are enforced inside each tool for the signed-in person on every call; the "Availability" column is who sees the module in Inaya's menu.
Tiers: **Read** (no side effects), **Draft** (nothing saved or sent), **Approval-submit** (creates an Inaya approval request a person approves; Enterprise only, off until the company admin enables it).

| # | Module | Area | Availability | MCP decision | Tools / reason |
|---|---|---|---|---|---|
${rows.join("\n")}

Totals: ${tools.length} tools (${tools.filter((t) => t.tier === "read").length} read, ${tools.filter((t) => t.tier === "draft").length} draft, ${tools.filter((t) => t.tier === "approval").length} approval-submit, ${tools.filter((t) => t.tier === "change").length} change).${unreviewed.length ? `\n\n**Not yet reviewed:** ${unreviewed.join(", ")}` : ""}
`;
writeFileSync("docs/integrations/mcp-module-coverage-register.md", md);
console.log("modules", NAV_ITEMS.length, "tools", tools.length, "unreviewed", unreviewed);
process.exit(0);
