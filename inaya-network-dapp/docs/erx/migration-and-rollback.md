# Migration and rollback

## What changes in the database

No migration has to run. No existing record is rewritten.

| Collection | What is added | Old records |
|---|---|---|
| `calendar_records` (exists) | New kinds: `x_proposal`, `x_policy`, `x_settings`, `x_counter`, `x_cursor`, `x_usage`. Two indexes that only cover these kinds: `x_key_unique`, `x_inbox` | Untouched |
| Transfers, purchase requests, tasks, payments, campaigns (exist) | Two optional fields on records made from the inbox: `operationId`, `origin`. One index per collection that only covers records with an `operationId` | Load and work as before (tested) |
| `org_activity` (exists) | New event names starting with `ACTION_` | Untouched |
| `orgs` (exists) | `features.FEATURE_ERX` and `erxPilot`, only for a company that joined | Untouched |

Indexes are made the first time a company uses the inbox, or the background check runs.

## Who is affected on release day

Nobody. `FEATURE_ERX` is off unless Inaya switches it on for one company. For everyone else:

- the menu has no Action Inbox entry, and its API answers "not found";
- the background check asks the database once for companies with an active workflow, gets none, and stops.

Small fixes that come along and are visible to everyone are listed in [acceptance-evidence.md](acceptance-evidence.md), "Changes outside the inbox".

## Release

Only after the founder's OK, from the development branch to `main`:

1. Fetch `main`, check it out detached, cherry-pick the Action Inbox commits in order.
   `featureFlags.js` collides with the unreleased Inaya Code switch: keep only the `FEATURE_ERX` lines. Then run `scripts/erx-register.mjs`, because the released version has one module less.
2. Run the `erx-*` tests and a production build on exactly that commit.
3. Check on the hosting, by name only, that `INTEGRATION_ENCRYPTION_KEY` and the scheduler key exist. Never open their values.
4. Push to `main`. The hosting deploys it.
5. Check: `/business` signs in; a normal company sees no Action Inbox; `/api/cron/actions` without its key answers 401; `/admin/actions` lists no company.

## Rollback

| Level | How | Effect |
|---|---|---|
| One workflow | Pause it | At once |
| One company | End pilot | At once. Records and settings stay |
| All companies | `FEATURE_ERX=false` and redeploy | Minutes |
| The code | Hosting: promote the previous deployment | Minutes. Records made meanwhile stay valid: the older code ignores the extra fields |

Nothing has to be cleaned up after a rollback. If the inbox comes back later, it checks every waiting action again before anyone can approve it; older than 24 hours means expired.

Rehearsed on a separate database: see [acceptance-evidence.md](acceptance-evidence.md), "Rollback rehearsal".
