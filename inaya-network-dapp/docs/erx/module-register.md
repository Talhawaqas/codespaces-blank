# Module coverage register

Made by `scripts/erx-register.mjs` from the navigation, the rules, the API folders, the scheduled jobs and the feature switches. Don't edit it by hand: a test fails when it is out of date.

**Covered: 106 of 106 modules (100%).** 0 blocked. 129 rules, 10 of them shown end to end in the demo company.

- *Covered* means: a rule finds something real in the module's own records, a person (or a limited rule the owner made) approves, one record is made, and the result is checked in the module again. All of it runs in an automated test against a real database.
- A blocked module stays in the total.
- **Every rule is off for every company until an owner turns it on.** ERX is in open beta for the Professional, Business and Enterprise packages.
- *Same for every rule:* a failed action stays in the inbox with its reason; an uncertain one is looked up by its operation number before anything is tried again; a dismissed one stays quiet for a day unless the facts change.

## Modules

| Module | Area | Status | Rules | Belongs to it (APIs, jobs, switches) |
|---|---|---|---|---|
| OS Home | Core | Built and tested | 1 | API: dashboard, dashboard-trends, setup-checklist, trust-health; jobs: business-ops |
| Insights | Core | Built and tested | 1 | API: insights |
| Brief | Core | Built and tested | shows results | API: brief |
| What Changed? | Core | Built and tested | shows results | API: activity-center |
| Secure Chat | Collaboration | Built and tested | 1 | API: chat; switch: FEATURE_SECURE_CHAT |
| Inaya Meet | Collaboration | Built and tested | 1 | switch: FEATURE_MEET |
| Secure Notes | Collaboration | Built and tested | 1 | API: notes; jobs: notes-purge; switch: FEATURE_SECURE_NOTES |
| Admin Dashboard | Trust & Security | Built and tested | 1 | API: admin-dashboard, admin-roles, metrics; jobs: health-report-email |
| Webhooks | Enterprise | Built and tested | 1 | API: webhooks; jobs: org-webhooks |
| Governance | Trust & Security | Built and tested | 1 | API: governance; jobs: governance-lifecycle; switch: FEATURE_DLP, FEATURE_FILE_GOVERNANCE, FEATURE_SMART_CLASSIFICATION |
| Compliance Readiness | Trust & Security | Built and tested | 2 | API: compliance; switch: FEATURE_COMPLIANCE_READINESS |
| Sovereign Gateway | Trust & Security | Built and tested | 1 | API: gateway; switch: FEATURE_SOVEREIGN_GATEWAY |
| Device Protection | Trust & Security | Built and tested | 2 | API: devices, endpoint-backup, pqc; switch: FEATURE_DEVICE_CONTROL, FEATURE_ENDPOINT_BACKUP_V2, FEATURE_PQC |
| Infrastructure | Trust & Security | Built and tested | 1 | API: infrastructure; switch: FEATURE_INFRASTRUCTURE |
| Ransomware Signals | Trust & Security | Built and tested | 2 | switch: FEATURE_RANSOMWARE_SIGNALS |
| Shares | Collaboration | Built and tested | 1 | API: share, shares; jobs: share-expiry; switch: FEATURE_ADVANCED_SHARING, FEATURE_DRM_VIEWER |
| File Requests | Collaboration | Built and tested | 1 | API: file-requests |
| Microsoft 365 and Outlook | Collaboration | Built and tested | 1 | API: office |
| Customer Requests | Collaboration | Built and tested | 2 | API: portal-requests |
| Departments | Operations | Built and tested | 1 | API: departments |
| Projects | Operations | Built and tested | 3 | API: projects |
| Documents | Operations | Built and tested | 7 | API: documents, export-zip, file-locks, file-prefs, uploads; switch: FEATURE_FILE_WORKFLOW_AUTOMATION |
| Tasks | Operations | Built and tested | 2 | API: tasks |
| CRM | Operations | Demo-verified | 6 | API: crm, sales |
| Appointments | Operations | Built and tested | 1 | API: appointments |
| Email Campaigns | Operations | Built and tested | 2 | API: campaigns; jobs: engagement |
| Manage Orders | Operations | Built and tested | 1 | API: ops; jobs: ops; switch: FEATURE_MANAGE_ORDERS |
| Inaya Connect (WhatsApp) | Operations | Built and tested | 1 | API: connect; jobs: connect; switch: FEATURE_INAYA_CONNECT |
| Procurement | Operations | Demo-verified | 5 | API: procurement |
| Inventory | Operations | Demo-verified | 5 | API: inventory, stock; switch: FEATURE_QUALITY_ATP |
| Point of Sale | Operations | Demo-verified | 2 | API: commerce |
| Customer Growth | Operations | Built and tested | 1 | API: growth |
| Online Store | Operations | Demo-verified | 1 | API: online; jobs: online-commerce; switch: FEATURE_COMMERCE |
| Finance | Operations | Demo-verified | 6 | API: finance; jobs: invoices-mark-overdue |
| AI Bookkeeper | Operations | Demo-verified | 3 | jobs: bookkeeper |
| Document Automation | Operations | Built and tested | 3 | API: documents-automation; jobs: document-automation |
| HR | Operations | Demo-verified | 6 | API: hr, training |
| Time & Rota | Operations | Demo-verified | 3 | API: workforce |
| Payroll | Operations | Built and tested | 3 | API: payroll |
| My payslips | Operations | Built and tested | 1 | - |
| Budgets, Assets & Close | Operations | Built and tested | 1 | - |
| Quotes & Contracts | Operations | Built and tested | 1 | - |
| Shipping & Stock Planning | Operations | Built and tested | 1 | - |
| Manufacturing | Operations | Built and tested | 1 | - |
| Quality & Safety | Operations | Built and tested | 2 | - |
| Project Control | Operations | Built and tested | 1 | - |
| Service Contracts & Social | Operations | Built and tested | 1 | - |
| Maintenance, Fleet & Map | Operations | Built and tested | 1 | - |
| Hiring & Performance | Operations | Built and tested | 1 | - |
| Reports & Forms | Operations | Built and tested | 1 | - |
| Privacy & Screening | Trust & Security | Built and tested | 1 | - |
| Inaya Sign | Operations | Built and tested | 1 | API: sign |
| Milestone Escrow | Operations | Built and tested | 1 | API: escrow |
| DePIN Storage | Operations | Built and tested | 1 | API: data-residency-policy |
| Attestations | Operations | Built and tested | 1 | API: attestations |
| Health OS | Industry | Built and tested | 3 | API: health; industry: healthcare |
| Legal OS | Industry | Built and tested | 2 | API: legal; industry: legal |
| Regulated OS | Industry | Built and tested | 3 | API: regulated, regulated-export-packages; industry: regulated |
| Financial OS | Industry | Built and tested | 2 | API: financial, private-capital; industry: financial, private_capital |
| Government OS | Industry | Built and tested | 1 | API: government; switch: FEATURE_GOVERNMENT_SECURITY_PROFILE; industry: government |
| Education OS | Industry | Built and tested | 2 | API: education; industry: education |
| Hospitality OS | Industry | Built and tested | 3 | API: hospitality; industry: hospitality |
| Account Security | Trust & Security | Built and tested | 1 | API: mfa, sign-ins, passkeys, security, step-up |
| Security Score | Trust & Security | Built and tested | 1 | API: security-review |
| Security & Resilience Controls | Trust & Security | Built and tested | 5 | API: continuity-plans, critical-functions, dr-runbooks, ict-assets, incidents, operational-resilience, privileged-sessions, resilience, risk-register, sod-rules, vendor-records |
| Resilience Testing | Trust & Security | Built and tested | 1 | API: resilience-tests; jobs: resilience-tests |
| Approvals | Trust & Security | Built and tested | 4 | API: pending-approvals |
| ERX | Core | Built and tested | shows results | API: actions; jobs: actions; switch: FEATURE_ERX |
| AI Action Requests | Trust & Security | Built and tested | 1 | API: ai-actions; jobs: execute-approved-ai-actions |
| Automations | Operations | Built and tested | 1 | API: workflows; jobs: workflows |
| Customer Support | Operations | Built and tested | 4 | API: support; jobs: support |
| Help & Support | Trust & Security | Built and tested | 1 | - |
| Suggest an improvement | Trust & Security | Built and tested | 1 | API: ideas |
| Document Intelligence | Operations | Built and tested | 1 | API: doc-intelligence |
| Databases | Enterprise | Built and tested | 1 | API: rds |
| AI/ML Studio | Enterprise | Built and tested | 1 | API: ml-studio |
| Identity & Access | Enterprise | Built and tested | 1 | API: sso; jobs: identity |
| Evidence | Trust & Security | Built and tested | 2 | API: business-events |
| What-If Studio | Trust & Security | Built and tested | 1 | API: digital-twin |
| Audit Trail | Trust & Security | Built and tested | 1 | API: audit |
| Compliance Evidence | Trust & Security | Built and tested | 1 | API: evidence-export |
| Cross-Org Trust | Trust & Security | Built and tested | 1 | API: trust-relationships |
| Activity | Trust & Security | Built and tested | 1 | API: activity |
| Integrations | Enterprise | Built and tested | 1 | API: data-quality, integrations |
| API Keys | Enterprise | Built and tested | 1 | API: api-keys |
| Microsoft Power BI | Enterprise | Built and tested | 1 | API: powerbi; switch: FEATURE_POWER_BI |
| Inaya Code | Enterprise | Built and tested | 6 | API: code; switch: FEATURE_INAYA_CODE |
| AI Assistants (ChatGPT, Claude) | Enterprise | Built and tested | 1 | API: ai-gateway; switch: FEATURE_AI_GATEWAY |
| Payroll & Tax Providers | Enterprise | Built and tested | 1 | API: payroll-tax; jobs: payroll-tax-sync; switch: FEATURE_PAYROLL_TAX_PROVIDERS |
| Storage Control Plane | Enterprise | Built and tested | 1 | API: replication, storage; jobs: storage-backup-run; switch: FEATURE_CUSTOMER_MANAGED_KEYS |
| Data Sources | Enterprise | Built and tested | 1 | API: data-sources |
| Sovereign NAS | Enterprise | Built and tested | 1 | API: nas; jobs: nas-watchdog |
| AI Security | Enterprise | Built and tested | 1 | API: ai-security; jobs: ai-security-anomalies |
| SQL Console | Enterprise | Built and tested | 2 | - |
| S3-Compatible Storage | Enterprise | Built and tested | 1 | API: s3-compat; jobs: s3-lifecycle, s3-notifications |
| Executive | Enterprise | Built and tested | 1 | API: board-reports, executive |
| Data Rooms | Enterprise | Built and tested | 1 | API: data-room-templates, data-rooms; switch: FEATURE_DATA_ROOM_V2 |
| Cloud Backup | Enterprise | Built and tested | 1 | API: backup-credentials, backup-schedules; jobs: cloud-backup-run |
| Export & Migration | Enterprise | Built and tested | 1 | API: export-requests, exports, migrations |
| AI Assistant | Settings | Built and tested | 1 | jobs: rag-reingest |
| Billing | Settings | Built and tested | 1 | API: billing, license; jobs: no-plan-reminders, licenses |
| Settings | Settings | Built and tested | 2 | API: features, invite, members, settings |
| Import data | Settings | Built and tested | 1 | API: imports |
| Switch to Inaya | Settings | Built and tested | 1 | API: switchover |
| Customization Studio | Settings | Built and tested | 2 | API: branding, customization |
| Appearance | Settings | Built and tested | 1 | - |

