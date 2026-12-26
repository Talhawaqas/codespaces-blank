# Three ERP guides compared with Inaya (27 December 2026)

Guides: Oracle "19 key features of ERP systems", Binary Stream "ERP requirements checklist", Brainsphere "Top 10 advanced features".
Every line below was checked against the code, not against older notes.

## Built after the comparison (`src/lib/erp/more.js`, test `test/erp-more.test.mjs`)
| Feature | Where | What it does not do |
|---|---|---|
| Subscriptions: billing every month, 3 months or year, pause, new price, stop; income per month, customers lost and why | Finance planning | Makes DRAFT invoices only. A person checks and sends them. No automatic card charge |
| Leases: payments left, value today, last day to decide, renew, end | Finance planning | Nothing is posted to the books; IFRS 16 / ASC 842 entries are the accountant's work |
| Supplier checks: papers with end dates, scores, approval until a date | Sourcing | Informs; it does not block an order |
| Project risks: chance x impact, plan, owner, date to look again | Project control | No simulation |

## Not built yet
| Feature | Why it waits |
|---|---|
| Sales forecast, targets and sales areas | Belongs on the CRM deal (expected close date, chance); changes a screen in daily use |
| Attendance machine import | Touches attendance and pay |
| QR code on printed documents, matched when scanned | Touches every printed document |
| Campaign to sale numbers | Needs a link between campaign and order |
| SMS | Needs a paid provider |
| AI explanation of the figures in a report | After the reports have been used by customers |
