# Live interaction acceptance tests

Status legend: AUTO = automated test passes on the test database; LIVE = verified on production with a real client; PENDING.

| # | Scenario | Claude (web) | ChatGPT (web; tested on a Free account) |
|---|---|---|---|
| 1 | Add connector; OAuth opens Inaya consent | LIVE 29 Nov 2026 (CIMD detected) | LIVE 29 Nov 2026 (CIMD chatgpt.com/oauth/client.json) |
| 2 | Sign in with magic link / passkey / SSO | LIVE (owner sign-in) | LIVE (owner magic link) |
| 3 | Correct company + scopes shown; Allow returns to client | LIVE | LIVE |
| 4 | Tools discovered (read only by default) | LIVE (grant inaya.read) | LIVE (grant inaya.read) |
| 5 | Live answers from Inaya (attention items, brief, departments/projects, provider status) | LIVE: 8 calls ok, audited | LIVE: 12+ calls ok (profile, departments, documents, attention, brief, tasks, expenses, invoices, POs), audited |
| 6 | Branch-limited member sees only their branch | AUTO | AUTO |
| 7 | Draft does not commit | AUTO | AUTO |
| 8 | Approval request created, not executed | AUTO | AUTO |
| 9 | Change: preview -> confirm -> done -> undo | AUTO | AUTO |
| 10 | Refresh + reconnect | LIVE (reconnect) | AUTO |
| 11 | Disconnect in Inaya stops the next call | LIVE 29 Nov 2026 (refused, then reconnected) | AUTO |
| 12 | Payroll provider data via pt_ tools | AUTO | AUTO |
| 13 | HMRC sandbox: obligations, draft, approve-and-file | LIVE (sandbox) 29 Nov 2026: connected, synced 18A1/18A2, draft requested by owner, approved+filed by Finance manager, HMRC form bundle 587570347592 | - |
| 14 | Employment Hero live sync | PENDING (needs a trial/customer key) | - |
Production release requires every PENDING row LIVE and the owner's written approval.
