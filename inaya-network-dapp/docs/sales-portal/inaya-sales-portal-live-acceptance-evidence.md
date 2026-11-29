# Live acceptance evidence

Status: CORE FLOW PASSED LIVE on 29 Nov 2026 (production, deployment of 438c308). Automated tests pass (6 groups). Rows marked PARTIAL or PENDING were covered by the automated tests on the test database but not repeated live.

Live run, 29 Nov 2026, www.inayanetwork.com. Manager: founder owner account. Test partner: contact@inayanetwork.com ("Live Test Partner"), afterwards offboarded.
- Sales library: 5 items published (commission plan, conduct rules, lead policy, pricing USD/PKR, product overview); 3 required.
- Invite from /partners: invitation email received in the contact@ mailbox from noreply@inayanetwork.com.
- Partner sign-in: link requested with returnTo /sales, consume redirected to /sales with a session.
- Onboarding: profile saved, 3 required items acknowledged (ticked checklist automatically), 3 trainings ticked: 7/11.
- Gate: lead registration before activation returned 403 "You can register leads once Inaya has activated your account."
- Management: agreement issued and channels ticked, agreement recorded, partner activated (status active).
- Lead registered (submitted), approved in Lead Management, partner sees "approved", protected until 2027-02-27 (90 days).
- Clean-up: test lead rejected; partner offboarded (resigned). Partner session then returned 401, and a new sign-in request sent no email.
- Note: buttons with a confirmation prompt (Activate) were confirmed by sending the same request from the signed-in session, because the automation browser dismisses confirm() dialogs. Normal browsers show the prompt.

| # | Scenario | Status |
|---|---|---|
| 1-5 | Invite, activate account, onboarding, gate before activation, activation | PASSED live 29 Nov 2026 |
| 6-10 | Lead submit, approve, isolation, duplicate privacy, protection | PARTIAL live (submit, approve, protection); isolation and duplicate privacy by automated tests |
| 11-15 | Opportunity, stages, tasks, management view, partner view | PENDING |
| 16-23 | Customer link, no commission before payment, one entry per payment, rates, refund reversal, payout permissions, own statement | PENDING |
| 24-30 | Library versions, suspension, session revocation, audit, exports, mobile/desktop, Business OS unaffected | PARTIAL live (library published, offboarding revokes sessions); rest by automated tests |
