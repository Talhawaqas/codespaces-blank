# Free-plan transition: Phase A audit (read-only)

12 Dec 2026. Nothing was sent and no company was changed.

## Where the facts live (source of truth)

| Fact | Where | Notes |
|---|---|---|
| Company, contact | `orgs` (`name`, `ownerEmail`, `createdAt`) | One owner email per company; several companies can share one |
| Package chosen | `orgs.plan` | **Not proof of payment.** A card checkout sets it at the start of a 14-day trial |
| No package | `orgs.plan` empty: `requiresPlanSelection` (never chose), `noPlanConfirmedAt` ("continue without plan", Starter limits), neither (legacy, unrestricted) | `getOrgPlan()` in `src/lib/orgPlans.js` |
| Paid license | `org_subscriptions` with `licenseId` (License Manager): `licenseStatus`, `paymentDueAt`, `graceEndsAt`, `lastPaymentAt` | State read with `effectiveState()` (`src/lib/licensing/state.js`) |
| Older card subscription | `org_subscriptions` without `licenseId`: `status` active / trialing / past_due | Stripe webhook |
| Payment in progress | `billing_requests` (no `kind`, `status: pending`) | Activation requests from Billing (PKR, USD, EUR, GBP) |
| Payments, reconciliation | `billing_requests` `kind: license_payment` then `confirmPayment` | Admin confirms; activation is idempotent and audited |
| Module exceptions | `planGrandfatheredAt`, `pilotModulesAt`, `billingRegion: PK` | Module access only; they are **not** payment exemptions |
| Activity | `org_activity` (business actions with timestamps) | Sign-ins are not recorded there, so they are not counted |
| Email sending | `sendEmail()` via Resend (`src/lib/email.js`) | Platform emails have **no** suppression list; org marketing suppression (`engagement/suppression.js`) is per company, for their own customers |
| Data export | Billing → Download company data (`/api/orgs/exports`), open to Owners/Admins of every company, including companies with no license and suspended ones | `src/components/business/LicenseBilling.js` |
| Admin | `/admin/licenses`, `/admin/billing`, admin session (`isAdminAuthenticated`) | |

## Eligibility rule (implemented: `src/lib/freePlanTransition.js`)

Computed live on every call; no stored list or count.

1. **internal**: owner email at `inayanetwork.com` or a reserved test domain (`.test`, `.example`, `.invalid`, `example.com`).
2. **exempt**: marked exempt by the admin with a reason (audited), or kept on by an admin override without any payment.
3. **paid**: a license that is active or in grace **with a confirmed payment**, or an older card subscription that is `active`.
4. **lapsed**: a paid license now suspended, cancelled or expired. License Manager handles these, not this campaign.
5. **review** (a person decides, never auto-sent): first license payment awaited, activation request pending, card subscription past due, contact email missing or invalid.
6. **eligible**: everything else: no package, "continued without package", package chosen but not paid, card trial.

Also flagged: companies that share a contact email (one email per address), and companies created after a given date (`?since=`).

## Segments (Phase B, same module)

| Segment | Rule (in this order) |
|---|---|
| Needs review | category is review |
| High-touch | 5+ people, or 500+ actions in 90 days, or chose Business/Enterprise |
| Active | 10+ recorded actions in the last 30 days |
| Occasional | at least one action in 90 days |
| Not activated | no recorded actions in 90 days |

Each row carries the reason and the last activity date.

## Report

`GET /api/admin/free-plan-transition[?since=YYYY-MM-DD][&format=csv]` (admin only, no-store, CSV formula-safe, timestamped). `POST { orgId, exempt, reason }` marks or clears an exemption.

## Tests

`test/free-plan-transition.test.mjs`: 8/8 on the local test database (eligible, paid, card, trial, internal, test domain, exempt, awaiting payment, pending request, missing email, shared email, segments, live recount, CSV safety).

## Gaps found

| # | Gap | Effect | Status |
|---|---|---|---|
| G1 | **Nothing in the product ends free access on 31 Dec.** A company with no package stays "Legacy (Unrestricted)" for ever; the License Manager only acts on companies that have a license | The emails cannot say what happens on 1 Jan until this is decided | **Founder decision needed** |
| G2 | No internal/demo/exempt flag on companies | Could email our own or test accounts | Fixed: domain rule + audited admin exemption |
| G3 | `orgs.plan` set at trial start looks like a paid package | A trial company could be wrongly excluded | Fixed: payment status read from the license / subscription |
| G4 | Platform emails have no unsubscribe/bounce list | Campaign must not re-send to a bounced address | To build in Phase C (stored on the company record, no new collection) |
| G5 | Production database is not reachable from this build machine | Real counts can only come from the admin report once it is deployed | Needs approval to deploy the read-only report |
| G6 | First send window is 15–17 Dec | 3 days away | Revised schedule will be proposed with the copy |
