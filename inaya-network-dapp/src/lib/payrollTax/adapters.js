// src/lib/payrollTax/adapters.js -- provider adapters for the Payroll & Tax Integration Gateway (SOW "Third-Party Payroll & Tax
// Integrations with AI/MCP Access"). Provider-specific HTTP lives ONLY here; everything returns normalised objects and
// structured errors ({ code, message, retryable }). Endpoints verified from official sources on 28 Nov 2026:
//   Employment Hero Payroll: swagger-{uk,au,nz,sg,my}.json at api.keypay.com.au (Basic auth: API key as username).
//   Deel: https://api.letsdeel.com/openapi/rest/definitions (OAuth at auth.deel.com, scope global-payroll:read).
//   HMRC VAT (MTD) v1.0: application.yaml from the HMRC Developer Hub (+ OAuth user-restricted endpoints, fraud headers).
//   Avalara AvaTax REST v2: developer.avalara.com (Ping, Basic auth; sandbox-rest / rest.avatax.com).
// Every request goes through the SSRF-safe fetcher with the provider's own hosts allow-listed, a timeout and a size cap.
import { ssrfSafeFetch } from "../ssrfSafeFetch.js";

let transport = null; export function __setTransport(fn) { transport = fn; }
export class ProviderError extends Error { constructor(code, message, { status = null, retryable = false } = {}) { super(message); this.code = code; this.status = status; this.retryable = retryable; } }
async function http(url, { method = "GET", headers = {}, body = null, allowedHosts }) {
  let r;
  try {
    r = transport ? await transport({ url, method, headers, body }) : await ssrfSafeFetch(url, { method, headers, body, allowedHosts, timeoutMs: 20000, maxBytes: 5 * 1024 * 1024 });
  } catch (e) { throw new ProviderError("NETWORK", "The provider could not be reached.", { retryable: true }); }
  const text = typeof r.text === "function" ? await r.text() : JSON.stringify(r.body ?? {});
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (r.status === 401) throw new ProviderError("AUTH", "The provider refused the credentials (expired or revoked). Reconnect it.", { status: 401 });
  if (r.status === 403) throw new ProviderError(data?.code || "FORBIDDEN", data?.message || "The provider refused this request.", { status: 403 });
  if (r.status === 404) throw new ProviderError("NOT_FOUND", data?.message || "Not found at the provider.", { status: 404 });
  if (r.status === 429) throw new ProviderError("RATE_LIMITED", "The provider's rate limit was reached; try again shortly.", { status: 429, retryable: true });
  if (r.status >= 500) throw new ProviderError("PROVIDER_DOWN", "The provider had a temporary problem.", { status: r.status, retryable: true });
  if (r.status >= 400) throw new ProviderError(data?.code || "INVALID", data?.message || `The provider rejected the request (${r.status}).`, { status: r.status });
  return { status: r.status, data, headers: r.headers };
}
const b64 = (s) => Buffer.from(s).toString("base64");
const num = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : 0);

