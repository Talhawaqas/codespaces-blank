# Payroll integration guide

- Connect: Admin > Integrations > Payroll & Tax Providers > Employment Hero: API address (default api.yourpayroll.com.au; only Employment Hero domains accepted) + API key (My Account > Generate API Key). Encrypted; never shown again.
- Sync: on connect, daily (cron 02:40 UTC) and on demand. Employees matched to Inaya by email only; others become "map this employee" exceptions (manual mapping by owner/admin/HR manager). Finalised pay runs' totals are synced.
- Coexistence: a month paid both by Inaya Payroll and the provider raises a DOUBLE_PAYROLL exception.
- Books: "Check vs books" compares provider totals with the posted entry; "Post to books" posts once (stable source key provider_payrun:<provider>:<run>), by owner/admin/Finance Controller/Finance manager.
- Not done by Inaya: running, finalising or paying a provider payroll.
