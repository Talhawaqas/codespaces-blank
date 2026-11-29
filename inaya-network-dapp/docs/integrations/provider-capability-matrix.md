# Provider capability matrix (official sources, checked 28 Nov 2026)

| Capability | Employment Hero Payroll | Deel Global Payroll | HMRC VAT (MTD) | Avalara AvaTax |
|---|---|---|---|---|
| Jurisdictions | UK, AU, NZ, SG, MY | Global (Deel payroll countries) | UK | US |
| Auth | API key (Basic, key as username); OAuth via support request | OAuth (auth.deel.com), API tokens | OAuth 2.0 + PKCE (user-restricted) | Basic (account id + licence key) |
| Sandbox | None public (trial/customer account) | Yes (demo server) | Yes (test-api.service.hmrc.gov.uk, test users) | Yes (sandbox-rest.avatax.com) |
| Employee sync | Yes (employee/details) | - | n/a | n/a |
| Payroll run read | Yes (payrun, totals map per employee) | Yes (payroll events, gross-to-net) | n/a | n/a |
| Payroll create/submit | Create/finalise exist; NOT enabled in Inaya | Inputs only | n/a | n/a |
| Journal / GL | Yes (journal per pay run) | - | n/a | n/a |
| Tax obligations / liabilities / payments | n/a | n/a | Yes | No |
| Return submit / view | n/a | n/a | Yes (DUPLICATE_SUBMISSION guard) | Via paid Returns product (not built) |
| Tax calculation | n/a | n/a | No | Yes |
| Webhooks | Exist; not used (polling) | Yes | No | - |
| Commercial gate | None for customer keys | Company due diligence (after March 2027) | Production needs registered org (after March 2027) | Account required (after March 2027) |
| Inaya status | Built, automated-tested; live needs a customer/trial key | Built, held until March 2027 | Built, automated-tested; sandbox test pending owner's Developer Hub account | Built, held until March 2027 |
Excluded after research: Gusto and Xero payroll APIs (partner approval required).
