# Pipeline, tasks and activities (partner guide)

Status: implemented and automated-tested on the test database (test/sales-portal.test.mjs, 6 groups). Not yet live-tested or released; production release needs the live acceptance tests and the founder's explicit approval.

- Pipeline stages: New lead, Contacted, Discovery scheduled, Discovery completed, Demo scheduled, Demo completed, Proposal sent, Negotiation, Won, Lost, Disqualified. Stages are fixed for consistent reporting; every change is kept in the stage history.
- Package (Business or Enterprise), billing (monthly or annual) and currency are chosen at creation; the list price comes from the published price book. Estimated value is not revenue or commission.
- Lost needs a loss reason. Won does not create commission: management links the won deal to the real customer company, and commission follows that company's confirmed payments.
- Tasks: call, email, demo, follow-up, proposal, meeting, other; due date in your time zone; views for overdue, due today and upcoming.
- Activities: record calls, emails, meetings, demos, proposals and notes. Manual entries are labelled manual; edits keep the previous text.