## Rules a company makes itself

For 41 kinds of records in 29 modules: up to four conditions on the record's fields (the company's own Studio fields included), then a task, a message, an email to the address on the record, a What-If check or one of the company's automations. Every kind of record is run through in erx-own.test.mjs. They aren't counted in the coverage above.

| Module | Records |
|---|---|
| Webhooks | messages to other systems |
| Shares | shared links |
| Customer Requests | customer requests |
| Projects | projects |
| Documents | documents |
| Tasks | tasks |
| CRM | customers and leads, deals, customer orders |
| Appointments | appointments |
| Email Campaigns | campaigns |
| Manage Orders | work and repair orders |
| Procurement | purchase requests, purchase orders, suppliers |
| Inventory | products, stock at a branch, production orders |
| Point of Sale | shop sales |
| Finance | invoices, expenses, payments |
| Document Automation | generated documents |
| HR | employees, leave requests, onboarding steps |
| Inaya Sign | signature requests |
| Health OS | visits |
| Legal OS | matters, contracts |
| Regulated OS | compliance findings |
| Financial OS | investment deals |
| Government OS | cases |
| Education OS | fee invoices, admission applications |
| Hospitality OS | bookings |
| Automations | automation runs |
| Customer Support | support tickets |
| What-If Studio | what-if results |
| API Keys | api keys |
| Export & Migration | export requests |

## Blocked

| Module | What is missing | Next step |
|---|---|---|

## Outside services

Tracked apart from module coverage. The rules read results these services leave in Inaya.

| Service | Modules | Used for | How far it was tested |
|---|---|---|---|
| Bank feeds and statement files | AI Bookkeeper, Finance | Bank lines to match | Imported statement files (real importer). A live bank feed wasn't used. |
| Payment providers (Stripe, manual transfer) | Billing, Finance, Online Store | Package and customer payments | Stored payment records only. No payment was made. |
| Email delivery | Email Campaigns, Customer Support, CRM | Campaigns, replies | The draft is made; nothing was sent. |
| WhatsApp Business | Inaya Connect (WhatsApp) | Customer chats and orders | Stored conversations only. |
| Microsoft 365, Google and Outlook calendars | Microsoft 365 and Outlook, Appointments, Inaya Meet | Connected accounts | Stored connection status only. |
| Identity providers (Microsoft, Google, Okta, AD/LDAP) | Identity & Access | Joiners and leavers | Stored run results only. |
| Payroll and tax providers | Payroll & Tax Providers | Pay and tax records | Stored mismatches only. |
| Cloud storage and databases (AWS, Azure, Google, NAS devices) | Cloud Backup, Storage Control Plane, Sovereign NAS, Databases, Data Sources, SQL Console, S3-Compatible Storage, Infrastructure | Backups, databases | Stored run results only. |
| Power BI, ChatGPT and Claude | Microsoft Power BI, AI Assistants (ChatGPT, Claude) | Connections people approve | Stored connections only. |
| Storage network nodes | DePIN Storage | Company storage nodes | Stored heartbeats only. |
| Code storage | Inaya Code | Private code projects | Access codes, events and dates. ERX never reads code, names or logs, which stay encrypted. |
| AI model | AI Assistant, AI Action Requests, AI Security, ERX | Optional wording of an explanation | With a stand-in model, and with the model off: every decision works without it. |

## Shared parts

Used by every module, with no screen of their own: app-handoff, create, demo-reset, erp, guide, guided-tasks, login, logout, notifications, notify, search, session. They take part through the module that calls them.

Scheduled jobs of the storage network and wallet app, outside Inaya Business OS: /api/cron/ha-gateway, /api/nodes/settlements/release, /api/cron/watcher-backup, /api/security/cron/checkpoint-reputation, /api/cron/db-backup, /api/bridge/cron/index-events, /api/bridge/cron/relay-messages, /api/interop/wtt/relay, /api/backup/cron/check-pins, /api/backup/cron/verify-integrity, /api/backup/cron/recover, /api/cron/nodes-snapshot, /api/cron/proof-spotcheck, /api/cron/founders-journey, /api/cron/uptime, /api/cron/airdrop-ledger.

## Core

### OS Home

**Company setup that isn't finished** (`home.setup_unfinished`) - Built and tested

- Finds setup steps that are still open, so invoices and reports are right from the start.
- **When:** Steps open after the chosen number of days. **Does:** Open a task (makes one task). No setting is changed.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** Every step is done or marked as not needed. Checked again after 336 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Insights

**Month with much lower sales** (`insights.sales_drop`) - Built and tested

- Compares the last full month with the month before and asks someone to find out why sales fell.
- **When:** Invoiced sales fell by the chosen percentage. **Does:** Open a task (makes one task). No price, order or customer is changed.
- **Owner:** Owner or admin. **Seen by:** owner, admin, finance manager. **Approved by:** owner, admin, finance manager; or by a limited rule the company owner made.
- **Solved when:** Someone wrote down the reason and closed the task. A person confirms it. Checked again after 8760 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Brief

- **When:** A person opens the Brief
- **What it shows:** Counts decisions that wait and results that were checked in the records
- **Does:** Shows them with a link to the same action
- **Checked by:** The figures are the ones in ERX, for this person only
- **If it fails:** The Brief still opens; the action lines are left out
- **Tests:** erx-register.test.mjs, erx-engine.test.mjs

### What Changed?

- **When:** A person opens What Changed?
- **What it shows:** Results checked in the records in the chosen period
- **Does:** Shows them in their own section, with a link to the same action
- **Checked by:** The figures are the ones in ERX, for this person only
- **If it fails:** The page still opens; the section is left out
- **Tests:** erx-register.test.mjs, erx-engine.test.mjs

### ERX

- **When:** The regular check, or a person presses Check now
- **What it shows:** Every rule below
- **Does:** Shows, approves, dismisses, pauses and stops actions
- **Checked by:** One record per approved action, checked afterwards
- **If it fails:** Failed and uncertain results stay in the list until a person has looked at them
- **Tests:** erx-register.test.mjs, erx-engine.test.mjs

Outside services: AI model.

## Collaboration

### Secure Chat

**Contact request you haven't answered** (`chat.contact_request`) - Built and tested

- Someone asked to chat with you and is still waiting. Only you see this.
- **When:** Waiting for the chosen number of days. **Does:** Open a task (makes one task, private). The request isn't answered for you.
- **Owner:** The person who was asked. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** You accept or decline. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-people.test.mjs

### Inaya Meet

Outside services: Microsoft 365, Google and Outlook calendars.

**Meeting that never started** (`meet.not_held`) - Built and tested

- A meeting you planned came and went without starting. Only you see this.
- **When:** Planned time passed, meeting never opened. **Does:** Open a task (makes one task, private). Nobody is invited again.
- **Owner:** The host. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** The meeting is held or ended, or you say it's settled. The record shows it, or a person confirms it. Checked again after 336 hours if it isn't.
- **Tests:** erx-modules-people.test.mjs

### Secure Notes

**Shared note that needs a new key** (`notes.new_key`) - Built and tested

- When someone leaves a shared note, it gets a new key the next time its owner opens it. This reminds only the owner. Note titles are encrypted, so Inaya can't show them.
- **When:** Someone left, the owner hasn't opened the note since. **Does:** Open a task (makes one task, private). Inaya can't open or change the note: only your device can.
- **Owner:** The note's owner. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** The note has a new key. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-people.test.mjs

### Shares

**Link left open by someone who has gone** (`shares.leaver_link`) - Built and tested

- Finds links that still open a file although the person who made them is no longer in the company.
- **When:** Active link, its maker isn't an active member. **Does:** Open a task (makes one task, private). No link is switched off by itself.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The link is switched off, or it runs out. Checked again after 72 hours if it isn't.
- **Tests:** erx-demo.test.mjs, erx-modules-docs.test.mjs, erx-more.test.mjs

### File Requests

**Files received and not used yet** (`files.not_collected`) - Built and tested

- When a file request is full or has ended with files in it, the person who asked gets one task to check them and save them as documents.
- **When:** Request full or ended, files received. **Does:** Open a task (makes one task, private). The files stay where they are.
- **Owner:** The person who asked for the files. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** The person confirms the files are saved or not needed. A person confirms it. Checked again after 8760 hours if it isn't.
- **Tests:** erx-modules-docs.test.mjs

### Microsoft 365 and Outlook

Outside services: Microsoft 365, Google and Outlook calendars.

**Office edit that never came back** (`office.not_saved`) - Built and tested

- You opened a file in Word, Excel or PowerPoint and no new version arrived. Only you see this.
- **When:** Editing time ran out without a saved version. **Does:** Open a task (makes one task, private). The file in Inaya isn't changed.
- **Owner:** The person who edited. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** A new version is saved, or you say there was nothing to save. The record shows it, or a person confirms it. Checked again after 720 hours if it isn't.
- **Tests:** erx-modules-people.test.mjs

### Customer Requests

**Customer request past its date** (`portal.request_late`) - Built and tested

- Finds requests to customers that are past their date and not complete.
- **When:** Due date passed, items still missing. **Does:** Open a task (makes one task). The customer isn't contacted.
- **Owner:** The person who sent the request. **Seen by:** owner, admin, help desk admin. **Approved by:** owner, admin, help desk admin; or by a limited rule the company owner made.
- **Solved when:** The customer completes it, or it gets cancelled. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-sales.test.mjs, erx-more.test.mjs