// ---------------------------------------------------------------- Employment Hero Payroll (UK, AU, NZ, SG, MY)
// The swagger files carry no host; customers use their region's Employment Hero API address. Only Employment Hero / KeyPay
// domains are accepted (see isEhHost), and the default is the Australian host shown in the official Basic-auth guide.
export const EH_DEFAULT_HOST = "api.yourpayroll.com.au";
export const isEhHost = (h) => /^api\.(yourpayroll|keypay|employmenthero)\.[a-z.]{2,12}$/i.test(String(h || "")) || /^[a-z0-9-]+\.yourpayroll\.[a-z.]{2,12}$/i.test(String(h || ""));
const TAX_FIELDS = ["payeWithheld", "paygWithheld"]; // UK/NZ PAYE, AU PAYG. The SG and MY totals models have no income-tax withheld field, so tax shows 0 there (stated in the UI).
export function employmentHero({ host = EH_DEFAULT_HOST, apiKey }) {
  if (!isEhHost(host)) throw new ProviderError("CONFIG", "That isn't an Employment Hero Payroll API address.");
  const base = `https://${host}/api/v2`; const h = { Authorization: `Basic ${b64(`${apiKey}:`)}`, Accept: "application/json" };
  const get = (p) => http(`${base}${p}`, { headers: h, allowedHosts: [host] }).then((r) => r.data);
  return {
    capabilities: { employeeSync: true, payrollRunRead: true, payrollTotals: true, journalRead: true, payrollDraft: false, payrollSubmit: false, webhooks: false },
    async healthCheck() { const b = await get("/business"); return { ok: true, organizations: (b || []).length }; },
    async listBusinesses() { return (await get("/business") || []).map((b) => ({ externalId: String(b.id), name: b.name || b.legalName || `Business ${b.id}` })); },
    async listEmployees(businessId) {
      return (await get(`/business/${encodeURIComponent(businessId)}/employee/details`) || []).map((e) => ({ externalId: String(e.id), name: [e.firstName, e.surname].filter(Boolean).join(" ") || e.preferredName || null, email: (e.emailAddress || "").toLowerCase() || null, startDate: e.startDate || null, endDate: e.endDate || null, externalRef: e.externalId || null }));
    },
    async listPayRuns(businessId) {
      return (await get(`/business/${encodeURIComponent(businessId)}/payrun`) || []).map((p) => ({ externalId: String(p.id), periodStart: p.payPeriodStarting || null, periodEnd: p.payPeriodEnding || null, datePaid: p.datePaid || null, finalised: !!p.isFinalised, finalisedAt: p.dateFinalised || null, payslipsPublished: !!p.paySlipsPublished }));
    },
    async payRunTotals(businessId, payRunId) {
      const r = await get(`/business/${encodeURIComponent(businessId)}/payrun/${encodeURIComponent(payRunId)}/totals`); const rows = Object.entries(r?.payRunTotals || {});
      const t = { gross: 0, net: 0, tax: 0, preTaxDeductions: 0, postTaxDeductions: 0, employerLiabilities: 0, employees: rows.length }; const perEmployee = [];
      for (const [empId, x] of rows) { const tax = TAX_FIELDS.reduce((n, f) => n + num(x[f]), 0); t.gross += num(x.grossEarnings); t.net += num(x.netEarnings); t.tax += tax; t.preTaxDeductions += num(x.preTaxDeductions); t.postTaxDeductions += num(x.postTaxDeductions); t.employerLiabilities += num(x.totalEmployerLiabilities); perEmployee.push({ employeeExternalId: String(empId), gross: num(x.grossEarnings), net: num(x.netEarnings), tax: num(tax), employerLiabilities: num(x.totalEmployerLiabilities) }); }
      for (const k of Object.keys(t)) if (k !== "employees") t[k] = num(t[k]);
      return { payRunExternalId: String(payRunId), totals: t, perEmployee };
    },
  };
}

// ---------------------------------------------------------------- Deel (Global Payroll) -- enabled after March 2027
export const DEEL = { prod: "https://api.letsdeel.com/rest/v2", sandbox: "https://api-sandbox.demo.deel.com/rest/v2", authorize: "https://auth.deel.com/authorize", token: "https://auth.deel.com/tokens", scopes: ["global-payroll:read", "people:read"] };
export function deel({ accessToken, environment = "sandbox" }) {
  const base = environment === "production" ? DEEL.prod : DEEL.sandbox; const host = new URL(base).host;
  const h = { Authorization: `Bearer ${accessToken}`, Accept: "application/json", ...(process.env.DEEL_CLIENT_ID ? { "x-client-id": process.env.DEEL_CLIENT_ID } : {}) };
  const get = (p) => http(`${base}${p}`, { headers: h, allowedHosts: [host] }).then((r) => r.data);
  return {
    capabilities: { employeeSync: false, payrollRunRead: true, payrollTotals: true, journalRead: false, payrollDraft: false, payrollSubmit: false, webhooks: true },
    async healthCheck() { const r = await get("/legal-entities"); return { ok: true, organizations: (r?.data || []).length }; },
    async listBusinesses() { return ((await get("/legal-entities"))?.data || []).map((e) => ({ externalId: String(e.id), name: e.name || e.legal_name || e.id })); },
    async listPayRuns(legalEntityId) { return ((await get(`/gp/legal-entities/${encodeURIComponent(legalEntityId)}/reports`))?.data || []).map((p) => ({ externalId: String(p.id), periodStart: p.start_date || p.period_start || null, periodEnd: p.end_date || p.period_end || null, datePaid: p.pay_date || null, finalised: /closed|completed|locked/i.test(String(p.status || "")), finalisedAt: null })); },
    async payRunTotals(_le, reportId) {
      const r = await get(`/gp/reports/${encodeURIComponent(reportId)}/gross_to_net?limit=500`); const rows = r?.data || []; const v = (row, k) => num(row?.[k]?.currentValue);
      const t = { gross: 0, net: 0, tax: 0, preTaxDeductions: 0, postTaxDeductions: 0, employerLiabilities: 0, employees: rows.length };
      for (const row of rows) { t.gross += v(row, "grossPay"); t.net += v(row, "netPay"); t.tax += v(row, "incomeTax") + v(row, "employeeTaxes"); t.employerLiabilities += v(row, "employerCost") + v(row, "employerContributions"); }
      for (const k of Object.keys(t)) if (k !== "employees") t[k] = num(t[k]);
      return { payRunExternalId: String(reportId), totals: t, perEmployee: [], note: "Deel gross-to-net columns are dynamic; unrecognised columns are not totalled." };
    },
  };
}

