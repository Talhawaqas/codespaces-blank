// app/llms.txt/route.js -- a short plain-text guide to the site for AI assistants (https://llmstxt.org), 24 Dec 2026.
// Built from the country page list, so new countries appear here by themselves. No prices: the country pages carry them.
import { COUNTRY_PAGES, countryPath } from "../../lib/countryPages.js";

const B = "https://www.inayanetwork.com";
export const dynamic = "force-static";
export function GET() {
  const link = (name, path, note) => `- [${name}](${B}${path}): ${note}`;
  const body = [
    "# Inaya Network", "",
    "> Inaya Network makes Inaya Business OS, one system for running a company (sales, stock, accounts, HR, payroll, documents, point of sale and online selling), and a decentralized storage network that is on BNB Chain Testnet.", "",
    "Inaya Business OS needs no crypto wallet and is paid for in ordinary money. The storage network runs on a testnet, and $INAYA is a testnet token.", "",
    "## Inaya Business OS", "",
    link("Overview", "/business", "what it does"),
    link("Why Inaya", "/business/why-inaya", "what is live, what is in beta, and a comparison with sources"),
    link("Product guide", "/docs/products/business-workspace", "modules, packages and support"),
    link("Payroll", "/docs/products/payroll", "countries covered, and limits"),
    link("Inaya Code", "/docs/products/inaya-code", "private code storage with full history, encrypted on the customer's own device"),
    link("Demo videos", "/business/demo", "the product in use"), "",
    "## Packages and prices by country", "",
    ...COUNTRY_PAGES.map((c) => link(c.name, countryPath(c.slug), "every package in the local price list, payroll, tax and common questions")), "",
    "## Inaya Network", "",
    link("About", "/about", "mission and team"),
    link("Documentation", "/docs", "product guides, API, SDK and CLI"),
    link("Security", "/security", "how data is protected"),
    link("Status", "/status", "live service status"),
    link("Common questions", "/faq", "storage, wallets and the testnet"), "",
  ].join("\n");
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