**Customer sent everything, nobody checked it** (`portal.request_done`) - Built and tested

- When a customer finishes a request, the person who asked gets one task to check the answer and use it.
- **When:** Request completed by the customer. **Does:** Open a task (makes one task). The answer isn't changed.
- **Owner:** The person who sent the request. **Seen by:** owner, admin, help desk admin. **Approved by:** owner, admin, help desk admin; or by a limited rule the company owner made.
- **Solved when:** The person confirms they checked it. A person confirms it. Checked again after 8760 hours if it isn't.
- **Tests:** erx-modules-sales.test.mjs

## Trust & Security

### Admin Dashboard

**Invitation nobody accepted** (`admin.old_invite`) - Built and tested

- Finds invitations that have waited too long: the person may need a new link, or shouldn't join any more.
- **When:** Not accepted for the chosen number of days. **Does:** Open a task (makes one task). No new invitation is sent.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The person joined, or the invitation is withdrawn. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

### Governance

**Blocked file action waiting for a decision** (`governance.release_waiting`) - Built and tested

- A data protection rule stopped someone and asked an administrator. This finds requests nobody has answered.
- **When:** Waiting for the chosen number of days. **Does:** Open a task (makes one task, private). The file stays blocked until an administrator decides.
- **Owner:** Governance or security administrator. **Seen by:** owner, admin, security admin, data governance admin. **Approved by:** owner, admin, security admin, data governance admin; or by a limited rule the company owner made.
- **Solved when:** The request is approved or refused. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

### Compliance Readiness

**Accepted gap that runs out** (`compliance.exception_ending`) - Built and tested

- An accepted gap always has an end date. This finds the ones that end soon or have ended.
- **When:** End date close or past. **Does:** Open a task (makes one task, private). No control changes its status.
- **Owner:** Compliance manager. **Seen by:** owner, admin, compliance admin. **Approved by:** owner, admin, compliance admin; or by a limited rule the company owner made.
- **Solved when:** The gap is closed, or accepted again with a new date. Checked again after 72 hours if it isn't.
- **Needs:** FEATURE_COMPLIANCE_READINESS.
- **Tests:** erx-modules-industry.test.mjs

- **Evidence that is no longer valid** (`compliance.evidence_ending`): see Compliance Evidence.

### Sovereign Gateway

**Gateway that went quiet** (`gateway.silent`) - Built and tested

- Finds gateways that haven't reported for a while, so file access at that site may be down.
- **When:** No report for the chosen number of hours. **Does:** Open a task (makes one task). The gateway isn't restarted from here.
- **Owner:** Gateway administrator. **Seen by:** owner, admin, security admin, integration admin, storage admin. **Approved by:** owner, admin, security admin, integration admin, storage admin; or by a limited rule the company owner made.
- **Solved when:** The gateway reports again, or it is removed. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

### Device Protection

**Computer that isn't being backed up** (`devices.backup_failing`) - Built and tested

- Finds computers whose backup keeps failing or is far too late.
- **When:** Last run failed, or no good run for three schedule periods. **Does:** Open a task (makes one task). Nothing on the computer is changed.
- **Owner:** The computer's user. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** A backup finishes, or the backup is paused or removed. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

**Restore waiting for a second person** (`devices.restore_waiting`) - Built and tested

- After a suspected attack, a restore needs a second administrator. This finds restores nobody has decided.
- **When:** Waiting for the chosen number of hours. **Does:** Open a task (makes one task, private). No file is restored from here.
- **Owner:** Storage administrator. **Seen by:** owner, admin, storage admin. **Approved by:** owner, admin, storage admin; or by a limited rule the company owner made.
- **Solved when:** The restore is approved or refused. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

### Infrastructure

Outside services: Cloud storage and databases (AWS, Azure, Google, NAS devices).

**Server that stopped answering** (`infrastructure.node_silent`) - Built and tested

- Finds your own servers that stopped reporting.
- **When:** No heartbeat for the chosen number of minutes. **Does:** Open a task (makes one task). Nothing is restarted or moved.
- **Owner:** Infrastructure manager. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The server reports again, or it is removed. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

### Ransomware Signals

**Attack warning nobody has handled** (`ransomware.open_warning`) - Built and tested

- Finds open warnings about files being changed, deleted or encrypted in bulk.
- **When:** Warning is still open. **Does:** Open a task (makes one task, private). No access is blocked or given back here.
- **Owner:** Security administrator. **Seen by:** owner, admin, security admin. **Approved by:** owner, admin, security admin; or by a limited rule the company owner made.
- **Solved when:** A security administrator confirmed it, dismissed it or took it on. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

- **Many records deleted in one day** (`activity.many_deleted`): see Activity.

### Privacy & Screening

**Privacy request with a legal deadline** (`erp.privacy_due`) - Built and tested

- Finds people who asked for their data, or asked to be deleted, and whose legal deadline is near.
- **When:** The deadline is within the chosen number of days. **Does:** Open a task (makes one task, private). No data is sent or deleted from here.
- **Owner:** Privacy or compliance. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The request is finished or refused with a reason. Checked again after 24 hours if it isn't.
- **Tests:** erx-modules-erp.test.mjs

### Account Security

**Admin sign-in without a second step** (`security.second_step`) - Built and tested

- Reminds owners and admins who sign in with one step only. Each person sees only their own.
- **When:** Admin powers, no second step. **Does:** Open a task (makes one task, private). Nothing changes on the account, and nobody else is told.
- **Owner:** Each owner or admin, for their own sign-in. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** A second step is switched on. Checked again after 2160 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

### Security Score

- **Admin sign-in without a second step** (`security.second_step`): see Account Security.

### Security & Resilience Controls

- **Attack warning nobody has handled** (`ransomware.open_warning`): see Ransomware Signals.

**Special access that needs a review** (`resilience.access_review`) - Built and tested

- Emergency or temporary access must be reviewed by someone else afterwards. This finds reviews that are missing.
- **When:** Access was used and nobody has reviewed it. **Does:** Open a task (makes one task, private). No access is given, extended or taken away.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** A second person has recorded the review. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

**Emergency plan that is due for a test** (`resilience.plan_test`) - Built and tested

- Finds business continuity plans that were never tested, or whose last test is too old.
- **When:** Test date passed. **Does:** Open a task (makes one task). The plan isn't changed.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** A new test is recorded. Checked again after 720 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

**Recovery test that must be repeated** (`resilience.recovery_retest`) - Built and tested

- Finds recovery plans whose latest test failed or asked for a repeat.
- **When:** Latest test failed or needs a retest. **Does:** Open a task (makes one task). Nothing is restored or switched over.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** A newer test passes. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

- **Recovery goal that was missed** (`resilience.goal_missed`): see Resilience Testing.

### Resilience Testing

**Recovery goal that was missed** (`resilience.goal_missed`) - Built and tested

- Finds recovery goals whose latest automatic test failed: your data may not come back as fast as you planned.
- **When:** Latest test failed. **Does:** Open a task (makes one task). The goal isn't changed.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** A newer test passes, or the goal is paused. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

### Approvals

- **Leave request waiting for an answer** (`hr.leave_waiting`): see HR.

- **Generated document waiting for approval** (`docauto.approval`): see Document Automation.

**Document waiting for approval** (`approvals.document_waiting`) - Built and tested

- Finds documents that were sent for approval and nobody has decided.
- **When:** Waiting for the chosen number of days. **Does:** Open a task (makes one task, private). Nothing is approved or rejected.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The document is approved or rejected. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

- **Assistant request about to run out** (`ai.request_waiting`): see AI Action Requests.

### AI Action Requests

Outside services: AI model.

**Assistant request about to run out** (`ai.request_waiting`) - Built and tested

- The assistant can only propose. This finds proposals that will run out before anyone has looked at them.
- **When:** Proposal ends within the chosen number of days. **Does:** Open a task (makes one task). The proposal isn't approved.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** Someone approved or rejected the proposal. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

### Help & Support

**Inaya support is waiting for you** (`help.reply_needed`) - Built and tested

- When Inaya's support team answered your question and needs something from you, you get one reminder. Only you see it.
- **When:** Your ticket waits for your answer. **Does:** Open a task (makes one task, private). Nothing is sent to support.
- **Owner:** The person who asked for help. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** You answered, or the ticket is closed. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

### Suggest an improvement

**An idea of yours is ready to try** (`ideas.ready`) - Built and tested

- When Inaya builds something you suggested, you get one task to try it.
- **When:** Your idea is marked as shipped. **Does:** Open a task (makes one task, private). Nothing is switched on for you.
- **Owner:** The person who sent the idea. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** You tried it. A person confirms it. Checked again after 8760 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

### Evidence

**Official document without its proof** (`evidence.not_recorded`) - Built and tested

- Every official document gets a proof record. This finds documents where that step kept failing.
- **When:** Proof not recorded for the chosen number of hours. **Does:** Open a task (makes one task). The document itself isn't changed.
- **Owner:** The person who made the document. **Seen by:** any member the record is about or open to. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The proof is recorded, or the document is cancelled. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

- **Audit trail that doesn't add up** (`audit.chain_broken`): see Audit Trail.

### What-If Studio

**Risk you found and haven't planned for** (`whatif.follow_up`) - Built and tested

- When a What-If scenario shows that real records would be hit, the person who ran it gets one task to write down what to do about it.
- **When:** Scenario found an impact. **Does:** Open a task (makes one task, private). Nothing in the scenario is carried out.
- **Owner:** The person who ran the scenario. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** You confirm that there is a plan. A person confirms it. Checked again after 4320 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

### Audit Trail

**Audit trail that doesn't add up** (`audit.chain_broken`) - Built and tested

- Checks the newest entries of the audit trail. If an entry was changed or removed outside Inaya, an owner must look into it.
- **When:** An entry doesn't match its seal. **Does:** Open a task (makes one task, private). The audit trail isn't changed.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** An owner confirms what happened. A person confirms it. Checked again after 8760 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

### Compliance Evidence

**Evidence that is no longer valid** (`compliance.evidence_ending`) - Built and tested

- Finds approved evidence that ends soon with nothing newer for the same control.
- **When:** Valid-until date close or past, no newer evidence. **Does:** Open a task (makes one task, private). No evidence is added or approved.
- **Owner:** Compliance manager. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** Newer evidence is approved. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-industry.test.mjs

### Cross-Org Trust

**Partner link that needs a decision** (`trust.decision`) - Built and tested

