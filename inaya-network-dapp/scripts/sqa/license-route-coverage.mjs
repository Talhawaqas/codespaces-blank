// scripts/sqa/license-route-coverage.mjs -- License Manager SOW 9.3: every API route, classified by how it reaches
// company data, and whether the company-license gate covers it.
//
//   node scripts/sqa/license-route-coverage.mjs            -> summary + the routes that need a decision
//   node scripts/sqa/license-route-coverage.mjs --json     -> machine-readable list (used by test/license-route-coverage.test.mjs)
//
// Classes:
//   member          uses requireMembership -> gated centrally (src/lib/licensing/gate.js)
//   license_gated   reaches company data another way and calls companyMayOperate / licenseGate itself
//   platform_admin  Inaya admin portal (isAdminAuthenticated) -- not a company surface
//   cron            scheduled job (CRON_SECRET); jobs acting for a company check companyMayOperate per company
//   not_company     no company data (public pages, wallet / dApp, sign-in, health, webhooks from providers)
//   exempt          deliberately open when restricted (session, help, billing) -- listed in EXEMPT below
//   REVIEW          touches company data without one of the above: must be fixed or justified
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "../..");
const API = path.join(ROOT, "src", "app", "api");

// Routes that serve company data without a member session but are justified (see the permission matrix doc).
export const JUSTIFIED = {
  "public/crm/[[...path]]": "CRM public doors: website lead forms (rate-limited, honeypot), email open pixel (HMAC token), signed social webhooks. Each proves itself without a session and only writes to the one company it names.",
  "orgs/login/sso/callback": "Finishing a company sign-in: it only makes the session, every company API then goes through the gate.",
  code: "Inaya Code on the dApp: people and small teams with a wallet or an email link. It has its own sign-in, its own spaces and plans, and no way to a company's records.",
  "help/ticket": "Help & Support to Inaya: must stay open for a suspended company (SOW 9.2 'Contact support').",
  "help/config": "Help & Support configuration (no company data).",
  "help/visual": "Visual Support: a signed-in user shares a screenshot with Inaya's own support desk; part of 'Contact support', which stays open for a suspended company (SOW 9.2).",
  "help/visual/[id]": "Visual Support: the uploader's own screenshot preview/removal on Inaya's desk; no company data of the customer's organization.",
  "help/visual/[id]/consent": "Visual Support: the uploader's AI-consent choice for their own screenshot on Inaya's desk.",
  "help/visual/video": "Visual Support: a signed-in user starts a video upload to Inaya's own support desk (Contact support stays open for a suspended company).",
  "help/visual/video/[id]": "Visual Support: pieces and completion of the uploader's own video upload on Inaya's desk.",
  "orgs/session": "Sign-in state and the company list: needed to reach Billing and export while restricted.",
  "orgs/logout": "Signing out.",
  "orgs/login/request": "Requesting a sign-in link (no company data).",
  "orgs/login/consume": "Consuming a sign-in link: creates the session and redirects to an allow-listed page (the affiliate portal path matched the scan); no company data.",
  "success/[[...path]]": "Inaya Customer Success portal: Inaya's own contractor workspace, not a customer company's licensed data; every call needs csmFromRequest (partner type csm) and returns only the customers assigned to that manager.",
  "affiliates/[[...path]]": "Inaya Affiliate & Partner Program: Inaya's own referral programme, not customer company data; apply is public and rate-limited, everything else needs partnerFromRequest(type affiliate) on every call and returns only that affiliate's own records.",
  "orgs/mfa/status": "The signed-in person's own MFA status (no company data).",
  "orgs/pending-approvals": "The signed-in person's own pending join requests (no company data).",
  "orgs/create": "Creating a new company (its own license starts unassigned).",
  "stripe-webhook": "Provider webhook (card checkout is retired); writes billing state only.",
  "connect/whatsapp": "Meta's signed WhatsApp webhook: messages are stored while restricted so none are lost; processPending (src/lib/connect/process.js) checks companyMayOperate and answers nothing for a restricted company.",
  "orgs/login/saml/acs": "SAML sign-in return (identity provider POST): signs a person in; company data is reached only afterwards through member routes.",
  "orgs/login/saml/metadata": "Public SAML service-provider metadata (entity id and reply address), no company data.",
  "orgs/app-handoff": "Mobile app sign-in handoff for the signed-in person (no company data).",
  "orgs/app-handoff/exchange": "Mobile app redeems a one-time sign-in code for a session (no company data).",
  "analytics/v1/datasets": "Power BI Analytics API: requireAnalyticsToken (src/lib/analytics/oauth.js) runs connectEligibility -> companyMayOperate on every request.",
  "analytics/v1/datasets/[name]": "Power BI Analytics API: requireAnalyticsToken (src/lib/analytics/oauth.js) runs connectEligibility -> companyMayOperate on every request.",
  "mcp": "Inaya AI Gateway MCP endpoint: resolveBearer (src/lib/mcp/oauth.js) runs gatewayEligibility -> companyMayOperate on every request.",
  "sales/[[...path]]": "Inaya Sales Partner Portal: Inaya's own sales programme, not customer company data; partnerFromRequest (src/lib/salesPortal/core.js) requires an active sales-partner record on every call.",
  "ops/[[...path]]": "Inaya Finance & Sales Operations portal: Inaya's own finance and sales work, not a customer company's data; opsContext (src/lib/opsPortal/core.js) admits only the Inaya owner/admin or the named finance preparer on every call.",
  "partners/[[...path]]": "Inaya Sales Partner management console: managerFromRequest requires owner/admin/sales or finance role in Inaya's own company on every call.",
  "mcp/oauth/consent": "AI Gateway consent for the signed-in person; approve() runs gatewayEligibility (licence, package, policy); no company data.",
  "analytics/oauth/token": "Power BI OAuth token endpoint: issues/refreshes only after connectEligibility (licence, Enterprise, membership); no company data.",
  "analytics/oauth/revoke": "Power BI OAuth revocation (RFC 7009); no company data.",
  "analytics/oauth/approve": "Power BI consent for the signed-in person; connectEligibility checks the licence; no company data.",
  "analytics/oauth/companies": "The signed-in person's companies and whether each can connect Power BI; no company data.",
  "analytics/oauth/email-code": "Emailed sign-in code for the Power BI sign-in window; no company data.",
  "orgs/powerbi": "Power BI admin page (member session).",
  "public/workspace-domain": "Custom-domain lookup for the sign-in page: only the company's public branding (name, logo, colours), never company data.",
  "feedback/upload": "Product feedback to Inaya, not company data.",
  "support/inbound-email/[slug]": "Customers' emails are received and kept while restricted, so no company data is lost; nothing is served.",
  "wallet/s3-compat/credentials": "dApp wallet storage keys: not Business Workspace (SOW 2.1).",
  "wallet/s3-compat/credentials/[accessKeyId]": "dApp wallet storage keys: not Business Workspace (SOW 2.1).",
};
// Inaya's own investor data room (src/lib/dataroom.js): founder-owned, not a company surface.
const NOT_COMPANY_PREFIXES = ["dataroom/"];

