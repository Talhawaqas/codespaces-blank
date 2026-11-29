# Deployment runbook

Status: implemented and automated-tested on the test database (test/sales-portal.test.mjs, 6 groups). Not yet live-tested or released; production release needs the live acceptance tests and the founder's explicit approval.

- Ships with the main Next.js app (Vercel project codespaces-blank). Routes: /sales, /partners, /api/sales/*, /api/partners/*.
- Optional env: `SALES_HOME_ORG_ID` (defaults to the Inaya Network company id). No new secrets.
- Database: no new collections; one partial unique index `sp_ledger_dedupe` on calendar_records, created on first commission sync.
- Later hostname: point sales.inayanetwork.com at the app and rewrite to /sales (DNS + Vercel domain), after founder approval.
- Monitoring: errors log as `sales api:` / `partners api:`; audit in org_activity (SALES_PORTAL).
- Rollback: revert the commit; data stays in calendar_records and is inert without the routes.
- Emergency: suspend a partner in the console (revokes sessions) or remove their sp_partner record.
