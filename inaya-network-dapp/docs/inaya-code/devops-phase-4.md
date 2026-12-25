# Inaya Code DevOps, Phase 4: ERX

Status: built and tested, switched off everywhere (`INAYA_CODE_ERX`). Business OS only: the dApp's Code spaces have no events, no dates and no way to company records.

## What it does

A company can let Inaya Code tell ERX that something needs a person. ERX then shows a case, and if the company chose so, opens a task after an approval.

| Rule | When | Who is asked | What ERX may do |
| --- | --- | --- | --- |
| A build or deployment failed | The last try of a task failed and it hasn't passed since | The person who started it, if they can still open the project, else an owner or admin | One task |
| A deployment waits for a yes or no | Asked for at least 4 hours ago (adjustable), still open | An owner or admin who isn't the one asking | One task |
| A project milestone is late | The date passed and it isn't marked as reached | The manager who planned it | One task |
| A security review isn't finished | 3 days before its date (adjustable), and after it | The manager who planned it | One task |
| A reached milestone can be invoiced | Only if a manager chose a customer, an amount and a department for it | An owner or admin who may prepare invoices | One invoice **draft**, always after a person's yes |

ERX has no action that deploys, approves a deployment or gives access.

## Switching it on

1. Server: `INAYA_CODE_ERX=on`. It also needs `INAYA_CODE_RUNNERS=on` and `INTEGRATION_ENCRYPTION_KEY`.
2. Company: Inaya Code, Keys, ERX, **Tell ERX** (owner or admin, with an authenticator code if they have one).
3. The four rules start in *Observe*: they show cases and do nothing. A mode somebody already chose stays. The invoice rule isn't started; it is chosen in ERX.
4. In ERX a manager can turn each rule to *Ask first*, or off.

Switching off: **Stop telling ERX** deletes the stored events, and open cases close. The ERX stop switch and each rule's own switch work as for every other rule.

## The event

```
{ v, orgId, repoId, id, type, status, at, by }
```

`type` is `build.failed`, `deploy.failed` or `release.waiting`; anything else isn't stored. `id` and `repoId` are random numbers. `by` is a member number. `v` is the number of the company's yes. There is no code, name, branch, commit, note, log or secret in it. Each event carries an HMAC made with a key derived from `INTEGRATION_ENCRYPTION_KEY`.

An event is used only if the mark fits, it belongs to this company and this row, it is under 14 days old, not from the future, and was made under the company's present yes. It is only a hint: the rule then reads the job itself, and does nothing if the job belongs to another company, the project is gone, or the job is no longer in that state. The same is checked again right before anything is done.

## Dates (milestones and security reviews)

Planned by managers inside a project. The name is encrypted. Kind, date, state and the hash of the invoice plan are signed on the manager's device and tied to the version before. ERX refuses a row whose signature doesn't fit; for an invoice the signer must also be a manager today and still allowed to prepare invoices.

The invoice plan (customer, department, amount, currency, text, days to pay) is readable by the server, like every invoice in Finance. The screen says so. Members who aren't managers don't see it.

The draft's database number comes from the milestone, so two approvals at the same moment make one draft. Sending it is a separate step in Finance.

## What can go wrong

| Situation | Result |
| --- | --- |
| The event can't be stored | The build goes on; the error is in the server log |
| `INTEGRATION_ENCRYPTION_KEY` is changed | Old events stop counting; new ones work |
| A milestone's planner is no longer a manager | It still shows as late; it can't be invoiced until a manager saves it again |
| The customer or department was deleted | No invoice is suggested |

## Limits

* Finding cases follows ERX's normal rhythm, so a failed build isn't an instant alarm. The normal notice of a failed build is separate and immediate.
* The server decides which events exist. A dishonest server could hold back an event; it can't make a signed date or a signed build result.

## Proof (SOW test T18)

| Claim | Test |
| --- | --- |
| One failed build, one task; solved when the task passes | `test/erx-modules-code.test.mjs`, build_failed |
| The same event twice is one | same file, "repeated, changed, copied, old or foreign" |
| Another company's event, copied or changed, does nothing | same |
| Rule off, switch off, no yes, or yes taken back before the approval: nothing | same file, "without the company's yes" |
| No names, code or logs in ERX rows | same file, every case; `inaya-code-app/test/erx.test.mjs` |
| Invoice needs a person, and is one draft | same file, milestone_invoice; "no rule can deploy" |
| Forged or changed dates do nothing | same file, "a forged date" |
| From the machine's signed answer to the event | `inaya-code-app/test/erx.test.mjs` |

Going back: remove `INAYA_CODE_ERX`. Nothing else depends on it. Events, dates and the company's yes stay in the database and are ignored.
