# Commission calculation and ledger

Status: implemented and automated-tested on the test database (test/sales-portal.test.mjs, 6 groups). Not yet live-tested or released; production release needs the live acceptance tests and the founder's explicit approval.

Rates ( from the signed agreement Schedule A): Elite 25% once on annual / 15% monthly (from 27 Dec 2026); Enterprise 20% once on annual / 15% of each paid month for up to 10 months; Business 15% once / 10% for up to 10 months. Starter and Professional are not commissionable.

- Base: confirmed License Manager payment amount for the customer linked to a won opportunity (subscription and add-ons as licensed). Setup fees are not part of license payments.
- Annual (yearly licence): first annual payment only; renewals not commissionable.
- Monthly: each paid month counts; a payment covering several months counts that many; at most 10 paid months per customer, first collected month = month 1.
- One ledger entry per payment (unique key), so repeated syncs never duplicate.
- Refund or reversal within 90 days of the payment creates a linked reversal entry; partial refunds are reversed proportionally by finance (founder decision 30 Nov 2026).
- Termination: without cause, monthly commission continues for the remaining months and annual only if it clears within 60 days of the end date; resigned, payments confirmed up to 30 days after the end date; for cause, none after the end date.
- Statuses: earned, approved (finance), paid (payout recorded with bank reference); not-eligible lines explain why. Paid and approved lines are never edited; corrections are linked entries.
- Expected pay date: the 15th of the month after the payment was received. Currency: USD customers in USD, PKR customers in PKR (no FX conversion).
