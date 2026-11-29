# Known limitations (first release)

Status: implemented and automated-tested on the test database (test/sales-portal.test.mjs, 6 groups). Not yet live-tested or released; production release needs the live acceptance tests and the founder's explicit approval.

- Sign-in is by email link. A partner who has MFA enrolled through Business OS is sent to the Business OS MFA screen; partners normally have none.
- Commission base is the License Manager payment amount. If a payment ever includes a setup fee or tax, finance must record an adjustment; license payments do not split these today.
- A partial refund is applied by finance as a proportional adjustment; the License Manager records only full reversals.
- The plan and billing cycle used are the customer's licence at sync time.
- Notifications: invitation email only. Lead decisions, reminders and statement-ready emails are shown in the portal, not emailed yet.
- Attachments are not accepted in v1 (links to approved materials instead).
- No CSV export yet; management reports are on-screen.
- Recruitment (written round, scoring, interviews) stays outside the portal, as the SOW requires.