- Finds partner companies waiting for your answer, and active links that end soon.
- **When:** Unanswered proposal, or the end date is close. **Does:** Open a task (makes one task, private). No access is given to the partner.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The proposal is answered, or the link is renewed, ended or has run out. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

### Activity

**Many records deleted in one day** (`activity.many_deleted`) - Built and tested

- Finds days on which one person deleted unusually many records, so someone can ask whether it was meant.
- **When:** More deletions in one day than the limit. **Does:** Open a task (makes one task, private). Nothing is restored and nobody is blocked.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** Someone confirms it was meant, or the records are restored. A person confirms it. Checked again after 8760 hours if it isn't.
- **Tests:** erx-modules-trust.test.mjs

## Enterprise

### Webhooks

**Messages another system never got** (`webhooks.undelivered`) - Built and tested

- Finds connections where messages to another system were given up after several tries.
- **When:** Messages given up in the last days. **Does:** Open a task (makes one task). No message is sent again.
- **Owner:** Owner or admin. **Seen by:** owner, admin, integration admin. **Approved by:** owner, admin, integration admin; or by a limited rule the company owner made.
- **Solved when:** The messages have arrived, or someone confirms it is solved. The record shows it, or a person confirms it. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs, erx-more.test.mjs

### Databases

Outside services: Cloud storage and databases (AWS, Azure, Google, NAS devices).

**Database that isn't ready** (`databases.not_ready`) - Built and tested

- Finds managed databases that failed or never finished starting.
- **When:** Not running after the chosen number of hours. **Does:** Open a task (makes one task). No database is changed.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The database is running, or removed. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### AI/ML Studio

**Data check that fails** (`mlstudio.quality_failed`) - Built and tested

- Finds data checks whose last run found bad rows, before a model learns from them.
- **When:** Last run failed. **Does:** Open a task (makes one task). No data or model is changed.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The next run passes. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Identity & Access

Outside services: Identity providers (Microsoft, Google, Okta, AD/LDAP).

**Staff access change that didn't finish** (`identity.sync_failed`) - Built and tested

- Finds access changes for joining or leaving staff that failed part of the way.
- **When:** Failed, no later success for the person. **Does:** Open a task (makes one task, private). No access is given or taken away.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** A later run for this person finishes. The record shows it, or a person confirms it. Checked again after 24 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Integrations

**Connected app that stopped working** (`integrations.sync_failed`) - Built and tested

- Finds connected apps whose last sync failed.
- **When:** Last sync failed. **Does:** Open a task (makes one task). No data is synced and no password is changed.
- **Owner:** Owner or admin. **Seen by:** owner, admin, integration admin. **Approved by:** owner, admin, integration admin; or by a limited rule the company owner made.
- **Solved when:** The next sync works. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### API Keys

**API key that ends soon or isn't used** (`apikeys.review`) - Built and tested

- Finds keys that end soon (the other system will stop) and keys nobody uses (a risk).
- **When:** End date close, or unused. **Does:** Open a task (makes one task, private). No key is made or removed.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The key is replaced or removed. Checked again after 336 hours if it isn't.
- **Needs:** package: apiAccess.
- **Tests:** erx-modules-enterprise.test.mjs, erx-more.test.mjs

### Microsoft Power BI

Outside services: Power BI, ChatGPT and Claude.

**Power BI connection nobody uses** (`powerbi.unused`) - Built and tested

- Finds Power BI connections of people who left or stopped using them.
- **When:** Person has left, or not used for the chosen number of days. **Does:** Open a task (makes one task, private). No connection is removed.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The connection is removed, or used again. Checked again after 336 hours if it isn't.
- **Needs:** FEATURE_POWER_BI.
- **Tests:** erx-modules-enterprise.test.mjs, erx-more.test.mjs

### Inaya Code

Outside services: Code storage.

**Your code access ends soon** (`code.token_ending`) - Built and tested

- Tells people a few days before their code token stops working.
- **When:** End date close, no newer token. **Does:** Open a task (makes one task, private). No token is made for you.
- **Owner:** The person who made the token. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** A newer token exists. Checked again after 72 hours if it isn't.
- **Needs:** package: inayaCode, FEATURE_INAYA_CODE.
- **Tests:** erx-modules-enterprise.test.mjs

**A build or deployment failed** (`code.build_failed`) - Built and tested

- Makes sure somebody looks at a failed build, test, scan or deployment in Inaya Code.
- **When:** The last try of a task failed. **Does:** Open a task (makes one task, private). Nothing is built or deployed again.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The same task passed. Checked again after 72 hours if it isn't.
- **Needs:** package: inayaCode, FEATURE_INAYA_CODE.
- **Tests:** erx-modules-code.test.mjs

**A deployment waits for a yes or no** (`code.release_waiting`) - Built and tested

- Reminds an owner or admin of a deployment in Inaya Code that nobody has decided about.
- **When:** Asked for some hours ago, still no decision. **Does:** Open a task (makes one task, private). ERX can't approve a deployment. That happens in Inaya Code only.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** Somebody said yes or no. Checked again after 72 hours if it isn't.
- **Needs:** package: inayaCode, FEATURE_INAYA_CODE.
- **Tests:** erx-modules-code.test.mjs

**A project milestone is late** (`code.milestone_overdue`) - Built and tested

- Points out milestones of code projects whose date has passed.
- **When:** Date passed, not marked as reached. **Does:** Open a task (makes one task, private). The date isn't moved.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The milestone is marked as reached, or has a new date. Checked again after 72 hours if it isn't.
- **Needs:** package: inayaCode, FEATURE_INAYA_CODE.
- **Tests:** erx-modules-code.test.mjs

**A security review isn't finished** (`code.security_review`) - Built and tested

- Reminds the person who planned a security review of a code project before its date, and after it.
- **When:** Date close or passed, not marked as done. **Does:** Open a task (makes one task, private). Nothing is reviewed for you.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The review is marked as done, or has a new date. Checked again after 72 hours if it isn't.
- **Needs:** package: inayaCode, FEATURE_INAYA_CODE.
- **Tests:** erx-modules-code.test.mjs

**A reached milestone can be invoiced** (`code.milestone_invoice`) - Built and tested

- Prepares an invoice draft when a milestone with a customer and an amount is reached.
- **When:** Milestone marked as reached, no invoice for it yet. **Does:** Make the invoice draft (makes one invoice draft, private).
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin.
- **Solved when:** The draft is in Finance. Checked again after 72 hours if it isn't.
- **Needs:** package: inayaCode, FEATURE_INAYA_CODE.
- **Tests:** erx-modules-code.test.mjs

### AI Assistants (ChatGPT, Claude)

Outside services: Power BI, ChatGPT and Claude.

**AI assistant connection nobody uses** (`assistants.unused`) - Built and tested

- Finds outside AI assistants (such as ChatGPT or Claude) still connected for people who left or stopped using them.
- **When:** Person has left, or not used for the chosen number of days. **Does:** Open a task (makes one task, private). No connection is removed.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The connection is removed, or used again. Checked again after 336 hours if it isn't.
- **Needs:** package: aiGateway.
- **Tests:** erx-modules-enterprise.test.mjs, erx-more.test.mjs

### Payroll & Tax Providers

Outside services: Payroll and tax providers.

**Payroll provider record that doesn't match** (`payrolltax.exception`) - Built and tested

- Finds records from your payroll or tax provider that don't match Inaya. Pay amounts are never shown.
- **When:** Still open after the chosen number of days. **Does:** Open a task (makes one task, private). No pay run, employee or tax figure is changed.
- **Owner:** Owner or admin. **Seen by:** owner, admin, HR manager, finance manager. **Approved by:** owner, admin, HR manager, finance manager; or by a limited rule the company owner made.
- **Solved when:** The record is matched. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Storage Control Plane

Outside services: Cloud storage and databases (AWS, Azure, Google, NAS devices).

**Backup plan that isn't working** (`storageplane.plan_behind`) - Built and tested

- Finds backup plans that fail or miss their time.
- **When:** Failed, or missed three times. **Does:** Open a task (makes one task). No backup is started.
- **Owner:** Owner or admin. **Seen by:** owner, admin, storage manager. **Approved by:** owner, admin, storage manager; or by a limited rule the company owner made.
- **Solved when:** The next backup works. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Data Sources

Outside services: Cloud storage and databases (AWS, Azure, Google, NAS devices).

**Data source that can't be reached** (`datasources.down`) - Built and tested

- Finds connected databases that refuse the sign-in or don't answer.
- **When:** Last check failed. **Does:** Open a task (makes one task). No password is changed and no data is read.
- **Owner:** Owner or admin. **Seen by:** owner, admin, data source manager, data source staff. **Approved by:** owner, admin, data source manager; or by a limited rule the company owner made.
- **Solved when:** The check works again. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Sovereign NAS

Outside services: Cloud storage and databases (AWS, Azure, Google, NAS devices).

**Shared folder you may not get back** (`nas.not_recoverable`) - Built and tested

- Finds shared folders with no recent backup, or with a backup nobody has ever tested.
- **When:** Backup too old, or never tested. **Does:** Open a task (makes one task). No backup or restore is started.
- **Owner:** Owner or admin. **Seen by:** owner, admin, NAS manager. **Approved by:** owner, admin, NAS manager; or by a limited rule the company owner made.
- **Solved when:** A recent backup exists and a test restore worked. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### AI Security

Outside services: AI model.

**Blocked AI request to look at** (`aisecurity.blocked`) - Built and tested

- Finds people whose AI requests were blocked for a serious reason. What they typed isn't shown here.
- **When:** Serious requests blocked on one day. **Does:** Open a task (makes one task, private). Nobody loses access.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** A person has looked at it and closed the task. A person confirms it. Checked again after 8760 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### SQL Console

Outside services: Cloud storage and databases (AWS, Azure, Google, NAS devices).

- **Data source that can't be reached** (`datasources.down`): see Data Sources.

**Same query fails again and again** (`sql.query_failing`) - Built and tested

- Finds a query that keeps failing for the same person. The query text isn't shown here.
- **When:** Failed several times, never worked since. **Does:** Open a task (makes one task). No query is run.
- **Owner:** Owner or admin. **Seen by:** owner, admin, data source manager, data source staff. **Approved by:** owner, admin, data source manager; or by a limited rule the company owner made.
- **Solved when:** The query works, or someone confirms it is solved. The record shows it, or a person confirms it. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### S3-Compatible Storage

Outside services: Cloud storage and databases (AWS, Azure, Google, NAS devices).

