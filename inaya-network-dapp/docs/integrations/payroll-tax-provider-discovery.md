# Payroll & tax provider discovery (SOW 1 section 4)

Repository audit: native payroll (src/lib/payroll), ledger (src/lib/ledger.js), integrations framework (src/lib/integrations.js, integrationOauth.js), encrypted credentials (integrationCrypto.js), approvals (ai-action-requests.js, payroll four-eyes), audit (org_activity chain), cron (vercel.json), native AI (ai-os-router.js). Reused; nothing rebuilt.

Market: owner decisions 28 Nov 2026 - payroll: Employment Hero now (UK/AU/NZ/SG/MY customers connect their own key), Deel after March; tax: prepare-and-export for every country + HMRC VAT (sandbox now, live after March) + Avalara (after March). Gusto and Xero require partner approval and were excluded. Pakistan (FBR IRIS) and UAE (FTA EmaraTax) offer no public filing APIs: Inaya prepares and exports.

Sources: Employment Hero swagger-{uk,au,nz,sg,my}.json (api.keypay.com.au); Deel OpenAPI (api.letsdeel.com/openapi/rest/definitions); HMRC VAT API v1.0 application.yaml, user-restricted endpoints and fraud-prevention pages; Avalara AvaTax REST v2 reference. See provider-capability-matrix.md.
