# Baseline and plan

Labels: **observed** = read in the code and in the running app; **tested** = an automated test covers it; **proposed** = was missing before this work.

## 1. Four journeys as they were

| Workflow | What the person did | Service and route | Who may do it | What was missing | What changed |
|---|---|---|---|---|---|
| **A sale** (observed, tested) | Till: add products, take payment, finish | `src/lib/commerce/sale.js` `completeSale`, `src/app/api/orgs/commerce/[[...path]]/route.js`. One database transaction; the same `idempotencyKey` returns the same sale | `commerceAccess`: a role in the shop's department | Nobody was told that the sale brought a branch below what it needs until the supplier comes | Nothing in the sale itself. The background check reads the stock movement the sale wrote |
| **A transfer** (observed, tested) | Inventory, Transfers: look up both branches, work out a quantity, fill in the form | `src/lib/stock-control/transfers.js` `createTransfer`, `transitionTransfer`; `src/app/api/orgs/stock/[[...path]]/route.js` | Create: access to one of the two branches. Approve: owner or admin. Send and receive: people at that branch | No shortage forecast, no proposal, and pressing twice made two requests | `createTransfer` accepts an optional operation number and origin. Without them it works as before |
| **A purchase** (observed, tested) | Purchasing: request, approval, order, receive | `src/app/api/orgs/procurement/requests/route.js`, `src/lib/purchase-order-workflow.js`, `src/lib/inventory-reorder.js` | Request: the department. Approve: manager. Receive: the department | Reorder points existed. They didn't look at stock in another branch first | When no branch can help, a draft request in whole packs. Ordering stays with a person |
| **A bank import** (observed, tested) | AI Bookkeeper: import the statement, open each line, confirm a match | `src/lib/bookkeeper/bank.js` `importStatement`, `reconcile.js` `confirmMatch`, `postMatch`; `src/app/api/orgs/finance/bookkeeper/[[...path]]/route.js` | The bookkeeper's own finance roles | Matches waited inside the bookkeeper. Two people confirming at the same moment could record a payment twice | The match appears in the inbox. `confirmMatch` accepts an operation number and is now safe for two people at once |

**The assistant sees the same action a manager sees.** `action_inbox` in `src/lib/ai-module-tools.js` returns the same number, sum, state and link as the screen, with the same permission checks (tested: "the assistant sees the same action a manager sees, with a link to it, and can't approve it"). It can't approve, change or dismiss.

## 2. What was already there and is reused

Session and membership checks, branch limits (`locationIds`), departments, the hash-chained audit trail (`org_activity`), feature switches, scheduled jobs with leases (`src/lib/jobs/run.js`), tasks, approvals, the module menu, packages and add-ons, the demo company.

## 3. What was added

| Part | Where |
|---|---|
| Engine: find, decide, carry out, check, recover | `src/lib/erx/engine.js` |
| Shortage arithmetic, without database or AI | `src/lib/erx/shortage.js` |
| Five supported actions, each with strict input checks | `src/lib/erx/actions.js` |
| Owner's rules and daily allowances | `src/lib/erx/policies.js` |
| 112 rules in 10 files | `src/lib/erx/registry.js`, `src/lib/erx/workflows/` |
| What people see | `src/lib/erx/inbox.js`, `src/components/business/ActionInboxView.js`, `src/app/api/orgs/actions/[[...path]]/route.js` |
| Background check, every 15 minutes | `src/lib/erx/scan.js`, `src/app/api/cron/actions/route.js` |
| Inaya's pilot panel | `src/lib/erx/pilot.js`, `/admin/actions` |
| Demo story | `src/lib/erx/demo.js`, `demo-packs.js` |
| Module register | `src/lib/erx/register.js`, `scripts/erx-register.mjs` |

**Stored data:** no new collection. See [migration-and-rollback.md](migration-and-rollback.md).

## 4. How a decision is made

1. **Find.** The check reads the module's own records from where it stopped, at most a fixed number per run. One case has one open action.
2. **Decide.** Quantities, dates and permissions come from fixed rules in code. AI may only word an explanation. When AI is off, everything still works.
3. **Propose.** An action holds its records, the sum, the exact step, the options and an expiry of 24 hours. Missing facts are named and send it to review.
4. **Authorize.** Approval is for one exact version. Just before the step runs, the engine reads stock, permissions, limits, pauses and the rule again. If anything changed, the approval doesn't count.
5. **Carry out.** The step uses the module's normal service, with the approver's own permissions and one operation number.
6. **Check.** The record is read back. Requested, sent, received and solved are different states.

## 5. Modes and boundaries

| Mode | Creates records? | Who decides |
|---|---|---|
| Off (default) | No, and nothing is read | – |
| Observe only | No | Nobody; results are listed for comparison |
| Recommend | No | A person reads or dismisses it |
| Approve, then do it | After approval | The branch or module manager, or the owner |
| Let a rule act by itself | Only a stock transfer **request** | The owner, in advance, per product, two branches, amount per request and per day, hours and end date |

These stay with people in every mode: sending and receiving stock, paying suppliers, payroll, journals in a closed period, and changes to access rights.

A rule may act by itself only for five kinds of work (`src/lib/erx/delegation.js`), each switched on by the owner with its own limits: a transfer between two branches, an internal step, a payment reminder in wording the owner approved, an order to one known supplier below an amount, and a bank line that fits exactly one invoice. A price that moved more than 5% since the last order, or any other caution, stops the rule and a person decides.

The buying process is shown as one case (`src/lib/erx/process.js`): shortage, order, message to the supplier, delivery, stock, bill. Nothing is stored for it; every step is read from the record that proves it.

## 6. Milestones

| Milestone | Exit evidence | State |
|---|---|---|
| Start: baseline, fixture, first workflow | This document; the demo company resets to the same opening state | Done |
| First working demo | Walkthrough using only the screen; reload and replay give one record | Done, demo-verified |
| Delegated execution | Allowed case runs; over-limit, paused and parallel cases write nothing | Done, demo-verified |
| Second domain (bank) | One exact match and one ambiguous case with correct records | Done, demo-verified |
| Remaining modules | Every module has a tested path, or is listed as blocked | 93 of 94. Inaya Code is blocked until it has a server |
| Pilot and rollout | One company opted in, shadow results reviewed, founder's OK per workflow | Not started. Needs the founder and one company |

### Estimates for what is left

| Work | Size | Depends on |
|---|---|---|
| Release to the live site, switched off | Half a day including checks | Founder's OK |
| Pilot, first company | 2 calendar weeks: 1 watching, 1 approving | A company that agrees, and its owner's time (about 15 minutes a day) |
| Inaya Code rule in use | About 1 day after the server exists | A server for Inaya Code |
| Selling the two levels | About half a day | Pilot review. The prices are decided in all four currencies |
| Letting more kinds of action run by themselves | Separate decision per action | Pilot results |
