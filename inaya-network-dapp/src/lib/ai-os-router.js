// src/lib/ai-os-router.js
//
// Enterprise OS SOW, Phase 6 — the OS-Level AI Assistant. Confirmed
// before writing this: Business/Security/Learn assistants all follow the
// same real convention (build*Context/*_TOOL_DECLARATIONS/run*Tool/
// *SystemInstruction exports) and already share one library harness for
// their Groq fallback path (groqFallback.js's runGroqToolLoop) — but the
// Gemini-primary path is independently duplicated per route, and there
// is no top-level router dispatching across more than one domain's tools
// in a single conversation.
//
// This is a thin dispatch shim, deliberately — it does not reimplement
// any tool's actual logic, so a bug here can't change what
// runBusinessTool/runSecurityTool actually do. It only: (1) merges tool
// declarations with a name prefix so Gemini sees one combined tool list
// with no collisions, (2) routes a call by that prefix to the real
// existing dispatcher, (3) builds a combined context object once per
// request.
//
// TWO PAIRINGS, not four assistants merged into one: org scope merges
// Business + Security (an org member's natural OS-level question set);
// wallet scope merges a new search_docs tool (wrapping RAG's existing
// retrieveContext with domain:"docs", the exact same call
// /api/ai/chat itself makes) + Security (the dApp's natural pairing —
// Docs is already public/RAG-grounded, Security is already
// identity/wallet-scoped, neither fits a wallet-holder's questions about
// Business Workspace data, which doesn't apply outside an org). Learn is
// excluded from both v1 routers — it's wallet/video-scoped with no clear
// OS-level use case yet.

import { supportContactFacts } from "./supportPhone.js";
import { Type } from "@google/genai";
import { buildBusinessContext, runBusinessTool, BUSINESS_TOOL_DECLARATIONS, businessSystemInstruction } from "./ai-business-tools.js";
import { buildSecurityContext, runSecurityTool, SECURITY_TOOL_DECLARATIONS } from "./ai-security-tools.js";
import { buildHealthContext, runHealthTool, HEALTH_TOOL_DECLARATIONS, healthSystemInstruction } from "./ai-health-tools.js";
import { buildLegalContext, runLegalTool, LEGAL_TOOL_DECLARATIONS, legalSystemInstruction } from "./ai-legal-tools.js";
import { buildComplianceContext, runComplianceTool, COMPLIANCE_TOOL_DECLARATIONS, complianceSystemInstruction } from "./ai-compliance-tools.js";
import { buildGovernanceContext, runGovernanceTool, GOVERNANCE_TOOL_DECLARATIONS, governanceSystemInstruction } from "./ai-governance-tools.js";
import { buildInvestmentContext, runInvestmentTool, INVESTMENT_TOOL_DECLARATIONS, investmentSystemInstruction } from "./ai-investment-tools.js";
import { buildPrivateCapitalContext, runPrivateCapitalTool, PRIVATE_CAPITAL_TOOL_DECLARATIONS, privateCapitalSystemInstruction } from "./ai-private-capital-tools.js";
import { buildAuditContext, runAuditTool, AUDIT_TOOL_DECLARATIONS, auditSystemInstruction } from "./ai-audit-tools.js";
import { buildRegulatoryContext, runRegulatoryTool, REGULATORY_TOOL_DECLARATIONS, regulatorySystemInstruction } from "./ai-regulatory-tools.js";
import { buildGovernmentContext, runGovernmentTool, GOVERNMENT_TOOL_DECLARATIONS, governmentSystemInstruction } from "./ai-government-tools.js";
import { buildEducationContext, runEducationTool, EDUCATION_TOOL_DECLARATIONS, educationSystemInstruction } from "./ai-education-tools.js";
import { buildHospitalityContext, runHospitalityTool, HOSPITALITY_TOOL_DECLARATIONS, hospitalitySystemInstruction } from "./ai-hospitality-tools.js";
import { buildResilienceContext, runResilienceTool, RESILIENCE_TOOL_DECLARATIONS, resilienceSystemInstruction } from "./ai-resilience-tools.js";
import { retrieveContext, formatAttribution } from "./rag/retrieve.js";
import { getAttentionItems } from "./institutional-attention.js";
import { OPERATIONS_TOOL_DECLARATIONS, runOperationsTool } from "./ai-operations-tools.js";
import { EVIDENCE_TOOL_DECLARATIONS, WHATIF_TOOL_DECLARATIONS, runEvidenceTool } from "./ai-evidence-tools.js";
import { PAYROLL_TAX_TOOL_DECLARATIONS, runPayrollTaxTool } from "./ai-payroll-tax-tools.js";
import { MODULE_TOOL_DECLARATIONS, runModuleTool, MODULE_TOOL_INSTRUCTION } from "./ai-module-tools.js";