**Storage key that is too old** (`s3.key_old`) - Built and tested

- Finds storage keys that were never changed for a long time.
- **When:** Older than the chosen number of days. **Does:** Open a task (makes one task, private). No key is made or removed.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The old key is removed. Checked again after 336 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Executive

**Board report that was never finished** (`executive.report_draft`) - Built and tested

- Finds board reports that stay a draft.
- **When:** Still a draft after the chosen number of days. **Does:** Open a task (makes one task, private). The report isn't published.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The report is published. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Data Rooms

**Visitor question without an answer** (`dataroom.question`) - Built and tested

- Finds questions that investors, buyers or auditors asked in a data room and nobody has answered.
- **When:** Waiting for the chosen number of days. **Does:** Open a task (makes one task, private). Nobody answers for you.
- **Owner:** The room's manager. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The question is answered, or the room is closed. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-docs.test.mjs

### Cloud Backup

Outside services: Cloud storage and databases (AWS, Azure, Google, NAS devices).

**Cloud backup that isn't working** (`cloudbackup.failing`) - Built and tested

- Finds cloud backups that fail or miss their time.
- **When:** Failed, or missed three times. **Does:** Open a task (makes one task). No backup is started.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The next backup works. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Export & Migration

**Data export waiting for a decision** (`exports.request_waiting`) - Built and tested

- Finds requests to export company data that nobody has decided. Nobody decides about their own.
- **When:** Waiting for the chosen number of days. **Does:** Open a task (makes one task, private). No data leaves the company.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The request is approved or refused. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

## Operations

### Departments

**Department without a manager** (`departments.no_manager`) - Built and tested

- Department managers approve and look after their team's records. This finds departments with people and no manager.
- **When:** Enough people, no manager. **Does:** Open a task (makes one task). Nobody's role is changed: that stays your decision.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** Someone is named manager of the department. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-people.test.mjs

### Projects

- **Task nobody finished** (`tasks.overdue`): see Tasks.

**Project standing still** (`projects.stalled`) - Built and tested

- Finds projects with open tasks where nothing has changed for a while.
- **When:** Open tasks, none changed for the chosen number of days. **Does:** Open a task (makes one task). The project and its tasks aren't changed.
- **Owner:** The person who started the project. **Seen by:** any member the record is about or open to. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** A task in the project moves, or its open tasks are closed. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-people.test.mjs

- **Hours waiting for approval** (`erp.hours_waiting`): see Project Control.

### Documents

- **Office edit that never came back** (`office.not_saved`): see Microsoft 365 and Outlook.

**Document due for review** (`documents.review_date`) - Built and tested

- Give a document a "Next review date" in its details. Shortly before, its owner gets one task to read it again and set the next date.
- **When:** Next review date is close or past. **Does:** Open a task (makes one task, private). The document isn't opened or changed.
- **Owner:** The document's owner. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** The document has a new review date, a newer version or is archived. Checked again after 336 hours if it isn't.
- **Tests:** erx-modules-docs.test.mjs

- **Link left open by someone who has gone** (`shares.leaver_link`): see Shares.

- **Files received and not used yet** (`files.not_collected`): see File Requests.

- **Signature that may come too late** (`sign.expiring`): see Inaya Sign.

- **Blocked file action waiting for a decision** (`governance.release_waiting`): see Governance.

- **Document waiting for approval** (`approvals.document_waiting`): see Approvals.

### Tasks

**Task nobody finished** (`tasks.overdue`) - Built and tested

- When a task is well past its date, the department manager gets one task to decide: a new date, another person, or close it.
- **When:** Due date passed by the chosen number of days. **Does:** Open a task (makes one task). The late task itself isn't changed.
- **Owner:** Department manager. **Seen by:** owner, admin, department manager. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The task is finished, closed or gets a new date. Checked again after 72 hours if it isn't.
- **Tests:** erx-levels.test.mjs, erx-modules-people.test.mjs, erx-pilot.test.mjs

- **Project standing still** (`projects.stalled`): see Projects.

### CRM

Outside services: Email delivery.

- **Paid online order to the branch that ships it** (`online.fulfillment`): see Online Store.

**Customer order due and not shipped** (`crm.order_due`) - Demo-verified

- Finds confirmed customer orders whose delivery date is close or past and that haven't left the branch.
- **When:** Delivery date within the chosen days, order not dispatched. **Does:** Start the order (makes one customer order). The promised date isn't changed.
- **Owner:** The person who took the order. **Seen by:** any member the record is about or open to. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The order is dispatched or collected. Checked again after 72 hours if it isn't.
- **Needs:** package: inventory.
- **Tests:** erx-demo.test.mjs, erx-levels.test.mjs, erx-modules-sales.test.mjs

**Customer order nobody has started** (`crm.order_waiting`) - Built and tested

- Finds customer orders that are still a draft, chooses the branch that has everything, and reserves and starts them after your approval.
- **When:** Draft order, nothing done for the chosen time. **Does:** Start the order (makes one customer order). The price and the customer aren't changed.
- **Owner:** The person who took the order. **Seen by:** any member the record is about or open to. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The order is confirmed or cancelled. Checked again after 72 hours if it isn't.
- **Needs:** package: inventory.
- **Tests:** erx-work.test.mjs

**Open deal nobody has touched** (`crm.quiet_deal`) - Built and tested

- Finds open deals with no change and no logged call, meeting or email for a while.
- **When:** No activity for the chosen number of days. **Does:** Open a task (makes one task). The deal isn't changed and nobody is contacted.
- **Owner:** The deal's owner. **Seen by:** any member the record is about or open to. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** A call, meeting or email is logged, or the deal is won or lost. Checked again after 72 hours if it isn't.
- **Tests:** erx-demo.test.mjs, erx-modules-sales.test.mjs, erx-more.test.mjs

- **Cancelled appointment to a new date** (`appointments.reschedule`): see Appointments.

- **Service contract that is about to end** (`erp.service_ending`): see Service Contracts & Social.

### Appointments

Outside services: Microsoft 365, Google and Outlook calendars.

**Cancelled appointment to a new date** (`appointments.reschedule`) - Built and tested

- When a booking is cancelled and the customer has no new date, the person who was booked gets one task to offer another time.
- **When:** Booking cancelled, no new booking for that customer. **Does:** Open a task (makes one task). No message is sent to the customer.
- **Owner:** The person who was booked. **Seen by:** any member the record is about or open to. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The customer has a new booking, or the person confirms none is needed. The record shows it, or a person confirms it. Checked again after 336 hours if it isn't.
- **Tests:** erx-modules-sales.test.mjs, erx-more.test.mjs

### Email Campaigns

Outside services: Email delivery.

**Campaign waiting for approval** (`campaigns.waiting`) - Built and tested

- Finds campaigns that were submitted and that no approver has looked at.
- **When:** Waiting for approval longer than the chosen hours. **Does:** Open a task (makes one task). The campaign isn't approved or sent by this.
- **Owner:** Campaign approver. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** An approver approves it or sends it back. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-sales.test.mjs

- **Customers slipping away to a prepared message** (`growth.win_back`): see Customer Growth.

### Manage Orders

**Work or repair order past its date** (`ops.overdue_job`) - Built and tested

- Finds open work orders and repairs whose promised date has passed.
- **When:** Due date passed, job not finished. **Does:** Open a task (makes one task). The job isn't changed.
- **Owner:** Dispatcher. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The job is finished, or gets a new date. Checked again after 72 hours if it isn't.
- **Needs:** FEATURE_MANAGE_ORDERS.
- **Tests:** erx-modules-sales.test.mjs

### Inaya Connect (WhatsApp)

Outside services: WhatsApp Business.

**WhatsApp customer waiting for a person** (`connect.unanswered`) - Built and tested

- Finds WhatsApp chats handed to a person where nobody has answered yet. WhatsApp allows a normal reply only within 24 hours of the customer's last message.
- **When:** Handed to a person, no reply after the chosen minutes. **Does:** Open a task (makes one task, private). No message is sent to the customer.
- **Owner:** Support agent. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** Someone answers or closes the chat. Checked again after 4 hours if it isn't.
- **Needs:** FEATURE_INAYA_CONNECT.
- **Tests:** erx-modules-sales.test.mjs

### Procurement

**Remaining shortage to supplier order** (`procurement.shortfall`) - Demo-verified

- When no branch can cover a shortage, prepares the order to the supplier for the rest, rounded to the supplier's pack size. Products bought in another unit than they are counted in become a request a buyer checks first.
- **When:** A shortage remains after what other branches can spare and what is already ordered. **Does:** Create the supplier order (makes one purchase order). The supplier isn't contacted.
- **Owner:** Buyer. **Seen by:** any member the record is about or open to. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The ordered goods are received.
- **Needs:** package: inventory.
- **Tests:** erx-demo.test.mjs, erx-engine.test.mjs, erx-rules.test.mjs, erx-scan-many.test.mjs, erx-storm.test.mjs, erx-work.test.mjs

**Approved order to the supplier** (`procurement.order_send`) - Demo-verified

- Finds approved orders the supplier doesn't have yet and prepares the email. Without an email address for the supplier, the buyer gets a task.
- **When:** Order approved, not sent. **Does:** Send the order to the supplier (makes one supplier email). The order isn't sent.
- **Owner:** The buyer. **Seen by:** any member the record is about or open to. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The supplier has the order. Checked again after 72 hours if it isn't.
- **Needs:** package: inventory.
- **Tests:** erx-demo.test.mjs, erx-rules.test.mjs, erx-work.test.mjs

- **Supplier bill against the order** (`bookkeeper.supplier_bill`): see AI Bookkeeper.

**Purchase order past its delivery date** (`procurement.late_delivery`) - Built and tested

- Finds orders to suppliers that should have arrived.
- **When:** Expected delivery date passed, goods not fully received. **Does:** Open a task (makes one task). The order isn't changed and the supplier isn't contacted.
- **Owner:** The buyer. **Seen by:** any member the record is about or open to. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The goods are received, or the order gets a new date. Checked again after 72 hours if it isn't.
- **Needs:** package: inventory.
- **Tests:** erx-demo.test.mjs, erx-modules-sales.test.mjs, erx-more.test.mjs, erx-rules.test.mjs

- **Held payment that needs a decision** (`escrow.milestone_due`): see Milestone Escrow.

### Inventory

**Stock shortage to branch transfer** (`inventory.shortage`) - Demo-verified

