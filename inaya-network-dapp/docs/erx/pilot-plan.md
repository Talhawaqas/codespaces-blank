# Pilot plan

**Open beta since 23 December 2026.** A company can switch ERX on itself (Settings, Beta features). The steps below still describe how to go with one company closely: watch first, then approve.

One company, one workflow, two weeks. No other company is touched. The founder decides at each gate.

## Before it starts

- The code is on the live site, switched off (see [migration-and-rollback.md](migration-and-rollback.md)).
- The company agrees in writing. The name of the person who agreed goes into `/admin/actions`.
- Best fit for the first one: at least two branches, products with a supplier and a delivery time, sales recorded in Inaya for four weeks or more.
- The owner names who approves, and who covers for them.

## Week 1: observe only

1. Inaya: `/admin/actions`, **Start the pilot**.
2. Owner: ERX, Settings, "Stock shortage to branch transfer": days between branches, then **Observe only**.
3. Every day the manager compares the **Observed only** list with what they would have done, and notes: right, wrong quantity, not needed, missed.

**Gate 1, the founder looks at:** at least 10 observed cases or 7 days; wrong or not needed under 20%; every miss explained; no error in `/admin/actions`.

## Week 2: approve, then do it

1. Owner sets the same workflow to **Approve, then do it**.
2. The manager approves or dismisses with a reason.

**Gate 2, the founder looks at:** duplicate records 0; result unknown 0 at the end of each day; share accepted; the reasons for dismissals; asked for against received; cost and volume; what the manager says.

Only then: a second workflow, or a rule that lets small transfer requests go through by themselves for one product.

## Stop at once when

A record appears twice, someone sees or approves something they shouldn't, stock or money differs from the records, or the owner asks. Press **End pilot**, then follow the runbook.

## What is measured

| Measure | Where |
|---|---|
| Time from found to request | Measures, "Minutes to request" |
| Accepted, dismissed and why | Measures, and `/admin/actions` |
| Held back by a rule | Measures |
| Duplicate records | Measures; must be 0 |
| Asked for against received | Measures, "Asked / arrived" |
| Checks, records read, AI requests and tokens | Measures, last line |
| Stockouts and emergency purchases | Compared with the four weeks before, only if there are enough cases to compare |

Time savings are only quoted to anyone after a pilot has measured them.

## Cost per company

Measured on a local database, not on the hosting:

| Company | One check | Database calls | Stored |
|---|---|---|---|
| Demo company, 8 workflows on | 0.14 to 0.18 s | about 130 | |
| Demo company, all 109 on | about 1 s | about 560 | |
| Busy shop: 300 products, 3 branches, 60,000 stock movements, 4,000 orders, 3,000 invoices, all 109 on | 0.6 to 0.9 s | about 570 | 102 records, 65 KB |

There are 96 checks a day. AI is used only when someone presses **Explain it simply**; the checks never use it, so their AI cost is zero. Hosting cost per company is measured in the pilot.

## Prices, not public yet

Two levels were agreed: ERX (every step approved by a person) and ERX Plus (also by itself within limits, and all modules). They aren't on sale and aren't quoted until Gate 2 has passed.
