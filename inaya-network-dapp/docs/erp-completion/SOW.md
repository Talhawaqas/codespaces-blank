# ERP completion SOW: 70 features

Goal: close every "Partly" (39) and "No" (31) from the comparison with a public list of 137 ERP features.

## Rules
1. Reuse first. New records live in the existing `calendar_records` collection (kinds `x_*`); no new collections, no new paid service.
2. Work goes through the functions the product already has: `ledger.postEntry`, `createPurchaseOrder`, `createSalesOrder`, `recordStockMovement`, `createTransfer`, `saveBom`, `createProductionOrder`, `assignTraining`, Work Orders, notifications, the audit log.
3. Session, membership, company, department and role are checked on the server for every call. Every query carries `orgId`.
4. Anything that moves money, stock or access is started by a person. Posting twice never counts twice.
5. No screen claims more than the code does. What needs an outside account is marked "needs" below.
6. Package (founder decision, 25 Dec 2026): Manufacturing, Quality & Safety, Project Control, Shipping & Stock Planning and Maintenance, Fleet & Map need Business or Enterprise. The others start at Professional; Privacy & Screening is in every package. No price change.
7. One release at the end, together with the held storage fix.

## Phase 0: shared engine
`src/lib/erp/defs.js` (what each record looks like, read by server and screen), `kit.js` (checks, states, numbers, audit), one API `/api/orgs/erp/<area>/...`, one screen component.

## Phase 1: finance
| # | Feature | Reuses | Built |
|---|---|---|---|
| 1 | Budgets, forecasts, cash flow | ledger | Budgets per account and month, budget against actual, forecast to year end, cash flow report |
| 2 | Several companies and currencies | ledger, departments, currencies | Companies inside one workspace, entries per company, reports per company, entries between companies |
| 3 | Revenue recognition | ledger, invoices | Income spread over months or milestones, posted monthly |
| 4 | Tax | ledger, invoices, VAT drafts | Tax return worksheet for any country, tax calendar, payment entry. Needs: an official connection to file by itself |
| 5 | Combined accounts of a group | 2 | Combined reports with entries between companies removed, minority share |
| 6 | Month-end close | close checklist, ledger | Closed months are locked; reopening needs the owner and a reason |
| 12 | Customer credit | credit limit, sales orders | Orders above the limit stop; a finance manager can release with a reason |
| 39 | Asset list | ledger | Fixed assets with cost, place, owner and value |
| 40 | Depreciation | ledger | Straight line, reducing balance, by use; monthly posting; sale and write-off |
| 63 | Demand and cash forecast | replenishment, invoices, orders | 13-week cash forecast |

## Phase 2: buying, stock and supply chain
| # | Feature | Reuses | Built |
|---|---|---|---|
| 7 | Asking suppliers for quotes | suppliers, purchase orders | Request, quotes, comparison, award makes the purchase order |
| 8 | Contracts from start to end | Inaya Sign, documents | Contract states, value, renewal and notice reminders |
| 9 | Spending analysis | purchase orders, expenses | By supplier, department, category, month; spend without an order |
| 10, 45 | Supplier portal, working online | supplier, orders | Private link: quote, confirm dates, ship notice, invoice, messages |
| 11 | Punch-out | purchase requests | OCI and cXML shopping in the supplier's own catalogue. Needs: the supplier's login |
| 13 | Barcode and RFID | barcodes, counts | Tag register, bulk scan, count comparison, reader API |
| 14 | Consignment | warehouses, stock movements | Goods owned by others, and ours at customers; use makes the bill or invoice |
| 15 | ABC groups, dead stock | stock movements | ABC and XYZ groups, dead stock |
| 46 | Transport planning | orders, vehicles | Trips, stops in a short order, weight limit |
| 47 | Delivery companies | shipments | Rates, labels, tracking links; live prices through the customer's own EasyPost account (needs that account) |
| 48 | Seeing where goods are | orders, transfers | One list of everything on the way, events, public tracking page |
| 49 | Planning stock between branches | transfers, demand | Plan per branch, one press makes the transfers |
| 50 | Direct shipment from supplier | sales and purchase orders | Order line goes to the supplier with the customer's address |
| 51 | Customs and foreign trade | products, invoices | HS codes, origin, duty estimate, commercial invoice, packing list |