const DOCS_TOOL_DECLARATION = {
  name: "search_docs",
  description:
    "Search Inaya's general product documentation (features, FAQs, how things work) for conceptual questions. Not for security-specific questions — use security_search_security_documentation for those.",
  parameters: {
    type: Type.OBJECT,
    properties: { query: { type: Type.STRING, description: "The question to search documentation for." } },
    required: ["query"],
  },
};

/** Mirrors ai-security-tools.js's own searchSecurityDocumentation exactly
 *  (same retrieveContext call shape, same found:false/excerpts/attribution
 *  response shape) but domain:"docs" instead of domain:"security" — the
 *  same call /api/ai/chat itself makes for the Docs Assistant. */
async function searchDocs(args) {
  const query = args?.query;
  if (!query) return { error: "query is required." };
  const { chunks, hasResults } = await retrieveContext({ query, domain: "docs" });
  if (!hasResults) return { found: false, message: "No indexed Inaya documentation matches this question." };
  return {
    found: true,
    excerpts: chunks.map((c) => ({ title: c.title, section: c.section, text: c.text })),
    attribution: formatAttribution(chunks).trim(),
  };
}

// Institutional Trust Infrastructure SOW, Phase 3 — a genuinely
// cross-vertical tool (unlike everything else here, which is prefixed
// per-domain), since "what needs my attention today" is exactly the kind
// of query no single vertical's tool set can answer. Declared unprefixed,
// dispatched directly in runOsTool() below rather than through
// withPrefix()/a per-domain runXTool.
const ATTENTION_TOOL_DECLARATION = {
  name: "get_attention_items",
  description:
    "Get everything the caller is personally authorized to act on right now, merged across modules: AI-proposed actions awaiting their approval, their own overdue tasks, and documents pending review. Use this for requests like \"what needs my attention\", \"what's pending for me\", or \"show me everything I need to act on today\".",
  parameters: { type: Type.OBJECT, properties: {} },
};

function withPrefix(declarations, prefix) {
  return declarations.map((d) => ({ ...d, name: `${prefix}_${d.name}` }));
}

/** buildOsContext({scope:"org", orgId, membership, email}) or
 *  buildOsContext({scope:"wallet", walletAddress}). Returns the combined
 *  ctx object runOsTool() dispatches through — never passed to a tool
 *  function directly except via that dispatch, so each underlying
 *  tool set only ever sees the exact ctx shape it already expects. */
export async function buildOsContext(input) {
  if (input?.scope === "org") {
    const { orgId, membership, email } = input;
    const [businessCtx, securityCtx, healthCtx, legalCtx, complianceCtx, investmentCtx, privateCapitalCtx, auditCtx, regulatoryCtx, governmentCtx, resilienceCtx, governanceCtx, educationCtx, hospitalityCtx] = await Promise.all([
      buildBusinessContext({ orgId, membership, email }),
      buildSecurityContext({ identityId: email }).catch(() => null),
      // Healthcare & Legal Expansion SOW, Phase 5/9 — built unconditionally
      // for every org (cheap: it's just getAccessibleScope(), already
      // computed once per request for business/security too) rather than
      // gated on the org's configured vertical, since a member of a
      // "general" org with zero patients/matters just gets empty scope
      // arrays and every health_/legal_ tool naturally returns empty
      // results — no separate vertical-detection branch needed here.
      buildHealthContext({ orgId, membership, email }).catch(() => null),
      buildLegalContext({ orgId, membership, email }).catch(() => null),
      // Financial Services & Regulated Enterprise SOW, Phase 4/2 — same
      // "build unconditionally, let the tools naturally return empty"
      // reasoning as health/legal above.
      buildComplianceContext({ orgId, membership, email }).catch(() => null),
      buildInvestmentContext({ orgId, membership, email }).catch(() => null),
      buildPrivateCapitalContext({ orgId, membership, email }).catch(() => null),
      // Phase 6 — Audit and Regulatory copilots, same unconditional-build
      // reasoning: an org with no compliance data just gets empty results.
      buildAuditContext({ orgId, membership, email }).catch(() => null),
      buildRegulatoryContext({ orgId, membership, email }).catch(() => null),
      // Government & Public Sector Sovereign OS SOW, Phase 1/3 — same
      // unconditional-build reasoning: a non-government org just gets
      // empty case/record/policy-kb results from every government_ tool.
      buildGovernmentContext({ orgId, membership, email }).catch(() => null),
      buildResilienceContext({ orgId, membership, email }).catch(() => null),
      buildGovernanceContext({ orgId, membership, email }).catch(() => null),
      // Education OS: same unconditional-build reasoning; every education_
      // tool re-checks the caller's education role itself.
      buildEducationContext({ orgId, membership, email }).catch(() => null),
      // Hospitality OS: every hospitality_ tool re-checks the caller's role and location scope itself.
      buildHospitalityContext({ orgId, membership, email }).catch(() => null),
    ]);
    return { scope: "org", opsCtx: { orgId, membership, email }, businessCtx, securityCtx, healthCtx, legalCtx, complianceCtx, investmentCtx, privateCapitalCtx, auditCtx, regulatoryCtx, governmentCtx, resilienceCtx, governanceCtx, educationCtx, hospitalityCtx };
  }
  if (input?.scope === "wallet") {
    const { walletAddress } = input;
    const securityCtx = await buildSecurityContext({ identityId: walletAddress.toLowerCase() }).catch(() => null);
    return { scope: "wallet", securityCtx };
  }
  throw new Error('buildOsContext: scope must be "org" or "wallet".');
}

