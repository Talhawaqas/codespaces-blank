# Free-plan transition: handover (Phase G and section 11)

Status on 13 Dec 2026. **No customer has been emailed and no customer account has been changed.** The campaign is paused
and *cannot* send until (1) the founder decides what happens on 1 January and (2) approves each stage with its exact count.

Status words: **implemented** (code exists) · **automated-tested** (passes tests on the test database) · **sandbox-verified**
(tested end to end with test data, not real money) · **live-verified** (proved in production with real money or real email) ·
**production-approved** (founder said yes) · **released** (deployed to www.inayanetwork.com).

## 1. Status of each item

| Item | Status |
|---|---|
| Eligibility rules and live report (Phase A) | implemented · automated-tested · released (d1d1b01b, 13 Dec) |
| Segments with reason codes (Phase B) | implemented · automated-tested · released |
| Admin page /admin/free-plan-transition with CSV | implemented · released (needs the founder to open it once to see real counts) |
| Email templates, 4 stages × 4 segments, PKR/USD/EUR/GBP prices from the price tables | implemented · automated-tested · **copy not approved** |
| Campaign controls: paused by default, typed-count approval for one stage, 24 h expiry, 25 per batch, pause/resume, re-check before each email, atomic claim (no double send), shared-email de-duplication, suppression | implemented · automated-tested · released (paused) |
| Bounce / complaint suppression from the mail provider | implemented · automated-tested · **not live-verified** (depends on the Resend webhook being set up for this account; see 4) |
| Activation: one activation per request, payment reference cannot be reused, no stray payment left when activation fails | implemented · automated-tested · sandbox-verified (PKR, USD, EUR, GBP) |
| Confirmation email matches the license's paid-until date | automated-tested |
| USD bank-transfer route | **live-verified by the founder** (earlier) |
| EUR, GBP and card-link routes | sandbox-verified only, **not live-verified** |
| Conversion metrics (converted, rate with denominator, requests, pending actions, reasons for not paying) | implemented · automated-tested |
| Support playbook and answers (Phase E) | written: docs/free-plan-transition/PLAYBOOK.md · first-line owner to be confirmed |
| What happens on 1 January | **not implemented: founder decision needed** |
| Sending any notice | **not production-approved** |

## 2. How it works (code paths)

- `src/lib/freePlanTransition.js`: `classifyCompany` (one category per company: internal, exempt, paid, lapsed, review,
  eligible), `segmentOf`, `buildTransitionReport` (live from orgs, org_subscriptions, billing_requests, org_members,
  org_activity), `funnelOf` (conversion), `reportCsv`, `setTransitionExempt`, `recordNonConversion`.
- `src/lib/freePlanCampaign.js`: `renderNotice`, `dryRun`, `approveStage`, `sendBatch`, `setPaused`, `suppressCompany`,
  `handleTransitionEmailEvent`. `AFTER_FREE_ACCESS` (null) is the one place for the 1 January sentence.
- Data: no new collection. Per-company state lives on `orgs.freePlanTransition` (notices per stage with claimed / sent /
  delivered / bounced dates and the provider id, suppression, failure, reason for not paying) and `orgs.transitionExempt`.
  The campaign switch and its audit rows are in `billing_requests` (kind `transition_campaign` / `transition_campaign_event`).
- Routes (admin session only, 401 otherwise, checked in production): `GET/POST /api/admin/free-plan-transition`,
  `GET/POST /api/admin/free-plan-transition/campaign`. Provider events arrive on the existing signed
  `/api/webhooks/resend-marketing`.
- Activation: `src/lib/billingRequests.js` `activatePkRequest` (used by /admin/billing). It now checks the reference first,
  claims the request (`pending` → `activating`) so it can only be activated once, and rejects the payment row if
  confirmation fails.

## 3. Tests and build (13 Dec)

