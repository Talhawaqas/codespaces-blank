# Acceptance evidence

What was tested, how to run it again, what came out and what failed. All data is made up: demo companies and test fixtures. No real customer's records were used.

## Environment

| | |
|---|---|
| Code | Branch `main-8783hm`. The build number is the commit: see "Final build" below |
| Program | Node 22.23.5, Next.js 15.5, production build (`next build`, `next start`) |
| Database | MongoDB 8.0.4 as a replica set (transactions work as on the live site), separate from the live database |
| Browser | Chromium through Playwright, 1280 px wide, phone width, and all looks (light, dark, neon, ERP mode) |
| Date | 22 December 2026 |

### Final build

`de446a8ea4393a3bbbde7aff439dd466fc81df11-sdk1.0.13-beta`

### Released version

The release is these commits on top of the version that was live, without the parts that aren't released yet (Inaya Code and two internal tools). It was put together in a separate copy first, and every `erx-*` suite, the interface tests and a production build ran on exactly that copy. The rehearsal found one gap: the inbox expected the Inaya Code module to exist. A module that isn't in a version now takes its rules, switches and register lines with it, and a test covers both cases. The released version therefore counts 93 of 93 modules and 108 rules; the development version 93 of 94 and 109.

## Run it again

From `inaya-network-dapp`, with `TEST_MONGODB_URI` and `MONGODB_URI` pointing to an empty test replica set and `INAYA_USE_TEST_DB=1`:

```
node --import ./test/_delete-guard.mjs --import ./test/_next-loader.mjs --experimental-test-module-mocks --test-force-exit --test test/erx-engine.test.mjs
npx jest --maxWorkers=2
node --import ./test/_next-loader.mjs scripts/erx-register.mjs --check
node --import ./test/_next-loader.mjs scripts/erx-rollback-rehearsal.mjs <folder with the live version>
npx next build
```

Run `erx-demo` on a database of its own: it removes every demo company it finds.

## Results

| Suite | Passed | Failed |
|---|---|---|
| `erx-engine` | 18 | 0 |
| `erx-finance` | 7 | 0 |
| `erx-pilot` | 2 | 0 |
| `erx-levels` | 5 | 0 |
| `erx-links` | 2 | 0 |
| `erx-register` | 9 | 0 |
| `erx-demo` | 12 | 0 |
| `erx-modules-*` (six files, every rule in every module) | 119 | 0 |
| `calendar-day` | 2 | 0 |
| Interface tests (jest, 25 files) | 218 | 0 |
| Rollback rehearsal | 13 steps | 0 |
| Browser walkthroughs | all | 0 |

The engine, finance and module suites also passed for a company in New York and one in Auckland. Every date a person reads is checked to be the day it was where the company is.

## The ten acceptance tests

| Test | How it was tested | Observed | Result |
|---|---|---|---|
| Legacy and manual paths | `erx-engine` "off", "existing services"; the rest of the test suite; rollback rehearsal with the live version's own code | With the switch off nothing is read, proposed or written. Transfers, purchase requests, payments, imports and tasks work as before. Old records without the new fields load | Pass |
| Tenant and branch isolation | `erx-engine` "isolation"; `erx-demo` "one rep never reaches another rep's demo"; `erx-pilot` | Another company gets "not found", even with the right number. A manager of one branch sees the action but can't approve for the other branch | Pass |
| Stock arithmetic | `erx-engine` "arithmetic", "first release", "late deliveries, reserved stock, returns and other units" | 42 / 7 = 6 a day; 18 / 6 = 3 days; 4 × 6 + 6 = 30 needed; 12 proposed. 12 cartons arriving tomorrow: no proposal. Late, reserved, returned and other-unit quantities each show as their own line, or send it to a person | Pass |
| Stale state and revocation | `erx-engine` "stale stock, a changed rule, an edited quantity and a revoked approver" | Each one cancels the old approval. Nothing is written until someone decides again | Pass |
| Duplicate execution | `erx-engine` "double click and concurrent workers", "recovery"; `erx-finance` "exact match", "two people at once" | One record and one receipt every time | Pass |
| Delegated exception | `erx-engine` "delegated", "allowances", "hard limits bind people too"; browser walkthrough of the rule | The first request ran by the rule. The second waited: "The rule already used its 1 request for today." Nobody passes a hard limit unless the rule allows the owner to, with a reason | Pass |
| Partial failure and recovery | `erx-engine` "recovery", "a result that stays unknown", "pause and stop" | Interrupted before the command, after it, and with a lost answer: one record in all three. An unknown result stays visible, is looked up first, and a person can close it after 15 minutes. A pause stops new writes | Pass |
| AI and provider outage | `erx-engine` "candidates are checked strictly"; `erx-demo` "AI down or wrong" | An invented product, quantity, field or company number is refused. With AI off, the sum, the decision and the approval still work | Pass |
| End-to-end inventory and finance | Browser walkthroughs of the milk transfer and the bank line; `erx-finance` | Requested, approved, sent and received are separate. Stock goes up only on receipt: asked for 12, received 12. The bank line gives one recorded payment. The audit names who approved | Pass |
| Rollback and reset | Rollback rehearsal; `erx-demo` "restart and full reset" | Waiting actions stay readable while it is off, finished records stay usable, and a reset leaves the other demo company unchanged | Pass |

