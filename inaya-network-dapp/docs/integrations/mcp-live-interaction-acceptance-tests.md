# Live interaction acceptance tests

Status legend: AUTO = automated test passes on the test database; LIVE = verified on production with a real client; PENDING.

| # | Scenario | Claude | ChatGPT |
|---|---|---|---|
| 1 | Add connector; OAuth opens Inaya consent | PENDING | PENDING |
| 2 | Sign in with magic link / passkey / SSO | PENDING | PENDING |
| 3 | Correct company + scopes shown; Allow returns to client | PENDING | PENDING |
| 4 | Tools discovered (read only by default) | PENDING | PENDING |
| 5 | "Sales today by branch" matches Inaya | PENDING | PENDING |
| 6 | Branch-limited member sees only their branch | AUTO | AUTO |
| 7 | Draft does not commit | AUTO | AUTO |
| 8 | Approval request created, not executed | AUTO | AUTO |
| 9 | Change: preview -> confirm -> done -> undo | AUTO | AUTO |
| 10 | Refresh + reconnect | AUTO | AUTO |
| 11 | Disconnect in Inaya stops the next call | AUTO | AUTO |
| 12 | Payroll provider data via pt_ tools | AUTO | AUTO |
| 13 | HMRC sandbox: obligations, draft, approve-and-file | PENDING (needs owner's HMRC Developer Hub sandbox app) | - |
| 14 | Employment Hero live sync | PENDING (needs a trial/customer key) | - |
Production release requires every PENDING row LIVE and the owner's written approval.