- Finds a branch that will run out before its supplier can deliver, and asks another branch for stock you already own.
- **When:** Free stock and open deliveries won't cover the supplier's lead time plus the safety stock. **Does:** Create a transfer request (makes one transfer request). Stock on hand doesn't change until someone receives the goods.
- **Owner:** Branch or stock manager. **Seen by:** any member the record is about or open to. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The goods are received at the branch that ran short.
- **Needs:** package: inventory.
- **Tests:** erx-demo.test.mjs, erx-engine.test.mjs, erx-levels.test.mjs, erx-scan-many.test.mjs, erx-storm.test.mjs, erx-work.test.mjs

- **Customer order due and not shipped** (`crm.order_due`): see CRM.

- **Customer order nobody has started** (`crm.order_waiting`): see CRM.

- **Purchase order past its delivery date** (`procurement.late_delivery`): see Procurement.

**Transfer on its way too long** (`inventory.transfer_open`) - Built and tested

- Finds transfers that left one branch and were never counted in at the other.
- **When:** Dispatched longer than the chosen days, not received. **Does:** Open a task (makes one task). No stock moves.
- **Owner:** Receiving branch. **Seen by:** owner, admin, department manager. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The receiving branch counts it in. Checked again after 72 hours if it isn't.
- **Needs:** package: inventory.
- **Tests:** erx-modules-sales.test.mjs

### Point of Sale

- **Paid online order to the branch that ships it** (`online.fulfillment`): see Online Store.

**Till count that doesn't add up** (`pos.shift_review`) - Built and tested

- Finds closed till shifts where the counted cash was off by more than the allowed difference and no manager has reviewed it.
- **When:** Shift closed with a flagged difference, not reviewed. **Does:** Open a task (makes one task, private). No money or count is changed.
- **Owner:** Store manager. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** A manager who didn't close the till reviews it. Checked again after 72 hours if it isn't.
- **Needs:** FEATURE_COMMERCE.
- **Tests:** erx-modules-sales.test.mjs

### Customer Growth

**Customers slipping away to a prepared message** (`growth.win_back`) - Built and tested

- Counts repeat customers who have been away far longer than usual and agreed to emails, and prepares one campaign draft. A person writes, approves and sends it.
- **When:** Enough customers at risk, all with consent, and no such campaign in the last weeks. **Does:** Prepare a campaign draft (makes one campaign draft).
- **Owner:** Campaign owner. **Seen by:** owner, admin. **Approved by:** owner, admin.
- **Solved when:** The campaign owner sends it. Checked again after 72 hours if it isn't.
- **Needs:** FEATURE_COMMERCE.
- **Tests:** erx-modules-sales.test.mjs

### Online Store

Outside services: Payment providers (Stripe, manual transfer).

**Paid online order to the branch that ships it** (`online.fulfillment`) - Demo-verified

- When an online order is paid (or is cash on delivery) and nobody has started picking it, reserves it at the branch that has everything and starts picking. When no branch has it all, the branch gets one task.
- **When:** Paid online order, stock reserved, picking not started. **Does:** Start the order (makes one customer order). The payment isn't changed.
- **Owner:** Store manager of the branch. **Seen by:** owner, admin, department manager. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The order moves to picking, or is handed over. Checked again after 24 hours if it isn't.
- **Needs:** package: inventory, FEATURE_COMMERCE.
- **Tests:** erx-demo.test.mjs, erx-modules-sales.test.mjs

### Finance

Outside services: Bank feeds and statement files; Payment providers (Stripe, manual transfer).

- **Supplier bill against the order** (`bookkeeper.supplier_bill`): see AI Bookkeeper.

- **Bank line to recorded payment** (`bookkeeper.match`): see AI Bookkeeper.

**Unexplained bank line to a case** (`finance.unmatched`) - Demo-verified

- Opens one private case for a bank line that fits nothing, so someone finds out what it is.
- **When:** No invoice, bill or expense fits a bank line some days after it was imported. **Does:** Open a task (makes one task, private). Nothing is posted to the books.
- **Owner:** Finance. **Seen by:** owner, admin, finance manager, finance staff. **Approved by:** owner, admin, finance manager; or by a limited rule the company owner made.
- **Solved when:** The bank line is matched or explained. Checked again after 72 hours if it isn't.
- **Tests:** erx-demo.test.mjs, erx-finance.test.mjs

**Overdue invoice to a payment reminder** (`finance.overdue`) - Demo-verified

- Prepares a payment reminder for an invoice that is past its due date and still unpaid, at most three with a week in between. After that, or without an email address, finance gets a task to call.
- **When:** A sent invoice is unpaid some days after its due date. **Does:** Send the payment reminder (makes one payment reminder). The invoice isn't changed.
- **Owner:** Finance. **Seen by:** owner, admin, finance manager, finance staff. **Approved by:** owner, admin, finance manager; or by a limited rule the company owner made.
- **Solved when:** The invoice is paid. Checked again after 168 hours if it isn't.
- **Tests:** erx-alerts.test.mjs, erx-assistant.test.mjs, erx-demo.test.mjs, erx-finance.test.mjs, erx-rules.test.mjs, erx-work.test.mjs

- **Financial statement that isn't verified** (`attestations.unproven`): see Attestations.

- **Tax return that has to be filed** (`erp.tax_return`): see Budgets, Assets & Close.

### AI Bookkeeper

Outside services: Bank feeds and statement files.

**Supplier bill against the order** (`bookkeeper.supplier_bill`) - Demo-verified

- Compares a supplier's bill with the order and with what was delivered. When all three agree, it prepares the expense. When a price or a quantity differs, it stops and asks.
- **When:** A bill from a supplier you order from was read by the AI Bookkeeper. **Does:** Record the bill (makes one draft expense, private). The bill isn't recorded and nobody is paid.
- **Owner:** Finance. **Seen by:** owner, admin, finance manager, finance staff. **Approved by:** owner, admin, finance manager.
- **Solved when:** The bill is recorded, or the difference is settled. Checked again after 72 hours if it isn't.
- **Needs:** package: inventory.
- **Tests:** erx-demo.test.mjs, erx-rules.test.mjs

**Bank line to recorded payment** (`bookkeeper.match`) - Demo-verified

- Finds a bank line that fits one open invoice or bill exactly and records the payment once after someone in finance confirms. Anything unclear stays with a person.
- **When:** An imported bank line has the same amount and the same reference or customer as one open invoice or bill. **Does:** Record the payment (makes one recorded payment, private). No money moves.
- **Owner:** Finance. **Seen by:** owner, admin, finance manager, finance staff. **Approved by:** owner, admin, finance manager; or by a limited rule the company owner made.
- **Solved when:** One payment is recorded and the bank line is matched.
- **Tests:** erx-demo.test.mjs, erx-finance.test.mjs

- **Unexplained bank line to a case** (`finance.unmatched`): see Finance.

### Document Automation

**Document that couldn't be finished** (`docauto.failed`) - Built and tested

- Inaya retries a failed invoice, letter or report by itself. When it gives up, the person who made it gets one task.
- **When:** All automatic retries failed. **Does:** Open a task (makes one task). Nothing is sent and no new number is used.
- **Owner:** The person who made the document. **Seen by:** any member the record is about or open to. **Approved by:** owner, admin, department manager, finance manager, finance staff; or by a limited rule the company owner made.
- **Solved when:** The document is made, or cancelled. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-docs.test.mjs, erx-more.test.mjs

**Generated document waiting for approval** (`docauto.approval`) - Built and tested

- Finds invoices, letters and reports that have waited too long for approval.
- **When:** Waiting for the chosen number of days. **Does:** Open a task (makes one task). The document isn't approved or sent.
- **Owner:** Someone who may approve it. **Seen by:** owner, admin, department manager, finance manager, finance staff. **Approved by:** owner, admin, department manager, finance manager, finance staff; or by a limited rule the company owner made.
- **Solved when:** It is approved or rejected. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-docs.test.mjs

- **Official document without its proof** (`evidence.not_recorded`): see Evidence.

### HR

- **Department without a manager** (`departments.no_manager`): see Departments.

**Leave request waiting for an answer** (`hr.leave_waiting`) - Built and tested

- Finds leave requests that have waited too long, or that start soon.
- **When:** Waiting for the chosen days, or starting within a week. **Does:** Open a task (makes one task, private). The request isn't decided: that stays with a person.
- **Owner:** HR manager. **Seen by:** owner, admin, HR manager. **Approved by:** owner, admin, HR manager; or by a limited rule the company owner made.
- **Solved when:** The request is approved or declined. Checked again after 72 hours if it isn't.
- **Needs:** package: hr.
- **Tests:** erx-demo.test.mjs, erx-modules-people.test.mjs, erx-more.test.mjs

**New employee still missing first steps** (`hr.onboarding`) - Built and tested

- Finds people who have started work and whose onboarding list still has open steps.
- **When:** Started more than the chosen days ago, steps still open. **Does:** Open a task (makes one task, private). The employee record isn't changed.
- **Owner:** HR manager. **Seen by:** owner, admin, HR manager. **Approved by:** owner, admin, HR manager; or by a limited rule the company owner made.
- **Solved when:** Every step on the list is ticked. Checked again after 72 hours if it isn't.
- **Needs:** package: hr.
- **Tests:** erx-modules-people.test.mjs

- **Shift without enough people** (`workforce.coverage`): see Time & Rota.

- **Missing payroll details** (`payroll.inputs`): see Payroll.

- **Applicant nobody answered** (`erp.candidate_waiting`): see Hiring & Performance.

### Time & Rota

- **Leave request waiting for an answer** (`hr.leave_waiting`): see HR.

**Shift without enough people** (`workforce.coverage`) - Demo-verified

- Compares the staff each branch needs with the rota for the coming days, leaves out people who are on approved leave, and offers the open shift to people of that branch who are free. The first to accept gets it. When nobody is free, the branch manager gets one task.
- **When:** Fewer people on the rota than the branch needs. **Does:** Offer the shift to free staff (makes one open shift, private). Nobody is put on a shift without saying yes.
- **Owner:** Manager of the branch. **Seen by:** owner, admin, HR manager. **Approved by:** owner, admin, HR manager.
- **Solved when:** The rota for that day has enough people. Checked again after 24 hours if it isn't.
- **Needs:** package: hr.
- **Tests:** erx-demo.test.mjs, erx-engine.test.mjs, erx-modules-people.test.mjs, erx-work.test.mjs

**Time correction or shift swap waiting** (`workforce.request`) - Built and tested