## Screenshots

| | |
|---|---|
| The approval screen, with sum, options and sources | ![Approval](img/approval.jpg) |
| After approval: the created request | ![Result](img/result.jpg) |
| The transfer request in Inventory | ![Transfer](img/transfer-record.jpg) |
| Received | ![Finished](img/finished.jpg) |
| Done by a rule | ![Rule](img/rule-done.jpg) |
| Over the rule's limit: a person decides | ![Held](img/rule-held.jpg) |
| The payment made from a bank line | ![Payment](img/bank-payment.jpg) |

## By hand and with the inbox, same example

The milk shortage, from opening the program to the transfer request. Counted in the browser.

| | Screens | Clicks | Fields filled in |
|---|---|---|---|
| By hand | 5 | 6 | 4 |
| ERX | 2 | 2 | 0 |

By hand, the person also has to notice the shortage, look up sales one by one and do the sum. **Don't turn this into a time or money claim.** That needs a real company's numbers (see the pilot plan).

## Load and cost

| | Milliseconds | Database calls |
|---|---|---|
| One check, demo company, the 8 rules of the demo | 140 to 175 | about 131 |
| One check, demo company, all 109 rules | 930 to 990 | 556 to 604 |
| One check, a busy shop, all rules | 610 to 930 | 563 to 578 |

- A company with a rule on is checked every 15 minutes: 96 checks a day. A company with nothing on costs one shared question to the database.
- Storage: 102 records, 65 KB for the demo company.
- **AI cost: none for finding, deciding or carrying out.** AI is called only when someone presses "Explain it simply" or asks the assistant. Calls are counted per company in `x_usage` and shown under Measures.

## Only tested with made-up data or a stand-in

| Part | What was used | Not tested |
|---|---|---|
| Bank lines | An uploaded statement file with fictional lines | A live bank connection |
| Web orders | An order made in Inaya's own shop module | A real shop platform sending an order |
| Suppliers | A supplier record with a lead time | A real supplier receiving or confirming anything |
| AI wording | A test provider: right, wrong and not answering | – |
| Outside services listed in the register | Their local records only | The services themselves |

## Rollback rehearsal

`scripts/erx-rollback-rehearsal.mjs`, on a separate database, with the code that is live today as the "old version". All 13 steps passed:

1. Two demo companies, one with an action waiting, one approved, and one interrupted halfway.
2. Switch off: the check does nothing and no record changes. All six actions stay readable.
3. The live version's code lists, approves, sends and receives the transfer that the inbox made, and creates one by hand.
4. Switch on again: the finished transfer closes its action as received. The interrupted action is finished once.
5. Resetting one demo company leaves the other one exactly as it was. Both are removed at the end.

## Changes outside the inbox

Small fixes found on the way. They are visible to everyone after a release, also with the inbox off:

- **Due dates count in the company's own time zone.** A task or invoice due today no longer shows as overdue because it is already tomorrow in London. Tasks, Home, Insights, Finance, HR, the customer portal and the assistant use the same rule.
- **Two people who confirm the same bank line at the same moment** record one payment, not two.
- **A selected filter is readable** in the light look and in ERP mode (pale blue on white before).
- **Links from notifications and the assistant** open the right tab and highlight the record, also in Point of Sale and the Bookkeeper.
- **The assistant window** still opens by itself once per visit, but never in a customer demo or on top of a decision.
- **The demo company:** one example that can't be built no longer empties the whole demo. The screen names what is missing.

