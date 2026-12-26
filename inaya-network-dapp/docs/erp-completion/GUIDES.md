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

## Built on 27 December, second part (not released with the first part)
| Feature | Where | What it does not do | Test |
|---|---|---|---|
| QR code on printed documents; scan it to open the document | Document Automation, "Scan a paper"; public check page | The code holds only the check address, no company data | `document-automation-unit` |
| Sales forecast by month, person, area and campaign; targets; sales areas | CRM, Forecast; new fields on the deal | Late or undated deals are listed, never guessed into a month. US dollars only | `crm-forecast` |
| Sales that came from a campaign, cost and what came back | CRM, Campaign results | Orders count only after a click on a campaign email in the 30 days before; other campaigns count through deals | `crm-forecast` |
| "Explain this report" | Reports | The code works out the facts, the AI only words them. An answer with a number that isn't in the facts is thrown away. Customer and product names may be sent (owner's decision, 27 December); reports about staff never | `erp-report-explain` |
| Attendance machine import (beta) | Time & Rota, Attendance machine | Files only, no direct connection to a machine. Tested with sample files, not yet with a file from a real machine | `attendance-machine` |

## Not built yet
| Feature | Why it waits |
|---|---|
| SMS | Needs a paid provider; decision on 11 January 2027 |