export function getOsToolDeclarations(scope) {
  if (scope === "org") {
    return [
      DOCS_TOOL_DECLARATION, // "what is Inaya Code", "what does the DevOps add-on cost": the company's own records can't answer these (25 Dec 2026)
      ATTENTION_TOOL_DECLARATION,
      ...withPrefix(BUSINESS_TOOL_DECLARATIONS, "business"),
      ...withPrefix(OPERATIONS_TOOL_DECLARATIONS, "ops"),
      ...withPrefix(EVIDENCE_TOOL_DECLARATIONS, "evidence"),
      ...withPrefix(WHATIF_TOOL_DECLARATIONS, "whatif"),
      ...withPrefix(PAYROLL_TAX_TOOL_DECLARATIONS, "pt"),
      ...withPrefix(SECURITY_TOOL_DECLARATIONS, "security"),
      ...withPrefix(HEALTH_TOOL_DECLARATIONS, "health"),
      ...withPrefix(LEGAL_TOOL_DECLARATIONS, "legal"),
      ...withPrefix(COMPLIANCE_TOOL_DECLARATIONS, "compliance"),
      ...withPrefix(INVESTMENT_TOOL_DECLARATIONS, "investment"),
      ...withPrefix(PRIVATE_CAPITAL_TOOL_DECLARATIONS, "pc"),
      ...withPrefix(AUDIT_TOOL_DECLARATIONS, "audit"),
      ...withPrefix(REGULATORY_TOOL_DECLARATIONS, "regulatory"),
      ...withPrefix(GOVERNMENT_TOOL_DECLARATIONS, "government"),
      ...withPrefix(RESILIENCE_TOOL_DECLARATIONS, "resilience"),
      ...withPrefix(GOVERNANCE_TOOL_DECLARATIONS, "governance"),
      ...withPrefix(EDUCATION_TOOL_DECLARATIONS, "education"),
      ...withPrefix(HOSPITALITY_TOOL_DECLARATIONS, "hospitality"),
    ];
  }
  if (scope === "wallet") {
    return [DOCS_TOOL_DECLARATION, ...withPrefix(SECURITY_TOOL_DECLARATIONS, "security")];
  }
  throw new Error('getOsToolDeclarations: scope must be "org" or "wallet".');
}

/** The dispatch shim itself — strips the domain prefix and calls straight
 *  into the real, unmodified runBusinessTool/runSecurityTool. */