// Shared helpers that reach company data without a member session and run the license gate themselves
// (test/license-route-coverage.test.mjs checks each helper's source really does).
export const GATED_HELPERS = {
  requireApiKey: "src/lib/api-keys.js", requireSupportApiKey: "src/lib/support/apiKeys.js", authenticateS3Request: "src/lib/s3-compat/auth.js",
  authenticateAzureRequest: "src/lib/s3-compat/azureAuthMiddleware.js", resolveAccessKey: "src/lib/infrastructure/awsCredentials.js",
  getRoomSession: "src/lib/external-data-room.js", getRoomByToken: "src/lib/meet/rooms.js", verifyWebhook: "src/lib/workflows/service.js",
  enrollNode: "src/lib/infrastructure/nodes.js", resolveShareAccess: "src/lib/document-permissions.js", consumeDocumentShare: "src/lib/document-permissions.js",
  shareByToken: "src/lib/sharing/shares.js", handlePublic: "src/lib/support/publicApi.js (calls requireSupportApiKey)", orgBySlug: "src/lib/support/settings.js", byToken: "src/lib/filerequests/requests.js", activePage: "src/lib/engagement/booking.js",
};
// Functions whose callers reach company data only through one of the helpers above.
const VIA_GATED = /\b(requireApiKey|requireSupportApiKey|authenticateS3Request|authenticateAzureRequest|resolveAccessKey|getRoomSession|listRoomDocuments|acceptRoomNda|getRoomByToken|verifyWebhook|enrollNode|resolveShareAccess|peekShare|openShare|shareContent|orgBySlug|beginUpload|uploadPart|completeUpload|publicInfo|publicPage|publicSlots|publicStart|publicBook|publicEnquiry|publicRoute|identityRoute|authenticateGateway|handlePublic)\s*\(/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out); else if (name === "route.js") out.push(p);
  }
  return out;
}

export function classify(src, rel) {
  if (JUSTIFIED[rel]) return "exempt";
  if (NOT_COMPANY_PREFIXES.some((p) => rel.startsWith(p))) return "not_company";
  if (/(?<!function\s)requireMembership\s*\(/.test(src)) return "member";
  if (/(?<!function\s)(companyMayOperate|licenseGate)\s*\(/.test(src) || VIA_GATED.test(src)) return "license_gated";
  if (/isAdminAuthenticated\s*\(/.test(src)) return "platform_admin";
  if (/isAuthorizedCron\s*\(|CRON_SECRET/.test(src)) return "cron";
  const company = /\borgId\b|orgDocuments|getOrgCollections|\bshareToken\b|requireApiKey|requireSupportApiKey|s3-compat|azure|portal|fileRequest|dataroom|vdr/i.test(src);
  return company ? "REVIEW" : "not_company";
}

// A route's own source plus the local helper files it imports (e.g. chat/_lib.js, documents-automation/_lib.js), followed
// two levels deep, so a route whose helper calls requireMembership counts as gated.
function sourceWithHelpers(file, depth = 2, seen = new Set()) {
  if (seen.has(file)) return ""; seen.add(file);
  let src = ""; try { src = readFileSync(file, "utf8"); } catch { return ""; }
  if (depth <= 0) return src;
  const helpers = [...src.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)].map((m) => path.resolve(path.dirname(file), m[1]))
    .filter((p) => p.startsWith(API) || /[\\/]_[^\\/]*\.js$/.test(p));
  return src + "\n" + helpers.map((h) => sourceWithHelpers(h.endsWith(".js") ? h : `${h}.js`, depth - 1, seen)).join("\n");
}

export function coverage() {
  return walk(API).sort().map((file) => {
    const rel = path.relative(API, path.dirname(file)).split(path.sep).join("/");
    return { route: rel, kind: classify(sourceWithHelpers(file), rel) };
  });
}

if (process.argv[1] && process.argv[1].endsWith("license-route-coverage.mjs")) {
  const rows = coverage();
  if (process.argv.includes("--json")) { console.log(JSON.stringify(rows, null, 1)); process.exit(0); }
  const counts = rows.reduce((m, r) => ((m[r.kind] = (m[r.kind] || 0) + 1), m), {});
  console.log(`${rows.length} API routes:`, counts);
  const review = rows.filter((r) => r.kind === "REVIEW");
  if (review.length) { console.log(`\n${review.length} routes need review:`); for (const r of review) console.log("  ", r.route); }
}
