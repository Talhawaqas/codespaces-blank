# Data model

Status: implemented and automated-tested on the test database (test/sales-portal.test.mjs, 6 groups). Not yet live-tested or released; production release needs the live acceptance tests and the founder's explicit approval.

All records are in the existing `calendar_records` collection (no new collections), `orgId` = Inaya's own company (`SALES_HOME_ORG_ID`, default the Inaya Network company), with a `kind`:

| Kind | Purpose | Key fields |
|---|---|---|
| sp_partner | Partner account | email, name, status, checklist[], agreement{}, termination{}, activatedAt, lastLoginAt |
| sp_material | Sales library item (versioned) | title, category, version, status current/archived, seriesId, required, ackKey |
| sp_ack | Acknowledgement | partnerId, materialId, version, at |
| sp_lead | Lead registration | partnerId, company, website, country, contact*, dupKeys[], status, approvedAt, qualifyingActivityAt, ownerHistory[], disputes[] |
| sp_opp | Opportunity | partnerId, leadId, package, billing, currency, listPrice, stage, stageHistory[], wonAt, customer{orgId,name} |
| sp_task / sp_activity | Follow-ups and activity log | partnerId, leadId/oppId, dueAt, status / type, summary, verified, edits[] |
| sp_support / sp_announce | Support requests, announcements | partnerId, replies[] / acks[] |
| sp_policy | Versioned commission and protection policy | version, policy{rates, protectionDays, ...} |
| sp_ledger | Commission ledger | dedupeKey (unique: pay:<paymentId>, rev:<paymentId>), partnerId, oppId, paymentId, eligibleAmount, months, rate, amount, currency, type, status, relatedId, policyVersion |
| sp_payout | Payout | partnerId, amount, currency, reference, entryIds[], recordedBy |

Sources of truth: identity = Inaya sessions; customer = `orgs` + License Manager `org_subscriptions`; money received = License Manager `license_payment` (billing_requests). One added index: partial unique `dedupeKey` for `sp_ledger`.