## Phase 3: manufacturing and quality
| # | Feature | Reuses | Built |
|---|---|---|---|
| 16 | Parts lists with versions | parts lists | Every change keeps the old version; compare and restore |
| 17 | Material planning | parts lists, orders, stock | All levels, with lead times; make and buy suggestions |
| 18 | Schedule by machine and time | production orders | Work centres, steps, finite schedule |
| 19 | Shop floor data | schedule | Start, stop, good, scrap, downtime, OEE |
| 20 | Work done by outside firms | purchase orders, stock | Parts sent out, finished goods back, cost |
| 21 | Design change control | versions | Change request, approval, new version on a date |
| 22 | Product configurator | products, quotes | Options, rules, price; makes a quote |
| 52 | Problems and deviations | quality holds | Cases with cost and decision |
| 53 | CAPA | cases | Cause, actions, proof that it worked |
| 54 | Statistical process control | none | Control charts, rules, Cp and Cpk |
| 55 | Calibration | none | Tools, due dates, results; a failed tool opens a case |
| 56 | HACCP and ISO packs | documents | Starter plans with control points and logs |

## Phase 4: projects, people, service, assets
| # | Feature | Reuses | Built |
|---|---|---|---|
| 23 | Gantt chart | tasks and their dependencies | Chart and critical path |
| 24 | Time and expenses | projects, expenses | Time sheets and approval, expenses linked to a project |
| 25 | Project invoices | invoices | From time, expenses and milestones |
| 26 | Who works on what | members, tasks | Plan per week and how full people are |
| 27, 28, 29 | Budget, long project income, profit | 24, ledger | Budget, share completed, income to date, profit |
| 30 | Subcontractors | suppliers, purchase orders | Linked to projects with agreed and spent amounts |
| 31 | Overview of many projects | all above | Health per project |
| 32 | Benefits | employees, payroll | Plans, enrolment, monthly cost |
| 33 | Hiring | onboarding, employees | Jobs, public form, candidates, offer makes the employee |
| 34 | Performance reviews | employees, managers | Cycles, goals, own and manager review |
| 35 | Training | training records | Course builder with lessons and quiz |
| 36 | Staff planning | employees | Planned and real headcount and cost |
| 37 | Social media in one place | support tickets | Facebook and Instagram messages become tickets. Needs: the customer's own Meta app |
| 38 | Service contracts | assets, Work Orders | Cover, visits left, response time, renewal |
| 41 | Lifetime cost | jobs, fuel | Purchase, repairs, fuel, value |
| 42, 64 | Condition and predicted maintenance | Work Orders | Readings by hand or API, limits, predicted date, Work Order |
| 43 | Vehicle fleet | none | Vehicles, drivers, fuel, papers, service |
| 44 | Maps | assets | Points, lines and areas on a map, GeoJSON |

## Phase 5: reports, privacy, platform
| # | Feature | Reuses | Built |
|---|---|---|---|
| 57 | Privacy | contacts, employees, tickets | Requests, find a person everywhere, export, erase, consent, breach clock |
| 58 | Sanctions and export checks | customers, suppliers | Names checked against the US and UN public lists; blocked countries |
| 59, 60 | Report builder, self-service | all modules | Choose data, filter, group, chart, save, share |
| 61 | Data warehouse | report data | Daily history and clean tables through the API |
| 62 | Predictions | invoices, deals, sales | Late payment risk, sales forecast, customers slipping away |
| 65 | Open API | API keys | Products, stock, customers, orders, invoices |
| 66 | Ready connections | bank matching | Live bank feed adapter (needs the customer's own Plaid account); CAMT.053 and MT940 files |
| 67 | Forms without code | workflows | Form builder with a public link; answers make a lead, task or candidate |
| 68 | iPhone and Android | mobile app | New screens fit phones and the installed web app. Needs: the Apple account in March |
| 69 | Works offline | offline store | Time, shop floor, readings and inspections wait on the device and send later |
| 70 | Online shop and B2B portal | customer portal, price lists | Business customers order with their own prices and credit |

## Acceptance
Every item has a row in `register.json` with its code and its test; `test/erp-register.test.mjs` fails if one is missing. Then: role and company isolation tests, race tests, bad input, full suite, browser run on desktop and phone, one release, live check.