| Suite | Result |
|---|---|
| test/free-plan-transition.test.mjs | 8/8 |
| test/free-plan-campaign.test.mjs | 9/9 |
| test/activation-journey.test.mjs (new) | 5/5 |
| plan-capabilities, license-lifecycle, license-grace-edges, license-dates, regional-pricing, license-route-coverage | all pass |
| UI tests (jest) | 188/188 |
| Production build (`next build`) | passes |

Covered: new companies appear without code changes; paid / exempt / internal excluded; a company that pays between stages is
skipped; one email per address; suppression and invalid email; segment reasons; price, currency, payment method and Billing
link in each email; export line points to Billing → Download company data; duplicate reference refused; two activations at
once give one; a pending request is not a conversion; the confirmation email date matches the license; pause; expired
approval; audit rows for exemptions, reasons, approvals and batches.

Not covered by automation: a real email delivered to a real inbox; a real EUR/GBP/card payment.

## 4. Known limitations

1. **1 January behaviour does not exist yet.** Companies without a package keep full access after 31 Dec until the founder
   chooses: (a) restrict to Billing, Support and data download until paid; (b) move to Starter limits free; (c) 14 days'
   grace, then (a). The emails and FAQ answer G stay blocked until then.
2. **Bounce tracking**: the webhook signing secret is set in production. Still to confirm in the Resend dashboard that the
   webhook to `/api/webhooks/resend-marketing` sends delivered, bounced and complained events. If it does not, notices still
   send but bounces are not recorded automatically; support can suppress a company by hand.
3. **Real counts** are only visible on the deployed admin page (the production database is not reachable from the build machine).
4. First-line support owner is the founder until someone is named.
5. Card payments are single-use links created per request in /admin/billing; there is no self-serve card checkout.

## 5. Proposed schedule (needs the founder's yes)

The 15–17 Dec window in the brief is too close to approve the copy safely. Proposed, if the 1 January decision is made by 15 Dec:

| Stage | Send |
|---|---|
| 1. Main reminder and package guidance | 17 Dec |
| 2. How to choose, pay and activate | 22 Dec |
| 3. Final advance reminder | 28 Dec |
| 4. Deadline notice | 31 Dec, morning (Pakistan time) |

## 6. Files changed

New: `src/lib/freePlanTransition.js`, `src/lib/freePlanCampaign.js`, `src/app/api/admin/free-plan-transition/route.js`,
`src/app/api/admin/free-plan-transition/campaign/route.js`, `src/app/admin/free-plan-transition/page.js`,
`test/free-plan-transition.test.mjs`, `test/free-plan-campaign.test.mjs`, `test/activation-journey.test.mjs`,
`docs/free-plan-transition/AUDIT.md`, `PLAYBOOK.md`, `HANDOVER.md`.
Changed: `src/app/admin/layout.js` (menu link), `src/lib/billingRequests.js` (activation safeguards), `src/lib/email.js`
(returns the provider's message id), `src/app/api/webhooks/resend-marketing/route.js` (passes notice events on),
`scripts/sqa/license-route-coverage.mjs` (justification for the /ops portal, which was missing).

## 7. Deploy and roll back

Deploy: push to `main` (Vercel builds production); check `https://www.inayanetwork.com/api/health?v=1` shows the new version.
Roll back: in Vercel, promote the previous production deployment, or revert the commits. Nothing in this work changes
customer data on deploy; the campaign stays paused whatever the version. To stop sending at any moment: **Pause** on the
admin page (checked before every single email).

## 8. Before anything is sent (release gate)

1. Founder chooses (a), (b) or (c) for 1 January; it is written into `AFTER_FREE_ACCESS` and, if needed, built.
2. Founder opens /admin/free-plan-transition, checks the real list, exempts anyone who should not get the notice.
3. Founder approves the email text (previews on the same page) and the schedule above.
4. Founder approves stage 1 by typing its exact count, then presses **Send next batch** (25 at a time).
