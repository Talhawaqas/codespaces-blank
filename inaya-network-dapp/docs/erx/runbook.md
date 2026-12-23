# Runbook

For Inaya support and for the company's owner. Nothing here needs database access.

## Where to look

| Who | Screen | Shows |
|---|---|---|
| Company | Business OS, ERX, **Measures** | Waiting, oldest, failed, being checked, duplicates, volume |
| Inaya | `/admin/actions` | Every company that takes part, "Needs attention", and one action by its number |

"Needs attention" means at least one of: an action that failed or whose result is unknown, a duplicate record, or no background check for two hours.

## Pause one workflow

1. ERX, **Settings**.
2. Find the workflow, press **Pause**.

New work for it stops at once, also work that was approved but hasn't run. Waiting actions stay readable. **Resume** starts it again; each waiting action is checked again before it can run.

## Stop everything for a company

- The company: **Settings, Stop all actions**. Write a reason.
- The company itself: Settings, Beta features, untick **ERX (beta)**. Records and settings stay.
- Inaya: `/admin/actions`, **End pilot**. The screen disappears for the company. All records and settings stay.

## Stop everything for everyone

Set `FEATURE_ERX=false` in the hosting settings and redeploy, or remove the `/api/cron/actions` line from `vercel.json`. The switch wins over every company's own setting.

## Investigate by number

1. Take any number the customer has: `ACT-00012`, a transfer number such as `TR-0007`, or a task or payment number.
2. Company: type it next to **Find** in the inbox. Inaya: `/admin/actions`, **Look up one action**.
3. Read, in this order: state, who decided and when, which record was made, number of attempts, history.

The same story is in the company's audit trail under these names: `ACTION_PROPOSED`, `ACTION_APPROVED` or `ACTION_ALLOWED_BY_RULE`, `ACTION_EXECUTED`, `ACTION_OUTCOME`.

## Result unknown ("Result being checked")

The service didn't answer in time, so it isn't known whether the record was made.

1. **Don't create it by hand yet.** That is how duplicates happen.
2. The next check (at most 15 minutes) looks for the record by its operation number. **Check now** in the inbox does it at once.
3. Found: the action continues with that record. Not found and still correct: it is tried again, at most 3 times. Not found and something changed: it is closed as "nothing was created".
4. If it says that work is paused or stopped, nothing was created. Resume the workflow and it is looked at again.
5. Still unknown after 15 minutes: look for the record in its module (transfers, purchase requests, payments, tasks). If there is none, press **Nothing was made: close it** on the action and write what you checked. Inaya looks once more first and keeps the record if it is there after all. Then create it by hand if it is still needed.

## An action failed

Nothing was created. The reason is on the action.

| Reason | What to do |
|---|---|
| The records changed in the meantime | Nothing. A new action appears if the problem is still there |
| No longer has the authority | Someone else with the role approves the new action |
| Refused by the module | Read the text; it is the module's own message, for example a closed period |
| Tried several times without a result | Do it by hand, then report the number |

## Too many or wrong actions

1. Look at **Measures**: which workflow, and the reasons people gave when dismissing.
2. Change its limits, or set it to **Observe only**.
3. At most 100 actions of one kind wait at a time. The rest is counted as held back and follows when there is room.

## Go back to working by hand

Every screen works as before: transfers, purchase requests, bank matches and tasks can all be made without the inbox.

1. Pause the workflow, or stop everything.
2. In the inbox open **In progress**. Those records exist; finish them in their module as usual.
3. Anything under **Waiting for a decision** was never carried out. Do it by hand if it is still needed. When work resumes, the action disappears by itself because the problem is gone.

## Records in the wrong place

Use the module's normal undo: cancel a transfer that hasn't left, reverse one that has, cancel a task, undo a bank match in the bookkeeper. Never delete the action: it is the record of who decided.

## Demo companies

- **Restart the milk story** puts the examples back in about a minute and removes the rules that were made in the demo.
- "Not available right now: …" names an example that couldn't be built. The others work. Press it again; if it stays, read the hosting log for the demo route.
- "The demo is already being put back": someone else pressed it at the same moment. Wait a minute.

## Watch after a release

First day: `/admin/actions` twice. "Checked" should never be older than 30 minutes for a company with a workflow on. Duplicates must stay at 0. If either is wrong, stop everything for everyone and read the hosting logs for `cron/actions failed`.

## Own rules, What-If and other steps

- A company's rule misbehaves: ERX, Your rules, **Switch off**. "Stop everything" in Settings stops own rules too.
- An own rule finds nothing: open it and press **Try it**. It shows how many records match right now, and names examples.
- "What happens" is set back to a task: the automation it started was removed or switched off, or there is nobody to tell.
- A What-If check changes nothing. Its answer is kept in What-If Studio.
