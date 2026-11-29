# MCP tool catalogue (payroll and tax, plus tiers)

Full catalogue (all modules): `mcp-module-coverage-register.md` (generated from code). Tiers: read, draft, approval (Enterprise, admin switch), change (Enterprise, admin switch, owners/admins/controllers/area managers, confirm code, 100/day, undo by managers/admins).

| Tool | Tier | Service | Notes |
|---|---|---|---|
| pt_connections | read | gateway.overview | provider status, last sync, errors, open exceptions |
| pt_provider_payroll_runs | read | gateway.providerPayRuns | payroll staff only; totals only, no bank data |
| pt_payroll_reconciliation | read | gateway.reconcileRun | provider totals vs posted ledger entry |
| pt_integration_exceptions | read | gateway.exceptions | unmapped employees, double payroll, failed totals |
| pt_tax_periods / pt_tax_liabilities | read | synced HMRC records | finance access; "as of last sync" |
| pt_vat_return_status | read | vat.listDrafts | never reports filed without an HMRC receipt |
| pt_draft_vat_return | draft | vat.prepareVatDraft | saves a DRAFT, files nothing |
| pt_propose_vat_filing | approval | vat.requestFilingApproval | a different authorised person approves and files in Inaya |
| ops_payroll_summary | read | payroll store | Inaya-native payroll |

Deliberately absent: submit payroll, initiate payment, file a return from the assistant, any generic provider proxy, SQL, URL fetch or code execution.