export async function runOsTool(name, args, ctx) {
  if (name === "search_docs") return searchDocs(args);
  if (name === "get_attention_items" && ctx.businessCtx) {
    return getAttentionItems({ orgId: ctx.businessCtx.orgId, membership: ctx.businessCtx.membership, email: ctx.businessCtx.email, businessCtx: ctx.businessCtx });
  }
  if (name.startsWith("pt_") && ctx.opsCtx) return runPayrollTaxTool(name.slice("pt_".length), args, ctx.opsCtx);
  if (name.startsWith("ops_") && ctx.opsCtx) return runOperationsTool(name.slice("ops_".length), args, ctx.opsCtx);
  if ((name.startsWith("evidence_") || name.startsWith("whatif_")) && ctx.opsCtx) return runEvidenceTool(name.replace(/^(evidence|whatif)_/, ""), args, ctx.opsCtx);
  if (name.startsWith("business_") && ctx.businessCtx) return runBusinessTool(name.slice("business_".length), args, ctx.businessCtx);
  if (name.startsWith("security_") && ctx.securityCtx) return runSecurityTool(name.slice("security_".length), args, ctx.securityCtx);
  if (name.startsWith("health_") && ctx.healthCtx) return runHealthTool(name.slice("health_".length), args, ctx.healthCtx);
  if (name.startsWith("legal_") && ctx.legalCtx) return runLegalTool(name.slice("legal_".length), args, ctx.legalCtx);
  if (name.startsWith("compliance_") && ctx.complianceCtx) return runComplianceTool(name.slice("compliance_".length), args, ctx.complianceCtx);
  if (name.startsWith("investment_") && ctx.investmentCtx) return runInvestmentTool(name.slice("investment_".length), args, ctx.investmentCtx);
  if (name.startsWith("pc_") && ctx.privateCapitalCtx) return runPrivateCapitalTool(name.slice("pc_".length), args, ctx.privateCapitalCtx);
  if (name.startsWith("audit_") && ctx.auditCtx) return runAuditTool(name.slice("audit_".length), args, ctx.auditCtx);
  if (name.startsWith("regulatory_") && ctx.regulatoryCtx) return runRegulatoryTool(name.slice("regulatory_".length), args, ctx.regulatoryCtx);
  if (name.startsWith("government_") && ctx.governmentCtx) return runGovernmentTool(name.slice("government_".length), args, ctx.governmentCtx);
  if (name.startsWith("resilience_") && ctx.resilienceCtx) return runResilienceTool(name.slice("resilience_".length), args, ctx.resilienceCtx);
  if (name.startsWith("education_") && ctx.educationCtx) return runEducationTool(name.slice("education_".length), args, ctx.educationCtx);
  if (name.startsWith("hospitality_") && ctx.hospitalityCtx) return runHospitalityTool(name.slice("hospitality_".length), args, ctx.hospitalityCtx);
  if (name.startsWith("governance_") && ctx.governanceCtx) return runGovernanceTool(name.slice("governance_".length), args, ctx.governanceCtx);
  return { error: `Unknown or unavailable tool: ${name}` };
}

/** A genuinely new instruction, not a concatenation of business/security's
 *  own instructions — those reference their tools by UNPREFIXED name
 *  (e.g. "get_business_insights"), which would mismatch the actual
 *  prefixed tool names Gemini sees here ("business_get_business_insights")
 *  and confuse the model about what it can actually call. The behavioral
 *  constraints that matter (grounding-only, no speculation, respects real
 *  permissions) are restated in prose instead of copied verbatim. */
