# Permissions and security

Status: implemented and automated-tested on the test database (test/sales-portal.test.mjs, 6 groups). Not yet live-tested or released; production release needs the live acceptance tests and the founder's explicit approval.

| Capability | Partner | Sales manager | Finance | Owner |
|---|---|---|---|---|
| Own onboarding, leads, opportunities, tasks, activities, support, statement | Yes | – | – | – |
| Invite, activate, suspend, offboard partners | – | Yes | – | Yes |
| Review / approve / reject / reassign leads, link customers | – | Yes | – | Yes |
| Publish materials and announcements, reply to support | – | Yes | – | Yes |
| View ledger, approve commission, record payouts, partial-refund adjustments | – | – | Yes | Yes |
| Change commission policy | – | – | – | Yes |

- Roles come from membership of Inaya's own company: owner/admin = manager + finance; `salesRole: manager` = manager; `financeRole` manager/controller = finance.
- Partners have no company membership, so no Business OS access. They sign in with Inaya magic links (`/api/orgs/login/request` accepts an active partner email only with return path `/sales`).
- Every API call resolves the partner or manager from the session on the server; client-supplied ids never widen access.
- Partner queries always filter by the session partner. Duplicate checks answer only "needs management review" and never reveal another partner or contact.
- Suspension and offboarding delete all of the person's sessions immediately and refuse every later call.
- Prices come from the central price book; partners can't change package, price or discounts.
- Commission is computed only on the server from confirmed License Manager payments; partners can't create payments, approve or mark payouts.
- Audit: every lifecycle, lead, stage, material, policy, commission and payout action is written to `org_activity` (recordType SALES_PORTAL).
- No exports for partners beyond their own on-screen statement; no bulk export endpoint exists.
