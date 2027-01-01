// scripts/fundraising-docs/generate-one.mjs
//
// Regenerates a single fundraising PDF by name -- for when the full
// 15-document batch in generate.mjs is impractical to re-run just to pick
// up one content edit (e.g. this machine's Chrome/puppeteer flaking on a
// long batch run). Usage:
//
//   node scripts/fundraising-docs/generate-one.mjs ecosystem-overview

import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { ecosystemOverview } from "./content/ecosystem-overview.js";
import { ecosystemArchitecture } from "./content/ecosystem-architecture.js";
import { ecosystemDevDeepdive } from "./content/ecosystem-dev-deepdive.js";
import { companyProfile } from "./content/company-profile.js";
import { saasBusinessModel } from "./content/saas-business-model.js";
import { communityFaqs } from "./content/community-faqs.js";
import { workspaceOnboardingGuide } from "./content/workspace-onboarding-guide.js";
import { executiveSummary } from "./content/executive-summary.js";
import { storageBusinessModel } from "./content/storage-business-model.js";
import { operatorManifesto } from "./content/operator-manifesto.js";
import { whitepaper } from "./content/whitepaper.js";
import { enterpriseRevenueArchitecture } from "./content/enterprise-revenue-architecture.js";
import { buildExecutiveSummaryHTML, buildOperatorManifestoHTML, buildInvestmentMemorandumHTML, buildCustomerGuideHTML, buildStrategyBookHTML } from "./template.js";
import { gtmStrategy } from "./content/gtm-strategy.js";

// Running line + "page X of Y" for flowing documents (drawn in the page margins, so not on the full-bleed cover).
const headerFooter = (docId) => ({
  displayHeaderFooter: true,
  headerTemplate: `<div style="width:100%;font-size:7.5px;letter-spacing:.08em;color:#5b6270;padding:0 18mm;display:flex;justify-content:space-between;font-family:Segoe UI,Arial,sans-serif"><b style="color:#1f2430">INAYA NETWORK</b><span>${docId}</span></div>`,
  footerTemplate: `<div style="width:100%;font-size:7.5px;color:#5b6270;padding:0 18mm;display:flex;justify-content:space-between;font-family:Segoe UI,Arial,sans-serif"><span>inayanetwork.com</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = path.resolve(__dirname, "../../public/documents");

const REGISTRY = {
  "executive-summary": { name: "inaya-executive-summary.pdf", html: buildExecutiveSummaryHTML(executiveSummary) },
  "storage-business-model": { name: "inaya-business-model.pdf", html: buildInvestmentMemorandumHTML(storageBusinessModel) },
  "operator-manifesto": { name: "inaya-operator-manifesto.pdf", html: buildOperatorManifestoHTML(operatorManifesto) },
  "whitepaper": { name: "inaya-whitepaper.pdf", html: buildInvestmentMemorandumHTML(whitepaper) },
  "enterprise-revenue-architecture": { name: "inaya-enterprise-revenue-node-reward-architecture.pdf", html: buildInvestmentMemorandumHTML(enterpriseRevenueArchitecture) },
  "gtm-strategy": { name: "inaya-gtm-strategy.pdf", html: buildStrategyBookHTML(gtmStrategy) },
  "ecosystem-overview": { name: "inaya-ecosystem-overview.pdf", html: buildInvestmentMemorandumHTML(ecosystemOverview) },
  "ecosystem-architecture": { name: "inaya-ecosystem-architecture.pdf", html: buildInvestmentMemorandumHTML(ecosystemArchitecture) },
  "ecosystem-dev-deepdive": { name: "inaya-ecosystem-dev-deepdive.pdf", html: buildInvestmentMemorandumHTML(ecosystemDevDeepdive) },
  // Customer guide: written to Downloads to share with customers; the site's copy is the Markdown version.
  "workspace-onboarding-guide": { name: "Inaya-Business-Workspace-Onboarding-Guide.pdf", dir: path.join(os.homedir(), "Downloads"), html: buildCustomerGuideHTML(workspaceOnboardingGuide) },
  "community-faqs": { name: "inaya-community-faqs.pdf", html: buildInvestmentMemorandumHTML(communityFaqs) },
  "company-profile": { name: "inaya-company-profile.pdf", html: buildInvestmentMemorandumHTML(companyProfile) },
  "saas-business-model": { name: "inaya-saas-business-model.pdf", html: buildInvestmentMemorandumHTML(saasBusinessModel) },
  // Confidential: written to the founder's Downloads folder, never to public/documents.
};

const CANDIDATE_CHROME_PATHS = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);

function findChrome() {
  for (const p of CANDIDATE_CHROME_PATHS) {
    if (existsSync(p)) return p;
  }
  throw new Error("Could not find a Chrome/Edge install.");
}

async function inlineBrandCss(html) {
  const css = await readFile(path.join(__dirname, "brand.css"), "utf8");
  return html.replace('<head><meta charset="utf-8"/></head>', `<head><meta charset="utf-8"/><style>${css}</style></head>`);
}

async function main() {
  const keys = process.argv.slice(2);
  if (keys.length === 0) {
    console.error(`Usage: node generate-one.mjs <key> [<key> ...]. Known: ${Object.keys(REGISTRY).join(", ")}`);
    process.exit(1);
  }
  for (const key of keys) {
    if (!REGISTRY[key]) {
      console.error(`Unknown target "${key}". Known: ${Object.keys(REGISTRY).join(", ")}`);
      process.exit(1);
    }
  }

  const executablePath = findChrome();
  const browser = await puppeteer.launch({ executablePath, headless: true, timeout: 30000 });
  try {
    for (const key of keys) {
      const target = REGISTRY[key];
      const page = await browser.newPage();
      const fullHtml = await inlineBrandCss(target.html);
      await page.setContent(fullHtml, { waitUntil: "domcontentloaded", timeout: 30000 });
      const outputPath = path.join(target.dir || OUTPUT_DIR, target.name);
      await page.pdf({ path: outputPath, format: "A4", printBackground: true, preferCSSPageSize: true, ...(target.pageNumbers ? headerFooter(target.pageNumbers) : {}) });
      await page.close();
      console.log(`Generated ${outputPath}`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("Single-doc generation failed:", err);
  process.exit(1);
});