## Known failures in the older test suite

All 382 test files ran: 2,684 tests passed. 18 files had failures. Each was run again next to the version that is live today, and **no failure is new**.

| Files | Why |
|---|---|
| `cloud-backup-scheduler`, `watcher-backup`, `sqa-points-auth`, `didit-session-resume`, `ha-replication`, `rag-ingestion`, `fx-rates`, `ssrf-safe-fetch` | Need keys or outside services that the test machine doesn't have. Same result on the live version |
| `directsync-rust-e2e` | Needs a running website and its own program; skipped without them |
| `voice-rate-limit` | Passes on its own (12 of 12); disturbed once by another test running at the same time |
| `nas-*`, `protection-defaults` | Need a storage machine, or had an outdated expectation. See below |

### Storage machine tests

These need a Linux storage machine. A virtual one was set up for this run: Ubuntu 24.04 with Samba, NFS, and two disks as a mirror. Inaya's code runs on the test computer and talks to it the same way as to a customer's machine.

| Suite | Passed | Failed | |
|---|---|---|---|
| `nas` | 17 | 0 | A user, a share, a real file written over the network, the recycle bin |
| `nas-storage` | 23 | 0 | Two mirrored disks: one fails, the data stays readable, the mirror rebuilds and is checked. Limits, snapshots, write-once shares |
| `nas-access` | 20 | 0 | Who may read and write, lockout, recycle bin, NFS |
| `nas-protection` | 42 | 5 | Backup, restore, copies between machines, ransomware response. The five are four tests that need a key for a real cloud storage account, and their group |
| `protection-defaults` | 7 | 0 | Standard protection for a new share |
| `nas-unit`, `nas-directory`, `nas-security`, `nas-watchdog`, `nas-backup-retention` | 30 | 0 | |
| `nas-realclient` | 0 | 12 | Needs a real Windows PC. Not tested |

Found on the way:

- The virtual machine had no `samba-vfs-modules`. Without that package every share with a recycle bin refuses to open. It is now in the [storage runbook](../nas-runbook.md).
- Two tests expected older behaviour and were corrected: copies between machines exist since 8 December, and off-site backups are all kept since 7 December.
- Running two suites against one machine showed a real fault: two share changes at the same second used the same temporary file, so one failed, and a share could drop out of the list. The storage program now merges its own changes under a lock. A test with 13 changes at once covers it. The fix went live separately, later the same day.


## Closing each milestone

| Milestone | Works | Tested | Remains | A rep may show |
|---|---|---|---|---|
| First demo: shortage to transfer | Finding, sum, approval, record, follow-up | Tests and browser | A pilot | The milk story, in the demo company |
| Delegated execution | One kind of request by rule, with limits, pause and stop | Tests and browser | A pilot | The rule and the request that waits, in the demo company. Not as available to customers |
| Bank lines | Exact match, choice between two, unexplained receipt, overdue invoice | Tests and browser | A real statement in a pilot | The bank example, in the demo company |
| All modules | 93 of 94, 112 rules | One test per rule | Inaya Code needs a server | Only the examples in the demo. Not the number of rules |
| Pilot | Steps, limits, measures and stop rules are written | – | A company, the founder's OK | Nothing yet |

## Program completion

| | |
|---|---|
| Modules covered | 93 of 94. Evidence per module: [module-register.md](module-register.md) |
| Blocked | Inaya Code: it has no server yet. Its rule (code access that ends soon) is built and tested on Inaya's own access records, without a server |
| Shown end to end in the demo | 6 rules: stock shortage, bank match, unexplained receipt, web order, customer order, staff shift |
| Companies with it switched on | 0 when the beta opened |

By the SOW's own definition the transition is **not complete** until Inaya Code is unblocked. Everything else in the register has passed.

## Open beta, 23 December 2026

| What | Evidence |
|---|---|
| Own rules: conditions, permissions, daily limit, on/off, two companies apart | `erx-own` |
| Steps that do the work: approve or finish a record, retry, tell people, email, What-If, start an automation | `erx-more` |
| One example of every kind of step in the demo company, approved and followed to the result | `erx-demo` |
| Only an owner or admin on the right package can switch it on | `erx-levels` |
