# Inaya Sales Partner Portal — Phase 0 discovery and architecture

Status: discovery approved 30 Nov 2026; implemented and automated-tested. Founder decisions: management at /partners (separate app, Inaya company roles), partners at inayanetwork.com/sales, partial refunds reversed proportionally, partners see commission basics only for converted customers, light professional theme.

## 1. What already exists (reuse, don't duplicate)

| Need | Existing service | Notes |
|---|---|---|
| Identity and sessions | `src/lib/orgs.js` (`createSession`, `getSession`, magic links, `SESSION_COOKIE`); passkeys and SSO routes under `/api/orgs/login/*` | Login links are only sent to emails with an active `org_members` record (`/api/orgs/login/request`). Sales partners need a narrow extension: an active sales-partner record also qualifies. No new password store. |
| Management identity and roles | Business OS org membership (`requireMembership`, roles owner/admin, `financeRole` manager/controller) in the founder company "Inaya Network" | Gives each manager their own identity, role and audit trail. The `/admin` portal uses one shared password (`src/lib/admin-auth.js`), so it can't tell people apart. |
| Authoritative payments | License Manager (`src/lib/licensing/service.js`): `license_payment` records with `recordPayment` → `confirmPayment` / `rejectPayment` / `reversePayment`, plan and billing cycle on the license | Commission is earned only from CONFIRMED license payments; reversals feed the 90-day refund rule. Pakistan activations (`billingRequests.js`, `activatePkRequest`) also land as license payments. |
| Prices | `src/lib/orgPlans.js`, `pkPricing.js`, `addOns.js` | Portal reads these; no prices copied into the portal. |
| Inaya's own prospect list | `src/lib/salesLeads.js` (`sales_leads`, `/admin/leads`) | Used for duplicate checks ("Inaya is already in contact"). Not exposed to partners. |
| Storage | `calendar_records` with `kind`-scoped documents (pattern used by payroll, licensing, Connect) | All portal records fit here: no new collections (Atlas is near its 500-collection cap). |
| Audit | `org_activity` + tamper-evident `auditChain.js` | Every high-impact action recorded under the founder company. |
| Notifications and email | `src/lib/email.js` (Resend), `notifications.js`, `business-notify.js` | Minimal-content emails linking to the portal. |
| File security | Existing upload/malware controls (Filebase, scanner) | Attachments optional in v1; links to approved materials instead. |

## 2. Proposed shape

- **Partner portal:** `/sales` on the existing app (later `sales.inayanetwork.com` by host rewrite, same as `/business`). Own layout, navy `#0a0e14` and gold `#b8862f`, responsive.
- **Management console:** a separate app at `/partners` (founder decision), signed in with Inaya identity and authorised by role in the founder company "Inaya Network".
- **Partner sign-in:** Inaya magic link (existing tokens and sessions) for emails with an active sales-partner record; passkey enrolment through the existing passkey flow in phase 1b. Partners get no `org_members` record, so no Business OS access at all.

## 3. Data (all `calendar_records`, scoped to the founder company id, plus `partnerId` on every partner-owned record)

| Kind | Holds |
|---|---|
| `sp_partner` | Partner account: email, name, status (invited → onboarding → active → suspended → offboarded), time zone, agreement metadata, termination event |
| `sp_onboard` | Checklist items and acknowledgements (document id + version + timestamp) |
| `sp_material` | Sales library items with version, status (current/archived), required flag |
| `sp_lead` | Lead registration, status, protection dates, owner, normalised domain/email keys for duplicate checks, ownership history |
| `sp_opp` | Opportunity, stage + stage history, package, billing cycle, linked customer org after conversion |
| `sp_task` / `sp_activity` | Tasks and activity log (manual vs verified flag; edits keep history) |
| `sp_policy` | Versioned commission and lead-protection policy (rates live here only) |
| `sp_ledger` | Commission ledger entries, one per (payment id × policy), adjustments/reversals linked, never overwritten |
| `sp_payout` | Payout records (approved by, reference) |
| `sp_support` / `sp_announce` | Support requests and announcements |

Indexes: existing `calendar_records` indexes on `orgId + kind`; add one compound index `{ orgId, kind, partnerId }` and one `{ orgId, kind, dupKeys }` (partial) if query plans need them.

## 4. Security model

- Every portal API resolves the partner from the session server-side; partner ids from the client are ignored.
- Partner reads always filter by `partnerId = me`; management reads require founder-company membership with the right role.
- Duplicate checks return only `clear` / `needs management review`, never another partner's data.
- Leads can't be registered until management activates the partner; suspension revokes all sessions immediately.
- Commission is computed server-side from confirmed license payments only; partners can't create payments, approve or mark payouts.
- No exports for partners beyond their own statement; management exports are logged.

## 5. Rules the signed agreement already settles (recorded interpretation)

| SOW question | Agreement clause | Interpretation used |
|---|---|---|
| 90-day start | 3.2 | Starts when management accepts the registration |
| Protection renewal | 3.2 | One extension of 90 days if a demo or proposal happened in the first 90 days |
| Commission base | 4.3 | Net Subscription Revenue: subscription + add-ons received, excluding taxes, payment/bank/FX charges, setup, onboarding, hardware, credits, discounts, refunds |
| 10-month limit | 4.5 | First collected month counts as month 1; at most 10 paid months |
| Refunds and chargebacks | 4.6 | Refund or payment reversal within 90 days of that payment reverses its commission |
| Currency | 4.7 | Paid in USD for USD customers, PKR for PKR customers; no FX conversion unless agreed in writing |
| Termination without cause | 12.2 | Monthly commission continues for the rest of the 10 months; annual if first annual payment clears within 60 days after the end date |
| Resignation | 12.3 | Commission on payments received up to 30 days after the end date |
| Disputes | 3.4 | Earlier accepted registration wins; management decision final |
| Commissionable packages | Schedule A | Business and Enterprise (and their add-ons) only |

## 6. Open founder decisions

Decided 30 Nov 2026: /partners console; /sales for partners; proportional partial-refund reversal; converted customers visible to partners only as commission lines (name, package, billing, amounts). Partial payments: commission on the amount actually confirmed.

## 7. Plan

1. Foundation: partner records, invitation, sign-in, lifecycle, management module skeleton, audit.
2. Onboarding centre + activation.
3. Leads: registration, duplicate review, approval, protection, ownership history.
4. Pipeline, tasks, activities.
5. Sales library, support, announcements.
6. Commission ledger from confirmed license payments, statements, payouts (before first payout).
7. Management dashboard and reports.
8. Automated tests (isolation, commission maths, idempotency, reversals), live E2E, docs, then stop for release approval.