// ---------------------------------------------------------------- HMRC VAT (Making Tax Digital) -- sandbox now, production after March 2027
export const HMRC = {
  sandbox: { api: "https://test-api.service.hmrc.gov.uk", auth: "https://test-www.tax.service.gov.uk" },
  production: { api: "https://api.service.hmrc.gov.uk", auth: "https://www.tax.service.gov.uk" },
  scopes: ["read:vat", "write:vat"],
};
export const VAT_BOXES = ["vatDueSales", "vatDueAcquisitions", "totalVatDue", "vatReclaimedCurrPeriod", "netVatDue", "totalValueSalesExVAT", "totalValuePurchasesExVAT", "totalValueGoodsSuppliedExVAT", "totalAcquisitionsExVAT"];
export function hmrcVat({ accessToken, environment = "sandbox", vrn, fraudHeaders = {} }) {
  const env = HMRC[environment] || HMRC.sandbox; const host = new URL(env.api).host;
  if (!/^\d{9}$/.test(String(vrn || ""))) throw new ProviderError("CONFIG", "The VAT registration number must be 9 digits.");
  const h = { Authorization: `Bearer ${accessToken}`, Accept: "application/vnd.hmrc.1.0+json", ...fraudHeaders };
  const req = (p, opt = {}) => http(`${env.api}/organisations/vat/${vrn}${p}`, { headers: { ...h, ...(opt.body ? { "Content-Type": "application/json" } : {}) }, allowedHosts: [host], ...opt });
  return {
    capabilities: { taxObligations: true, taxLiabilities: true, taxPayments: true, returnView: true, returnSubmit: true, taxCalculation: false, paymentInitiation: false },
    async healthCheck() { const to = new Date(); const from = new Date(to.getTime() - 300 * 86400000); await req(`/obligations?from=${from.toISOString().slice(0, 10)}&to=${to.toISOString().slice(0, 10)}`); return { ok: true }; },
    async obligations({ from, to, status } = {}) { const q = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}), ...(status ? { status } : {}) }); return ((await req(`/obligations?${q}`)).data?.obligations || []).map((o) => ({ periodKey: o.periodKey, start: o.start, end: o.end, due: o.due, status: o.status === "F" ? "fulfilled" : "open", received: o.received || null })); },
    async liabilities({ from, to }) { return ((await req(`/liabilities?from=${from}&to=${to}`)).data?.liabilities || []).map((l) => ({ from: l.taxPeriod?.from || null, to: l.taxPeriod?.to || null, type: l.type, original: num(l.originalAmount), outstanding: num(l.outstandingAmount), due: l.due || null })); },
    async payments({ from, to }) { return ((await req(`/payments?from=${from}&to=${to}`)).data?.payments || []).map((p) => ({ amount: num(p.amount), received: p.received || null })); },
    async viewReturn(periodKey) { return (await req(`/returns/${encodeURIComponent(periodKey)}`)).data; },
    async submitReturn(body) { const r = await req("/returns", { method: "POST", body: JSON.stringify(body) }); return { processingDate: r.data?.processingDate || null, formBundleNumber: r.data?.formBundleNumber || null, chargeRefNumber: r.data?.chargeRefNumber || null, paymentIndicator: r.data?.paymentIndicator || null, receiptId: (typeof r.headers?.get === "function" ? r.headers.get("Receipt-ID") : r.headers?.["receipt-id"]) || null }; },
  };
}

// ---------------------------------------------------------------- Avalara AvaTax (US sales tax) -- built, enabled after March 2027
export const AVALARA = { sandbox: "https://sandbox-rest.avatax.com", production: "https://rest.avatax.com" };
export function avalara({ accountId, licenseKey, environment = "sandbox" }) {
  const base = AVALARA[environment] || AVALARA.sandbox; const host = new URL(base).host; const h = { Authorization: `Basic ${b64(`${accountId}:${licenseKey}`)}`, Accept: "application/json" };
  const get = (p) => http(`${base}${p}`, { headers: h, allowedHosts: [host] }).then((r) => r.data);
  return {
    capabilities: { taxCalculation: true, taxObligations: false, returnSubmit: false, returnView: false, paymentInitiation: false },
    async healthCheck() { const p = await get("/api/v2/utilities/ping"); if (!p?.authenticated) throw new ProviderError("AUTH", "Avalara didn't accept these credentials."); return { ok: true, version: p.version || null }; },
    async listCompanies() { return ((await get("/api/v2/companies"))?.value || []).map((c) => ({ externalId: String(c.id), code: c.companyCode, name: c.name })); },
  };
}