- Finds time corrections and shift swaps nobody has answered. An unanswered correction means wrong hours on the payslip.
- **When:** Waiting for the chosen number of days. **Does:** Open a task (makes one task, private). The request isn't decided: that stays with a manager who isn't part of it.
- **Owner:** Manager of the branch. **Seen by:** owner, admin, HR manager. **Approved by:** owner, admin, HR manager; or by a limited rule the company owner made.
- **Solved when:** It is approved or declined. Checked again after 72 hours if it isn't.
- **Needs:** package: hr.
- **Tests:** erx-modules-people.test.mjs, erx-more.test.mjs

### Payroll

- **Time correction or shift swap waiting** (`workforce.request`): see Time & Rota.

**Missing payroll details** (`payroll.inputs`) - Built and tested

- Before payday, finds employees who would be left out of payroll or can't be paid: no pay details, or no bank account.
- **When:** Payroll is set up, details missing. **Does:** Open a task (makes one task, private). Pay isn't changed and no payroll is run. Amounts and account numbers are never shown here.
- **Owner:** HR manager. **Seen by:** owner, admin, HR manager. **Approved by:** owner, admin, HR manager; or by a limited rule the company owner made.
- **Solved when:** The missing details are filled in. Checked again after 72 hours if it isn't.
- **Needs:** package: payroll.
- **Tests:** erx-modules-people.test.mjs

- **Employee who can't open their payslips** (`payslips.no_login`): see My payslips.

### My payslips

**Employee who can't open their payslips** (`payslips.no_login`) - Built and tested

- Payslips appear under My Payslips for people who can sign in. This finds paid employees whose email doesn't belong to anyone in the company.
- **When:** Paid payslip, no matching sign-in. **Does:** Open a task (makes one task, private). Nobody is invited and no payslip is sent.
- **Owner:** HR manager. **Seen by:** owner, admin, HR manager. **Approved by:** owner, admin, HR manager; or by a limited rule the company owner made.
- **Solved when:** The employee's email belongs to an active member. Checked again after 72 hours if it isn't.
- **Needs:** package: payroll.
- **Tests:** erx-modules-people.test.mjs

### Budgets, Assets & Close

**Tax return that has to be filed** (`erp.tax_return`) - Built and tested

- Finds tax returns whose filing date is near or over and that aren't marked as filed.
- **When:** The filing date is within the chosen number of days. **Does:** Open a task (makes one task, private). Nothing is sent to the tax office.
- **Owner:** Finance. **Seen by:** owner, admin, finance manager. **Approved by:** owner, admin, finance manager; or by a limited rule the company owner made.
- **Solved when:** The return is marked as filed. Checked again after 72 hours if it isn't.
- **Needs:** package: erpMore.
- **Tests:** erx-modules-erp.test.mjs

### Quotes & Contracts

**Contract that needs a decision** (`erp.contract_ending`) - Built and tested

- Finds contracts whose notice date is near: renew, change or end them before they run out or renew by themselves.
- **When:** The last day to give notice is within the chosen number of days. **Does:** Open a task (makes one task). The contract isn't renewed or ended from here.
- **Owner:** Owner of the contract. **Seen by:** owner, admin, department manager. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The contract is renewed or ended. Checked again after 72 hours if it isn't.
- **Needs:** package: erpMore.
- **Tests:** erx-modules-erp.test.mjs

### Shipping & Stock Planning

**Shipment that is late** (`erp.shipment_late`) - Built and tested

- Finds parcels that should have arrived by now.
- **When:** Still not delivered after the expected date. **Does:** Open a task (makes one task). The customer isn't told from here.
- **Owner:** Shipping. **Seen by:** owner, admin, department manager. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The parcel is delivered, or a new date is written down. Checked again after 24 hours if it isn't.
- **Needs:** package: erpOps.
- **Tests:** erx-modules-erp.test.mjs

### Manufacturing

**Machine that stands still** (`erp.machine_down`) - Built and tested

- Finds jobs that stopped because a machine broke down or material is missing, and that nobody started again.
- **When:** Stopped for the chosen number of hours. **Does:** Open a task (makes one task). No repair and no material is ordered from here.
- **Owner:** Production. **Seen by:** owner, admin, department manager. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The job runs again or is finished. Checked again after 12 hours if it isn't.
- **Needs:** package: erpOps.
- **Tests:** erx-modules-erp.test.mjs

### Quality & Safety

**Corrective action that is late** (`erp.corrective_late`) - Built and tested

- Finds corrective actions that should be finished by now.
- **When:** The due date is over. **Does:** Open a task (makes one task). The action isn't closed from here.
- **Owner:** Owner of the action. **Seen by:** owner, admin, department manager. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The action is closed, or it gets a new date. Checked again after 72 hours if it isn't.
- **Needs:** package: erpOps.
- **Tests:** erx-modules-erp.test.mjs

**Serious quality problem without a decision** (`erp.quality_problem`) - Built and tested

- Finds serious and critical quality problems nobody has decided about.
- **When:** Open for the chosen number of days. **Does:** Open a task (makes one task). No goods are blocked, scrapped or sent back from here.
- **Owner:** Quality manager. **Seen by:** owner, admin, department manager. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** Someone decides what happens to the goods. Checked again after 24 hours if it isn't.
- **Needs:** package: erpOps.
- **Tests:** erx-modules-erp.test.mjs

### Project Control

**Hours waiting for approval** (`erp.hours_waiting`) - Built and tested

- Finds hours people sent for approval and nobody looked at. They can't be invoiced before that.
- **When:** Waiting for the chosen number of days. **Does:** Open a task (makes one task). Hours are never approved from here.
- **Owner:** Project manager. **Seen by:** owner, admin, department manager. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The hours are approved or sent back. Checked again after 72 hours if it isn't.
- **Needs:** package: erpOps.
- **Tests:** erx-modules-erp.test.mjs

### Service Contracts & Social

**Service contract that is about to end** (`erp.service_ending`) - Built and tested

- Finds customers whose service contract ends soon, so somebody can offer a new one in time.
- **When:** It ends within the chosen number of days. **Does:** Open a task (makes one task). No offer is sent from here.
- **Owner:** Service. **Seen by:** owner, admin, department manager. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The contract is renewed, or it has ended. Checked again after 72 hours if it isn't.
- **Needs:** package: erpMore.
- **Tests:** erx-modules-erp.test.mjs

### Maintenance, Fleet & Map

**Vehicle papers that run out** (`erp.vehicle_papers`) - Built and tested

- Finds vehicles whose insurance, registration or inspection ends soon or has ended.
- **When:** It ends within the chosen number of days. **Does:** Open a task (makes one task). Nothing is bought or renewed from here.
- **Owner:** Fleet. **Seen by:** owner, admin, department manager. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** The new date is written down. Checked again after 72 hours if it isn't.
- **Needs:** package: erpOps.
- **Tests:** erx-modules-erp.test.mjs

### Hiring & Performance

**Applicant nobody answered** (`erp.candidate_waiting`) - Built and tested

- Finds people who applied and heard nothing.
- **When:** New for the chosen number of days. **Does:** Open a task (makes one task, private). Nothing is sent to the applicant.
- **Owner:** HR. **Seen by:** owner, admin, HR manager. **Approved by:** owner, admin, HR manager; or by a limited rule the company owner made.
- **Solved when:** The applicant is shortlisted or told no. Checked again after 72 hours if it isn't.
- **Needs:** package: erpMore.
- **Tests:** erx-modules-erp.test.mjs

### Reports & Forms

**Data warehouse that isn't filled** (`erp.warehouse_failed`) - Built and tested

- Finds data warehouses where the nightly copy failed, so other programs work with old numbers.
- **When:** The last copy failed. **Does:** Open a task (makes one task). The storage and its keys aren't touched.
- **Owner:** The person who set it up. **Seen by:** owner, admin, department manager. **Approved by:** owner, admin, department manager; or by a limited rule the company owner made.
- **Solved when:** A copy goes through, or the data warehouse is stopped. Checked again after 24 hours if it isn't.
- **Needs:** package: erpMore.
- **Tests:** erx-modules-erp.test.mjs

### Inaya Sign

**Signature that may come too late** (`sign.expiring`) - Built and tested

- Finds signing requests whose deadline is close, or that ran out, with signatures missing.
- **When:** Deadline close or past, not everyone has signed. **Does:** Open a task (makes one task). Nobody is reminded or signs for anyone.
- **Owner:** The person who sent it. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** Everyone has signed, or the request is withdrawn or declined. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-docs.test.mjs

### Milestone Escrow

**Held payment that needs a decision** (`escrow.milestone_due`) - Built and tested

- Finds agreements that end soon with milestones open, and milestones that are confirmed but not paid out.
- **When:** End date close, or a confirmed milestone waiting. **Does:** Open a task (makes one task, private). No money moves: a payout always needs its own approval.
- **Owner:** Escrow manager. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** Every milestone is settled, or the agreement is closed. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-docs.test.mjs

### DePIN Storage

Outside services: Storage network nodes.

**Storage node that is quiet** (`storage.node_silent`) - Built and tested

- Finds storage nodes that stopped reporting or report a problem.
- **When:** No sign of life, or a problem reported. **Does:** Open a task (makes one task). No data is moved.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The node reports that it is healthy. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Attestations

**Financial statement that isn't verified** (`attestations.unproven`) - Built and tested

- Finds statements made for a bank, investor or partner that failed the check, or that nobody has verified.
- **When:** Check failed, or not verified for the chosen number of days. **Does:** Open a task (makes one task, private). The statement isn't changed, and its totals aren't shown here.
- **Owner:** Attestation manager. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The statement is verified or replaced. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-docs.test.mjs

### Automations

**Automation that stopped working** (`workflows.failed`) - Built and tested

- Finds automations whose latest real run failed.
- **When:** Latest run failed. **Does:** Open a task (makes one task). The automation isn't run again or changed.
- **Owner:** The automation's owner. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** A later run works, or the automation is paused. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-docs.test.mjs, erx-more.test.mjs

### Customer Support

Outside services: Email delivery.

- **WhatsApp customer waiting for a person** (`connect.unanswered`): see Inaya Connect (WhatsApp).

**Support ticket past its promised time** (`support.sla`) - Built and tested

- Finds open tickets that broke, or are about to break, the reply or solution time you promised.
- **When:** Service target broken or at risk. **Does:** Open a task (makes one task). The ticket isn't changed and the customer isn't contacted.
- **Owner:** The ticket's agent. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The ticket is answered in time again or solved. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-sales.test.mjs