export function osSystemInstruction({ scope, orgName, role, isManager, personalization = "" }) {
  if (scope === "org") {
    return businessSystemInstruction({ orgName, role, isManager }) +
      `\n\nYou ALSO have search_docs (no prefix): Inaya's own product documentation. Use it for any question about what an Inaya product, app, module, add-on or package is, what it costs, or how to do something in it (for example Inaya Code, ERX, storage, the desktop apps). Call it before you say that Inaya has no such feature or that you have no information. Answer from what it returns, in plain words, and keep it apart from this company's own data.` +
      `\n\nYou ALSO have get_attention_items (no prefix) — a single cross-module query for "what needs my attention today"/"what's pending for me" requests. It already merges AI action requests awaiting this person's approval, their overdue tasks, and documents pending review, each already filtered to what they're personally authorized to see — never call several list_* tools to try to build this yourself, and never add anything to its results that it didn't return.` +
      `\n\nYou ALSO have Security Layer tools (prefixed security_) for questions about threat status, security events, and how the Security Layer works — ground those answers only in what the tools return, exactly as strictly as your business tools, and never blend a documented policy claim with a live-data claim without saying which is which. If a question isn't covered by any available tool, say so rather than guessing.` +
      `\n\nYou ALSO have Health OS tools (prefixed health_) and Legal OS tools (prefixed legal_), for organizations running those verticals. ${healthSystemInstruction()}\n\n${legalSystemInstruction()}` +
      `\n\nYou ALSO have Regulated Enterprise compliance tools (prefixed compliance_), for organizations running that vertical. ${complianceSystemInstruction()}` +
      `\n\nYou ALSO have Investment Research tools (prefixed investment_), for organizations running the Financial Services vertical. ${investmentSystemInstruction()}` +
      `\n\nYou ALSO have Private Capital tools (prefixed pc_), for organizations running the Private Capital vertical. ${privateCapitalSystemInstruction()}` +
      `\n\nYou ALSO have Audit Copilot tools (prefixed audit_), read-only. ${auditSystemInstruction()}` +
      `\n\nYou ALSO have Regulatory Copilot tools (prefixed regulatory_). ${regulatorySystemInstruction()}` +
      `\n\nYou ALSO have Government OS tools (prefixed government_), for organizations running the Government vertical. ${governmentSystemInstruction()}` +
      `\n\nYou ALSO have Autonomous Resilience Layer tools (prefixed resilience_). ${resilienceSystemInstruction()}` +
      `\n\nYou ALSO have read-only governance tools (prefixed governance_). ${governanceSystemInstruction()}` +
      `\n\nYou ALSO have Evidence Graph tools (prefixed evidence_: list business events, an event's evidence, timeline and 'Why?', and a simulated decision) and What-If Studio tools (prefixed whatif_: run a scenario over the real dependency graph, earlier runs). Simulations never change records; say so, and report UNKNOWN results as unknown.` +
      `\n\nYou ALSO have Education OS tools (prefixed education_), for schools and colleges. ${educationSystemInstruction()}` +
      `\n\nYou ALSO have Hospitality OS tools (prefixed hospitality_), for restaurants, cafes and caterers. ${hospitalitySystemInstruction()}` +
      `

You ALSO have operations tools (prefixed ops_): ops_sales_summary (point-of-sale sales by branch/day/product/cashier for a period), ops_stock_levels (stock on hand, low stock), ops_work_orders (Manage Orders work and repair orders, overdue, unassigned) and ops_payroll_summary (latest payroll run totals, liabilities, exceptions, change from last month; payroll staff only). Use them for sales, stock, work-order and payroll questions; quote the period, currency and as-of time they return, and never invent figures.` +
      `

You ALSO have payroll & tax provider tools (prefixed pt_): connected providers (Employment Hero, HMRC VAT), provider pay runs and their reconciliation with Inaya's books, sync exceptions, HMRC VAT periods and liabilities, VAT return drafts and filing status. pt_draft_vat_return only prepares a draft; pt_propose_vat_filing only asks for approval: never say a return was filed unless vat_return_status shows an HMRC receipt.` + (personalization || "");
  }
  return `You are the Inaya OS Assistant for a connected wallet — you help with general questions about how Inaya works (via search_docs, Inaya's indexed documentation) and this wallet's own security status (via the security_ tools: recent events, threat lookups, reputation detail).

Ground every answer in what a tool actually returns — never invent a feature, a threat verdict, or a security event that wasn't in a tool's response. If search_docs returns found:false, or a security_ tool returns known:false, say plainly that Inaya has no information on that rather than filling the gap with general knowledge. Keep documented-policy answers and live-data answers visibly distinct (e.g. "Per Inaya's documentation..." vs. "Based on current data..."). Never state or imply a specific reporting node's identity. You cannot take any action yourself (block/unblock, change settings) — point the user to the relevant screen's own controls for that.`;
}

// ---------------------------------------------------------------------------------------------------------------
// The Business AI (/api/ai/business-chat) covering every module (owner request 13 Dec 2026). It keeps the business
// tools under their own names (the voice relay and saved prompts use them), and adds every other org tool from the
// OS router (shop counter, stock, work orders, payroll, online store, tickets, timesheets, security, compliance,
// industry editions...) plus the module tools (mod_). Every tool applies its module's own access rules.
const BUSINESS_NAMES = new Set(BUSINESS_TOOL_DECLARATIONS.map((d) => d.name));
export function getBusinessChatToolDeclarations() {
  return [...BUSINESS_TOOL_DECLARATIONS, ...getOsToolDeclarations("org").filter((d) => !d.name.startsWith("business_")), ...withPrefix(MODULE_TOOL_DECLARATIONS, "mod")];
}
export async function runBusinessChatTool(name, args, ctx) {
  if (BUSINESS_NAMES.has(name)) return runBusinessTool(name, args, ctx.businessCtx);
  if (name.startsWith("mod_")) return runModuleTool(name.slice(4), args, ctx.opsCtx);
  return runOsTool(name, args, ctx);
}
export function businessChatSystemInstruction({ orgName, role, isManager, personalization = "" }) {
  return osSystemInstruction({ scope: "org", orgName, role, isManager }) + "\n\n" + MODULE_TOOL_INSTRUCTION +
    "\n\nYou cover every module of Inaya Business OS. When asked about an area, use the matching tool; if no tool covers it, say so plainly." + `\n\n${supportContactFacts()}` + (personalization || "");
}