- **Customer request past its date** (`portal.request_late`): see Customer Requests.

- **Customer sent everything, nobody checked it** (`portal.request_done`): see Customer Requests.

### Document Intelligence

**Read document that needs a person's check** (`docintel.review`) - Built and tested

- When Inaya reads a document and isn't sure, it asks for a check. This finds checks nobody has done.
- **When:** Waiting for the chosen number of days. **Does:** Open a task (makes one task). The reading isn't accepted for you.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The reading is approved, corrected or rejected. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-docs.test.mjs

## Industry

### Health OS

**Records request waiting for a decision** (`health.release_waiting`) - Built and tested

- Finds requests to release patient records that nobody has decided. No patient is named.
- **When:** Waiting for the chosen number of days. **Does:** Open a task (makes one task, private). No record is released.
- **Owner:** Health manager. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The request is authorized or refused. Checked again after 72 hours if it isn't.
- **Needs:** industry: healthcare.
- **Tests:** erx-modules-industry.test.mjs

**Visit without a result** (`health.visit_open`) - Built and tested

- Finds past visits still marked as planned, so nobody knows whether the patient came. No patient is named.
- **When:** Visit has passed, still planned. **Does:** Open a task (makes one task, private). No visit is changed and no patient is contacted.
- **Owner:** The provider. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The visit is marked as done, missed or cancelled. Checked again after 72 hours if it isn't.
- **Needs:** industry: healthcare.
- **Tests:** erx-modules-industry.test.mjs

**Emergency record access to review** (`health.emergency_access`) - Built and tested

- Every emergency opening of a patient record must be reviewed by someone else. This finds missing reviews.
- **When:** Not reviewed after the chosen number of days. **Does:** Open a task (makes one task, private). No access is given or taken away.
- **Owner:** Health manager. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** A second person has recorded the review. Checked again after 72 hours if it isn't.
- **Needs:** industry: healthcare.
- **Tests:** erx-modules-industry.test.mjs

### Legal OS

**Legal deadline nobody has confirmed** (`legal.deadline_unconfirmed`) - Built and tested

- Finds deadlines that came from a document or a rule and that no lawyer has checked, shortly before the date.
- **When:** Date close, not confirmed. **Does:** Open a task (makes one task, private). The date isn't confirmed or changed.
- **Owner:** The responsible partner. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** A lawyer confirms the date. Checked again after 72 hours if it isn't.
- **Needs:** industry: legal.
- **Tests:** erx-modules-industry.test.mjs

**Signed contract that ends soon** (`legal.contract_ending`) - Built and tested

- Finds signed contracts shortly before they end, so someone decides about renewal in time.
- **When:** End date close. **Does:** Open a task (makes one task, private). No contract is renewed or ended.
- **Owner:** The responsible partner. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** The end date is changed, or someone confirms the decision. The record shows it, or a person confirms it. Checked again after 8760 hours if it isn't.
- **Needs:** industry: legal.
- **Tests:** erx-modules-industry.test.mjs

### Regulated OS

- **Evidence that is no longer valid** (`compliance.evidence_ending`): see Compliance Evidence.

**Finding without progress** (`regulated.finding_open`) - Built and tested

- Finds audit and control findings that nobody has moved forward.
- **When:** No change for the chosen number of days. **Does:** Open a task (makes one task, private). The finding isn't changed or closed.
- **Owner:** Compliance manager. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The finding moves to the next step or is closed. Checked again after 72 hours if it isn't.
- **Needs:** industry: regulated.
- **Tests:** erx-modules-industry.test.mjs

**Examiner request that is almost due** (`regulated.exam_request`) - Built and tested

- Finds things a regulator asked for that are still unanswered shortly before their date.
- **When:** Due date close or past, no answer. **Does:** Open a task (makes one task, private). Nothing is sent to the regulator.
- **Owner:** The person named on the request. **Seen by:** any member the record is about or open to. **Approved by:** any member the record is about or open to; or by a limited rule the company owner made.
- **Solved when:** An answer is recorded. Checked again after 72 hours if it isn't.
- **Needs:** industry: regulated.
- **Tests:** erx-modules-industry.test.mjs

### Financial OS

**Due diligence question that is almost due** (`financial.diligence_due`) - Built and tested

- Finds open due diligence questions close to their date.
- **When:** Date close or past, not submitted. **Does:** Open a task (makes one task, private). Nothing is submitted for you.
- **Owner:** The person named on the question. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The answer is submitted. Checked again after 72 hours if it isn't.
- **Needs:** industry: financial or private_capital.
- **Tests:** erx-modules-industry.test.mjs

**Valuation without a second check** (`financial.valuation_waiting`) - Built and tested

- Every valuation needs approval by someone other than the person who recorded it. This finds the ones still waiting.
- **When:** Not approved for the chosen number of days. **Does:** Open a task (makes one task, private). The valuation isn't approved, and its amount isn't shown here.
- **Owner:** Financial manager. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** Someone else approved it. Checked again after 72 hours if it isn't.
- **Needs:** industry: financial or private_capital.
- **Tests:** erx-modules-industry.test.mjs

### Government OS

**Case that has waited too long** (`government.case_waiting`) - Built and tested

- Finds cases with no progress: 1 day for urgent, 3 for high, 7 for medium and 14 for low. No citizen is named.
- **When:** No progress within the time for its priority. **Does:** Open a task (makes one task, private). The case isn't changed.
- **Owner:** The case owner. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The case moves forward or is resolved. Checked again after 72 hours if it isn't.
- **Needs:** industry: government.
- **Tests:** erx-modules-industry.test.mjs

### Education OS

**School fee that is late** (`education.fee_late`) - Built and tested

- Finds fee bills that are unpaid well after their date, so accounts can speak to the family.
- **When:** Unpaid for the chosen number of days after the date. **Does:** Open a task (makes one task, private). No family is contacted and no fee is added.
- **Owner:** Accounts staff. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The bill is paid or cancelled. Checked again after 336 hours if it isn't.
- **Needs:** industry: education.
- **Tests:** erx-modules-industry.test.mjs

**School application without an answer** (`education.application_waiting`) - Built and tested

- Finds applications nobody has looked at, or that are accepted and not enrolled. No child is named.
- **When:** No progress for the chosen number of days. **Does:** Open a task (makes one task, private). No application is accepted, refused or enrolled.
- **Owner:** Admissions staff. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The application moves to the next step. Checked again after 72 hours if it isn't.
- **Needs:** industry: education.
- **Tests:** erx-modules-industry.test.mjs

### Hospitality OS

**Booking that still needs a yes** (`hospitality.booking_waiting`) - Built and tested

- Finds bookings that need your confirmation while the time is getting close. The guest isn't named.
- **When:** Waiting for confirmation, time close. **Does:** Open a task (makes one task). The booking isn't confirmed and the guest isn't contacted.
- **Owner:** Host. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The booking is confirmed or declined. Checked again after 72 hours if it isn't.
- **Needs:** industry: hospitality.
- **Tests:** erx-modules-industry.test.mjs, erx-more.test.mjs

**Checklist that wasn't finished** (`hospitality.checklist_missed`) - Built and tested

- Finds opening, closing and safety checklists that were started and never finished.
- **When:** Day is over, items left. **Does:** Open a task (makes one task). Nothing is ticked off for anyone.
- **Owner:** Location manager. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The rest is ticked off or explained. The record shows it, or a person confirms it. Checked again after 8760 hours if it isn't.
- **Needs:** industry: hospitality.
- **Tests:** erx-modules-industry.test.mjs

**Incident still open** (`hospitality.incident_open`) - Built and tested

- Finds incidents nobody has closed. What happened stays inside the incident.
- **When:** Open for the chosen number of days. **Does:** Open a task (makes one task, private). The incident isn't changed.
- **Owner:** Location manager. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The incident is resolved. Checked again after 72 hours if it isn't.
- **Needs:** industry: hospitality.
- **Tests:** erx-modules-industry.test.mjs

## Settings

### AI Assistant

Outside services: AI model.

- **Assistant request about to run out** (`ai.request_waiting`): see AI Action Requests.

### Billing

Outside services: Payment providers (Stripe, manual transfer).

**Your Inaya package needs a payment** (`billing.payment_due`) - Built and tested

- Finds a payment for your Inaya package that is due soon or late, before anyone is locked out.
- **When:** Payment close or late. **Does:** Open a task (makes one task, private). No payment is made.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The payment is recorded. Checked again after 24 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Settings

- **Invitation nobody accepted** (`admin.old_invite`): see Admin Dashboard.

**Only one person can run the company** (`settings.one_admin`) - Built and tested

- Finds a company with a team but only one owner or admin. If that person can't sign in, nobody can help.
- **When:** Team with one owner or admin. **Does:** Open a task (makes one task). Nobody's role is changed.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** There is a second admin. Checked again after 720 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Import data

**Import that didn't finish** (`import.rows_failed`) - Built and tested

- Finds imports that failed or left rows behind. The corrected file can be imported again: rows already saved are skipped, so nothing is doubled.
- **When:** Rows left behind, no good import since. **Does:** Open a task (makes one task). Nothing is imported.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** A later import of the same kind finishes, or someone confirms it is solved. The record shows it, or a person confirms it. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Switch to Inaya

**Move to Inaya that isn't finished** (`switchover.unfinished`) - Built and tested

- Finds a move from your old system that stopped half way.
- **When:** Started or planned, not finished. **Does:** Open a task (makes one task). Nothing is moved.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The move is finished, or someone confirms it isn't needed. The record shows it, or a person confirms it. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

### Customization Studio

**New look that was never published** (`studio.draft_waiting`) - Built and tested

- Finds changes to your logo, colours or words that are saved but that nobody else can see.
- **When:** Draft not published for the chosen number of days. **Does:** Open a task (makes one task). Nothing changes for your team or customers.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** The draft is published or thrown away. Checked again after 72 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs

- **Company colour that is hard to read** (`appearance.colour_hard`): see Appearance.

### Appearance

**Company colour that is hard to read** (`appearance.colour_hard`) - Built and tested

- Finds a company colour Inaya has to change on screen because text in it would be hard to read.
- **When:** Published colour is changed for reading. **Does:** Open a task (makes one task). Your colour isn't changed.
- **Owner:** Owner or admin. **Seen by:** owner, admin. **Approved by:** owner, admin; or by a limited rule the company owner made.
- **Solved when:** A colour that is easy to read is published. Checked again after 8760 hours if it isn't.
- **Tests:** erx-modules-enterprise.test.mjs
