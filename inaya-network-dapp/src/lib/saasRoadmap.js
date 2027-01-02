// src/lib/saasRoadmap.js
//
// Canonical content for the public Business SaaS Roadmap
// (/business/roadmap on web, the "SaaS Roadmap" screen on mobile).
//
// This is the single source of truth for what the roadmap SAYS — pure
// static data, no database, no API, nothing user-specific. It exists so
// the web and mobile UIs can't drift into showing different claims about
// what's live vs. planned.
//
// inaya-mobile is a separate repository/npm boundary from this one (no
// shared package between them), so this file can't literally be imported
// by both — src/data/saasRoadmap.js in inaya-mobile is a deliberate,
// intentionally-identical mirror of this file's content. If you change a
// stage's status, description, or feature list here, make the same change
// there. Diff the two files against each other before shipping either.
//
// ACCURACY RULE (do not relax this): a stage or feature only gets marked
// LIVE here if it's actually shipped and working in this codebase today.
// As of this file's creation:
//   - Stages 1-3 (workspace, workflow, permissions/sharing) are the
//     Phase 1-3 Business Records Management build — real, tested, shipped.
//   - Stage 4 (AI Business Assistant) is real and shipped on BOTH web
//     (/business, "AI Assistant" tab) and mobile ("Ask the AI Assistant"
//     from each company card in Inaya Business OS) — both call the
//     same POST /api/ai/business-chat and the same permission-scoped
//     tools. The mobile app's separate, older "Ask AI" screen (a general
//     docs assistant, /api/ai/chat) is unrelated and still exists
//     alongside it for non-business questions.
//   - Stage 6 (Business Operations) is now fully real and shipped —
//     Projects & Tasks, CRM, Procurement, and Inventory all have a real
//     schema, workflow/permission enforcement, API routes, an org-wide
//     activity log, dashboard summaries, AI tools, and web+mobile UI.
//     See BUSINESS_OPERATIONS_TASKS.md, _CRM.md, _PROCUREMENT.md, and
//     _INVENTORY.md at the repo root for what each module actually does
//     and what's still explicitly out of scope within it (e.g. no
//     warehouse-transfer UI yet, no PO line-item editing after creation).
//     Procurement's PO receiving genuinely moves real Inventory stock —
//     the two modules aren't just adjacent, they're integrated.
//   - Stage 7 (Finance & HR) is now real and shipped — Invoices, Expenses,
//     Payments, CSV reporting, Employee records, Employee documents, Leave
//     management, and Department Administration all have a real schema,
//     workflow/permission enforcement, API routes, an org-wide activity
//     log, dashboard summaries, AI tools, and web+mobile UI. See
//     BUSINESS_OPERATIONS_FINANCE.md and _HR.md at the repo root for what
//     each module actually does and what's explicitly out of scope (no
//     PDF invoice generation, no payroll/tax processing, no regulated
//     banking — this is a testnet demonstration/validation layer).
//   - Stage 8 (Business Intelligence) is now real and shipped too — the
//     Inaya Business Insights & KPI Dashboard: KPI cards, period-over-
//     period comparison, trend charts, and business alerts, computed from
//     the same permission-scoped data every other module already reads,
//     plus a dedicated AI tool (get_business_insights). Web + mobile
//     (mobile has KPIs/alerts, no trend charts yet). See
//     BUSINESS_OPERATIONS_INSIGHTS.md for what's covered and what's not.
//   - Stage 9 (AI-Powered Business Operations) moved from FUTURE to LIVE
//     2026-09-01 — the AI can now propose real (never self-execute) changes
//     across 9 domains, gated by the exact real permission the underlying
//     action requires, a mandatory 36h delay, risk classification, proposal
//     expiration, and a cryptographic audit trail with self-service export.
//     19 automated tests, 11 of them adversarial security scenarios. See
//     docs/ai-controlled-actions.md for the full breakdown, including what's
//     explicitly still not covered (AI-driven record creation, task
//     reassignment, transaction categorization, communication sending).

export const ROADMAP_STATUS = {
  LIVE: "LIVE",
  IN_PROGRESS: "IN_PROGRESS",
  NEXT: "NEXT",
  FUTURE: "FUTURE",
};

export const STATUS_LABELS = {
  LIVE: "Live",
  IN_PROGRESS: "In Progress",
  NEXT: "Next",
  FUTURE: "Future",
};

// Rendering hints only (web maps these to Tailwind classes, mobile maps
// them to RN style objects) — kept here so both stay in sync on which
// status means which color.
export const STATUS_COLORS = {
  LIVE: "#34d399", // emerald
  IN_PROGRESS: "#00f2fe", // cyan
  NEXT: "#f59e0b", // amber
  FUTURE: "#94a3b8", // slate
};

export const ARCHITECTURE_LAYERS = [
  "Inaya DePIN Infrastructure",
  "Secure Decentralized Storage",
  "Business OS",
  "Document & Workflow Management",
  "AI Business Assistant",
  "Business SaaS / ERP Modules",
];

export const POSITIONING_STATEMENT =
  "Inaya is building a business software layer that makes decentralized infrastructure simple and invisible to Web2 users.";

export const POSITIONING_SUBTEXT =
  "The underlying DePIN infrastructure remains the foundation. The SaaS layer on top is what businesses actually see and use.";

// Stage 2's approval workflow, structured for rendering (not prose) —
// mirrors the real state machine in src/lib/document-workflow.js exactly.
export const DOCUMENT_WORKFLOW_DIAGRAM = {
  linear: [
    { id: "DRAFT", label: "Draft" },
    { id: "PENDING", label: "Pending" },
    { id: "UNDER_REVIEW", label: "Under Review" },
  ],
  splits: [
    { from: "UNDER_REVIEW", to: "APPROVED", label: "Approve" },
    { from: "UNDER_REVIEW", to: "REJECTED", label: "Reject" },
  ],
  loops: [
    { from: "REJECTED", to: "DRAFT", label: "Revise & resubmit" },
    { from: "APPROVED", to: "ARCHIVED", label: "Archive" },
    { from: "ARCHIVED", to: "APPROVED", label: "Restore" },
  ],
};

export const ROADMAP_STAGES = [
  {
    number: 1,
    title: "Secure Business Foundation",
    status: ROADMAP_STATUS.LIVE,
    description:
      "A secure workspace where businesses can organize teams, projects and documents while using Inaya's privacy-first storage infrastructure underneath.",
    features: [
      "Business OS",
      "Company / organization accounts",
      "Passwordless magic-link authentication",
      "Departments",
      "Projects",
      "Team members",
      "Invitations",
      "Business document management",
      "Encrypted document storage",
      "Decentralized storage infrastructure",
    ],
  },
  {
    number: 2,
    title: "Document Workflow",
    status: ROADMAP_STATUS.LIVE,
    description:
      "Transform business documents from simple stored files into controlled business records with approval workflows and traceable history.",
    features: [
      "Document ownership",
      "Draft state",
      "Pending submission",
      "Under review",
      "Approved",
      "Rejected",
      "Revision & resubmission",
      "Archived",
      "Restore",
      "Immutable activity history",
    ],
    diagram: "DOCUMENT_WORKFLOW_DIAGRAM",
  },
  {
    number: 3,
    title: "Enterprise Permissions & Secure Sharing",
    status: ROADMAP_STATUS.LIVE,
    description:
      "Give businesses granular control over who can access, edit, manage and share business information.",
    features: [
      "VIEW / EDIT / MANAGE permission levels",
      "Organization-level (owner/admin) access",
      "Explicit per-document grants",
      "Department & project scoped access",
      "Private documents",
      "Cross-organization isolation",
      "Secure external sharing links",
      "Share expiration",
      "Share revocation",
      "Maximum share usage limits",
      "Hashed share tokens",
      "Activity tracking",
    ],
  },
  {
    number: 4,
    title: "AI Business Assistant",
    status: ROADMAP_STATUS.LIVE,
    highlight: true,
    description:
      "Ask questions about your business workspace using natural language. The AI operates only on information the authenticated user is already authorized to access.",
    securityStatement: "AI permissions never exceed the user's permissions.",
    features: [
      "Permission-aware AI",
      "Business document search",
      "Department discovery",
      "Project discovery",
      "Activity & history queries",
      "Document access queries",
      "Natural-language business questions",
      "Integrated into Inaya Business OS",
      "Available on web and mobile",
    ],
    tools: [
      "list_documents", "list_departments", "list_projects", "list_tasks", "list_contacts",
      "list_deals", "list_suppliers", "list_purchase_orders", "list_purchase_requests",
      "list_products", "list_invoices", "list_expenses", "list_employees", "list_leave_requests",
      "find_employee_document", "get_activity", "get_document_access", "get_business_insights",
      "get_business_brief",
    ],
    notes:
      "Live today in both the web and mobile Business OS, powered by the exact same permission-scoped tools on the backend. Read-only here — for the AI's ability to propose real changes (never execute them directly), see Stage 9.",
  },
  {
    number: 5,
    title: "Desktop & Native Apps",
    status: ROADMAP_STATUS.LIVE,
    description:
      "Inaya Business OS as a real installed application — its own icon, tray presence, native notifications and auto-updates, not just a browser tab.",
    features: [
      "Windows installer (NSIS)",
      "Linux installer (AppImage)",
      "Linux installer (.deb)",
      "System tray & minimize-to-tray",
      "Native application menu (File / Edit / View)",
      "Native desktop notifications for pending approvals",
      "Signed, auto-updating releases",
      "Google Sign-In support inside the native app window",
      "Magic-link email sign-in support",
      "Combined download page for Windows, Mac & Linux",
    ],
    notes:
      "Same Business OS, same permissions and encryption, running in its own window instead of a browser tab. December 2026: a Mac version (one app for Apple Silicon and Intel, with auto-update) was built and opened on a real Mac. October 2026: found and fixed a real bug where the desktop app's security allowlist never actually granted the website permission to call most of its native features (chat notifications, tray unread count, pop-out module windows, DirectSync, Inaya Drive mount) — every installed copy needed a new signed build to pick up the fix, since that allowlist is compiled into the app, not loaded from the website. Also rotated the auto-update signing key after the original key's password turned out to be unrecoverable, and fixed the updater checking the wrong app's release.",
  },
  {
    number: 6,
    title: "Business Operations",
    status: ROADMAP_STATUS.LIVE,
    description: "Manage projects, tasks, customers, purchasing, and inventory from the same secure workspace as your documents.",
    groups: [
      { title: "Projects & Tasks", items: ["Tasks", "Assignments", "Deadlines", "Status tracking", "Team collaboration"] },
      { title: "CRM", items: ["Customers", "Leads", "Deals", "Customer records", "Sales pipeline"] },
      { title: "Procurement", items: ["Suppliers", "Purchase requests", "Purchase orders", "Approval workflows"] },
      { title: "Inventory", items: ["Products / items", "Stock levels", "Warehouses", "Stock movements"] },
    ],
    notes:
      "All four modules are real and shipped: task status workflows, a unified Lead/Customer CRM with a sales pipeline, purchase requests/orders with a real approval chain, and inventory with real stock movements — including purchase orders that actually move inventory when received. Every record is department-scoped and queryable by the AI assistant. Added since: stock transfers between branches, changing the lines of a purchase order, and printing it or saving it as PDF.",
  },
  {
    number: 7,
    title: "Finance & HR",
    status: ROADMAP_STATUS.LIVE,
    description: "Secure financial and people-management capabilities built directly into Inaya Business OS.",
    groups: [
      {
        title: "Finance",
        items: ["Invoices", "Expenses", "Payments", "Accounting records", "Financial workflows", "Financial reporting"],
      },
      {
        title: "HR",
        items: ["Employee records", "Employee documents", "Leave management", "HR workflows", "Department administration"],
      },
    ],
    notes:
      "Both modules are real and shipped: invoices with a cron-driven overdue status, expense approval workflows, payment recording/approval, and CSV financial reporting; employee lifecycle management, computed leave balances, leave approval, and Department Manager assignment. A testnet demonstration/validation layer, not regulated banking, tax filing, or payroll processing — every Finance/HR screen carries a visible \"Testnet / Beta\" badge. Added since: PDF invoices, several currencies, and payroll with payslips (stage 47).",
  },
  {
    number: 8,
    title: "Business Intelligence",
    status: ROADMAP_STATUS.LIVE,
    description: "Inaya Business Insights & KPI Dashboard — business activity turned into live dashboards and AI-generated insight.",
    features: [
      "Business dashboards",
      "KPI cards (revenue, expenses, pipeline, task completion, headcount, low stock, pending approvals)",
      "Period-over-period comparison",
      "Revenue/expense/task/deal trend charts",
      "Business alerts (overdue invoices, low stock, overdue tasks, significant KPI swings)",
      "AI-generated summaries",
      "AI business insights",
      "Natural-language reporting",
      "Daily / Weekly / Monthly / Yearly Business Brief",
    ],
    examples: [
      "“How's the business doing this month?”",
      "“Any alerts I should know about?”",
      "“Explain why revenue changed this period.”",
      "“Give me my weekly brief.”",
    ],
    notes:
      "Real and shipped: KPI cards, period-over-period comparison, trend charts, and business alerts all compute from the same permission-scoped data every other Business OS module already reads — no separate, weaker-scoped path. The AI Business Assistant answers KPI/trend/alert questions directly via a dedicated get_business_insights tool. The Business Brief (new 2026-09-01) is a periodic recap on the same real data — deterministic highlight bullets plus a best-effort AI narrative paragraph on top, available as its own Workspace view and conversationally via get_business_brief. Added since: choose your own dates.",
  },
  {
    number: 9,
    title: "AI-Powered Business Operations",
    status: ROADMAP_STATUS.LIVE,
    highlight: true,
    description:
      "The AI Business Assistant can propose real changes across 9 business domains — it never executes anything itself. A human with the exact same real authority the underlying action would require must approve; the server independently re-validates that authority; a mandatory 36-hour delay passes; only then does the change execute — and every step is recorded in a tamper-evident, cryptographically verifiable audit trail.",
    securityStatement: "AI recommends. Humans authorize. The server validates. The system executes. The audit trail remembers.",
    features: [
      "Guarded task status changes",
      "Guarded expense decisions",
      "Guarded document workflow transitions",
      "Guarded employee status changes",
      "Guarded invoice actions",
      "Guarded leave request decisions",
      "Guarded purchase order transitions",
      "Guarded purchase request transitions",
      "Guarded CRM deal pipeline moves",
      "Risk classification (LOW / MEDIUM / HIGH)",
      "Proposal expiration for unreviewed requests",
      "36-hour mandatory delay after approval",
      "Cryptographically hash-chained, tamper-evident audit trail",
      "Self-service, independently verifiable audit export (JSON / CSV)",
    ],
    notes:
      "Real and shipped across 9 domains, covered by 19 automated tests including 11 adversarial security scenarios (forged approval, cross-tenant access, replay, expired-proposal execution, prompt injection, and more — all fail safely). Added since: the assistant can prepare a new task, a new contact, an invoice, or a change of who does a task. Nothing is saved until a person approves it. Sorting of bank transactions is in the AI Bookkeeper (stage 25). See docs/ai-controlled-actions.md for the full phase-by-phase breakdown.",
  },
  {
    number: 10,
    title: "Healthcare & Legal OS",
    status: ROADMAP_STATUS.IN_PROGRESS,
    description:
      "Two vertical specializations of Inaya Business OS — Health OS and Legal OS — for organizations handling patient or client/matter data, picked at company signup or changed later in Settings.",
    securityStatement: "Patient and matter visibility is assignment-based, not department-based — being in the right department is never enough on its own.",
    features: [
      "Patient registry & Patient 360 — appointments, consent, ROI, billing, care team (Health OS)",
      "Emergency access review & de-identified research datasets (Health OS)",
      "Matter registry & Matter Workspace — team, deadlines, evidence, holds, discovery, redaction, contracts, time & billing, trust accounting (Legal OS)",
      "Clients, Prospects, and Corporate Entities (Legal OS)",
      "Care-team / matter-team assignment-based access",
      "Break-glass emergency access (audited, time-limited, reviewable)",
      "Legal holds that actually block deletion",
      "Trust accounting with an overdraft-safety guard",
      "Vertical-locked API — a general or mismatched-vertical org is rejected, not just hidden from",
      "Mobile screens for both verticals (Health OS, Legal OS)",
      "Health/Legal AI assistants (read/summarize/draft only — no diagnosis, no legal advice, no filing, no hold release, no evidence deletion)",
    ],
    notes:
      "Every domain module for both verticals now has a real, working screen in Business OS — not just Patients and Matters — live-verified end-to-end against the running app, including the trust ledger's server-side overdraft rejection. Mobile now has real screens for both verticals too (Health OS, Legal OS, and their patient/matter detail screens), built against the exact same vertical-locked API routes as web; these are written and syntax-verified but not yet exercised on a live device/simulator, which is the one thing still holding this at IN_PROGRESS rather than LIVE. FHIR/HL7/e-filing/e-signature/SSO and every other third-party integration are documented adapter interfaces with an honest not-configured stub, not live integrations. No HIPAA/ABA/eDiscovery compliance certification exists or is claimed.",
  },
  {
    number: 11,
    title: "Financial Services & Regulated Enterprise OS",
    status: ROADMAP_STATUS.LIVE,
    description:
      "A third and fourth vertical specialization of Inaya Business OS — Financial Services OS (hedge funds/asset managers), Private Capital OS (PE/VC), and Regulated Enterprise OS (cross-industry compliance for banks, insurers, pharma, and other regulated organizations) — sharing one platform core with Health OS and Legal OS. All ten phases of the SOW are now built.",
    securityStatement: "A framework or control mapping is never presented as a compliance certification — and a control with no test on file shows as \"unknown,\" never as passing.",
    features: [
      "Regulatory Framework Engine — pluggable reference mappings (NIST CSF 2.0, ISO 27001, SOC 2, DORA, GDPR, GLBA/Reg S-P, SEC IA) with an explicit compliance-is-not-certification disclaimer",
      "Compliance Control Library, Evidence vault, Findings & Remediation, versioned Policy Management, compliance exceptions, internal audit plans, and a Regulatory Examination Workspace with scoped one-time-use external examiner links",
      "Financial Entity Core — funds, entities, investors, counterparties, entity-scoped (not org-wide) permissions",
      "Investment Management — research provenance, investment thesis lifecycle, Investment Committee workflow, portfolio/position/exposure tracking, liquidity, valuation, performance",
      "Private Capital — deal CRM, screening scorecards, due diligence workspace, term sheets, cap-table ingest (not a transactional share registry), portfolio-company workspace, board management, value creation plans, fundraising, exits, SPVs",
      "Security & Resilience — vendor-risk monitoring, ICT asset inventory, BCP/DR, resilience testing, data residency, privileged access & break-glass, segregation-of-duties rules",
      "Role-specific AI copilots (CIO/COO/CCO/CRO/CFO/GC/analyst/deal-team/security/auditor) on the same guarded-execution infrastructure as every other AI tool in the app",
      "Integration Adapter Architecture — fund admin/custodian/prime broker/market-data/cap-table/KYC-AML/SSO, honest stub-by-default (configured:false) until a real credential exists",
      "Executive/Board Layer — Financial Services & Regulated Enterprise OS Homes, board reporting with the same publish-immutable discipline as policies",
      "External Data Rooms — investor, diligence, and audit rooms, generalizing the examiner-access pattern",
      "Enterprise Hardening — tamper-evident regulated export packages, pre-import migration validation",
      "Vertical-locked API across every phase — a general or mismatched-vertical org is rejected, not just hidden from",
    ],
    notes:
      "Live-verified end-to-end against the running app across every phase: control creation and activation, a failing test auto-opening a finding and walking its full state machine to closed, the dashboard's unknown/failing/passing distinction, the full policy lifecycle including the immutability guard and amend-creates-a-new-version behavior, an examiner magic-link's issue/exchange/one-time-use cycle, entity-scoped fund/deal visibility, and the board-report/export-package immutability guards. Mobile screens were added in December 2026. Not yet built: real third-party integrations (every adapter is a documented, honest not-configured stub). No compliance certification of any kind exists or is claimed.",
  },
  {
    number: 12,
    title: "Government & Public Sector Sovereign OS",
    status: ROADMAP_STATUS.IN_PROGRESS,
    description:
      "A fifth vertical specialization of Inaya Business OS, for government departments and agencies handling citizen, legal, financial, procurement, health, and operational data — sharing the same platform core as every other vertical above.",
    securityStatement: "Citizen-record visibility is assignment-based, not department-based — being in the right department, or even holding staff-level government access, is never enough on its own to see a specific person's record.",
    features: [
      "Citizen Records — need-to-know, assignment-based access, mirroring Health OS's care-team model exactly",
      "Case Management — a 6-state case workflow, optionally linked to a citizen record, with need-to-know inherited from that link",
      "Policy Knowledge Base — the same publish-immutable, versioned lifecycle as Regulated Enterprise OS's Policy Management",
      "A government-only stricter chain-of-custody rule — every document READ is logged, not just every write",
      "Break-glass emergency access — reused unchanged from the Financial/Regulated Enterprise SOW's cross-vertical privileged-access module",
      "Operations + Security Readiness dashboard — case KPIs and audit-chain integrity, always reported as separate honest panels, never a single fabricated score",
      "Government AI assistant — 6 read-only tools; need-to-know is enforced inside the tool itself, not just at the API layer, so it can never see more than the human it's acting for could",
      "Procurement/Contracts/Finance/HR/Tasks/Approvals — the same modules every other vertical already uses, now vertical-gated for Government orgs too",
      "5 stub-by-default government-system integration providers (civil/national ID registry, legacy government ERP, GIS/land records, public records portal, interagency data exchange)",
      "Vertical-locked API — a general or mismatched-vertical org is rejected, not just hidden from",
    ],
    notes:
      "Live-verified: the Government OS vertical option renders correctly in the org-creation flow, and every new API route is statically confirmed to lock to the government vertical. 51 new automated tests cover the two load-bearing properties (citizen-record access requires an actual assignment; a published policy knowledge base entry can never be mutated in place) plus case-workflow transition legality, dashboard honesty (unknown is never shown as passing), and AI tool need-to-know enforcement. Mobile screens were added in December 2026. Not yet done: a real pilot-agency onboarding, and any government-specific procurement rule beyond an explicitly informational, non-binding competitive-bid threshold flag. No government certification, accreditation, FedRAMP authorization, or jurisdiction-specific compliance claim exists or is claimed — that requires separate authorities entirely outside this codebase.",
  },
  {
    number: 13,
    title: "Storage Interoperability & Inaya Drive",
    status: ROADMAP_STATUS.LIVE,
    description:
      "Makes Business OS storage consumable through the exact tools an enterprise IT team already has — real AWS S3, Azure Blob, and Google Cloud Storage protocol compatibility, a real mounted drive letter on Windows and Linux, and a local migration tool that moves existing cloud data in — without rebuilding or weakening the encryption/sharding/DePIN pipeline underneath any of it.",
    securityStatement: "A signed URL or federated Google sign-in can never grant more access than the credential or membership it's built on already has — verified by adversarial test, not just by design intent.",
    features: [
      "Real AWS SigV4 (AWS4-HMAC-SHA256) and native Google Cloud Storage (GOOG4-HMAC-SHA256) request signing on one endpoint",
      "Real Azure Blob Shared Key compatibility, plus Microsoft Entra ID identity federation",
      "Google Sign-In as a direct authentication path for the storage endpoint itself, mapped to existing organization membership — no separate Google-only permission tier",
      "Temporary signed download URLs with real, tested expiration, tamper rejection, and method restriction",
      "Virtual-hosted bucket addressing (bucket-name-in-the-hostname, matching real AWS/GCS convention), off by default until an operator configures it",
      "Inaya Drive — a real Windows drive letter (WinFSP) and a real Linux mount (FUSE), including genuine empty-folder creation, file read/write, rename, and delete, all proven to survive a full mount-process restart",
      "Local Data Migration Agent — moves existing AWS S3, Azure Blob, or Google Cloud Storage data into Inaya, resumable and integrity-verified, with every credential staying on the operator's own machine (December 2026: also a desktop app for Windows, Mac and Linux, with a progress bar and mid-file resume)",
      "Compliance Evidence Exporter — a read-only, downloadable JSON/PDF evidence package built from the organization's own existing audit chain and storage protection settings, with a cryptographic export hash",
      "Validated against real, unmodified third-party tools: the AWS CLI, rclone, Terraform, and Google's own gcloud storage CLI",
      "Object tags/labels, a real independently-verifiable checksum on every upload, a one-click storage inventory export (JSON/CSV), bulk tag/retention/legal-hold operations across up to 1,000 objects, per-bucket storage analytics, and a read-only storage-credential policy analyzer",
    ],
    notes:
      "Live-verified end-to-end: real SigV4/GOOG4/Shared-Key signature verification, a real signed-URL adversarial test suite (including waiting for genuine wall-clock expiration, not a simulated clock), real Terraform init/apply/plan/destroy and rclone upload/sync/download runs against the live endpoint, and Inaya Drive mounted for real on both a Windows machine and a Linux kernel (WSL2) with a full helper-process kill-and-restart persistence proof. macOS Drive support is written but not yet compiled or tested on real Mac hardware — explicitly not claimed until it is. The September 2026 storage feature expansion (tags, checksum, inventory, batch operations, analytics, policy analyzer) is covered by 9 additional automated tests, with zero regressions to the 57 pre-existing storage tests — a genuine, previously-unnoticed misconfiguration in the Pinata backup-provider credential was also found and fixed along the way. No official AWS/Microsoft/Google partnership, certification, or full protocol parity is claimed anywhere; only what's been directly tested.",
  },
  {
    number: 14,
    title: "Evidence Graph & Digital Twin — Trusted Business Events and What-If Simulation",
    status: ROADMAP_STATUS.LIVE,
    description:
      "Connects existing invoices, purchase orders, purchase requests, and AI-proposed actions into one traceable Business Event — with a plain-language \"Why?\" explanation, a portable cryptographic-proof passport, and a read-only \"What If?\" simulator — then extends that same simulation discipline into a broader Digital Twin that can answer \"what would happen if a supplier became unavailable, an employee lost project access, a project was delayed, or a warehouse went offline\" using the organization's own real, already-connected data.",
    securityStatement: "A simulation can compute what a real change would affect, but it can never make that change happen — verified by tests that snapshot every touched record before and after, and confirm every one is left byte-for-byte identical.",
    features: [
      "Business Event model — references an existing invoice/PO/PR/AI-action by ID rather than copying it, department-scoped exactly like every other Business Operations record",
      "\"Why?\" explainability — permission-aware evidence resolution (a record you can't otherwise see is disclosed only as existing, never its contents), real AI-recommendation fields only, never internal model reasoning",
      "Business Event Passport — a JSON+PDF evidence package with an independently re-verifiable cryptographic manifest hash, reusing the same canonicalization the existing Compliance Evidence Exporter already uses",
      "\"What If?\" simulation for a single business decision, and a Digital Twin dependency graph for broader organizational scenarios — both read-only by construction, with zero import of any function that could actually execute a change",
      "Digital Twin scenarios: supplier unavailable, employee access removed, project delayed, warehouse unavailable — each honestly reports \"unknown\" for any consequence no real stored field can back, rather than inventing a plausible-sounding number",
      "Additive integration into Unified Search, the Activity Center digest, Trust Health, and manager notifications for high-risk events — none of it changing how those existing systems already worked",
    ],
    notes:
      "Live-verified: 47 tests for the Evidence Graph layer and 9 tests for the Digital Twin layer, all passing against the real database, with zero regressions to any pre-existing test suite. The single strongest test in both layers is the same: run every simulation/scenario type, snapshot every record it reads before and after, and assert byte-for-byte equality — proving a simulation can never silently become a real action. Cross-organization Digital Twins (e.g., one company privately checking another's fulfilment capacity without seeing their internal data) were researched — zero-knowledge proofs, secure multiparty computation, and trusted-execution options were all evaluated — and deliberately deferred rather than built, since no validated customer need for it exists yet and building that cryptography speculatively isn't justified. The Evidence Graph can now be seen as a picture on screen. Not yet built: versioned Twin snapshots and describing a scenario in your own words.",
  },
  {
    number: 15,
    title: "Modular Enterprise Adoption Layer — DirectSync, Data Room Templates, Cloud Backup Scheduler & What-If Studio",
    status: ROADMAP_STATUS.LIVE,
    description:
      "Four self-contained features that make the existing platform materially easier for a real company to adopt without changing how it already works — automatic local-folder backup, ready-made secure data-room templates, a recurring cloud-to-Inaya backup scheduler, and a visual front-end over the existing Digital Twin simulation layer — all built strictly on top of existing storage, permissions, audit, migration, and simulation infrastructure rather than as four disconnected new products.",
    securityStatement: "A local file's own delete action can never delete its backup, a rename can never create a duplicate remote copy, and a what-if simulation can never mutate a real record — each guarantee proven by a real, non-mocked automated test, not just asserted by design.",
    features: [
      "DirectSync — a background local-folder watcher inside the Inaya desktop app; automatically, incrementally uploads new/changed files via the existing S3-compatible API, duplicate-safe and resumable across restarts, reusing the same real S3 client Inaya Drive already uses",
      "Zero-Knowledge Data Room Templates — four ready-made room configurations (Fundraising, M&A, Legal Review, Web3 Due-Diligence) built on the existing Data Room, NDA, and audit infrastructure, not a second document-sharing system",
      "Smart Cloud Backup & Health Scheduler — recurring, incremental AWS S3/Azure Blob/Google Cloud Storage backup into Inaya, orchestrating the existing, already-tested migration engine rather than a second copy of it, with real size-verified integrity checks and a six-state health status",
      "Interactive What-If Scenario Studio — a Business OS view over the existing Digital Twin simulation API (not a second simulation engine), with scenario history, current-vs-simulated comparison, dependency impact, and integrity-hashed provenance",
      "A mandatory capability audit was produced and published before any of the four features was built, classifying every proposed capability as already-implemented, reusable, or a genuine gap — nothing here duplicates an existing system",
    ],
    notes:
      "Live-verified: Data Room Templates covered by 8 automated tests (zero regressions to the pre-existing external-data-room suite); Cloud Backup Scheduler by 12 tests, including a genuine end-to-end run through the real migration engine and real storage write path via Node's module-mocking (only the external cloud source is substituted); What-If Studio extends the existing, already-tested Digital Twin test suite with 2 additional tests. DirectSync is covered by 7 unit tests plus 1 real, non-mocked end-to-end test — a real folder watched, real files uploaded, real duplicate-safety, real rename, and real delete-preserves-remote-copy behavior, all run on real Windows hardware. DirectSync is tested on Windows and on Linux. A real bug — a rename only updating local bookkeeping without actually relocating the object in storage — was found by the end-to-end test and fixed before this stage was marked live.",
  },
  {
    number: 16,
    title: "Storage Control Plane & Terraform Provider — Volumes, Snapshots, Backup Policies, and Infrastructure-as-Code",
    status: ROADMAP_STATUS.LIVE,
    description:
      "An IBM Cloud VPC Storage-inspired control plane for Inaya's own storage — a unified resource registry (volumes and file shares), a real point-in-time snapshot engine, consistency groups, cross-org snapshot sharing, and a tag-driven automated backup policy engine — plus a real Terraform provider so an IT team can declare all of it as code, the same way they already automate their other cloud infrastructure.",
    securityStatement: "A capacity decrease is always rejected rather than silently ignored, a deleted backup policy stops being picked up by the automated cron sweep rather than continuing to run invisibly, and every automatic retention deletion is audited — none of it happens silently.",
    features: [
      "Storage Resource Registry — volumes and file shares as a real, taggable, resizable control-plane record, each backed by a real S3-compatible bucket, with a static, honest physicalCapability field stating plainly that Inaya has no compute/VM layer for a volume to physically attach to",
      "Volume attach/detach as a real reservation/lock mechanism, and file-share mount targets as declared bookkeeping — neither ever claims to be a physical device mount or a real NFS server",
      "Snapshot engine built entirely on existing S3-compatible object versioning — genuinely incremental at capture time (references, not copies), with a real, independently recomputable integrity hash, real copy-forward restore, consistency groups that honestly disclose a sequential (not atomic) capture boundary, cross-region copy, and cross-organization sharing that fails closed on wrong org, revocation, or expiry",
      "Automated backup policy engine — tag-selector-scoped policies with daily/weekly/monthly/long-term plans, real retention enforcement (oldest snapshots beyond a configured count are deleted, every deletion audited), and a six-state health status shared with the existing Cloud Backup Scheduler for a consistent operator experience",
      "terraform-provider-inaya — a real Go-based Terraform provider (inaya_storage_resource, inaya_snapshot, inaya_backup_policy, inaya_backup_plan) authenticated with an org API key, talking to a new bearer-token /api/public/v1/storage/* route namespace built specifically because Terraform runs headless and can't use the existing browser-session storage routes",
    ],
    notes:
      "Live-verified: 35 automated tests across the storage resource, snapshot, backup policy, and Digital Twin integration layers, all passing against the real database and real S3-compatible storage write path, plus the Terraform provider's full create/read/update/delete cycle run against a real local Inaya deployment with real MongoDB-backed state — not a dry run. That testing caught and fixed a real bug (the provider's computed health/created_at fields were briefly blank immediately after creation, before the next refresh). Not built: fast/accelerated restore (no backend primitive exists to make one honestly faster than a normal restore), real physical block-volume attach or real multi-client NFS mounting (structurally impossible without a compute layer Inaya doesn't have), and live interop validation against real IBM Cloud Object Storage (blocked on IBM's own account sign-up, not on anything left to build). The Terraform provider is not yet published to the Terraform Registry — it runs from a local build today.",
  },
  {
    number: 17,
    title: "Official Documentation Platform — Product Guides, API/SDK/CLI Reference, Search, and an OpenAPI Spec",
    status: ROADMAP_STATUS.LIVE,
    description:
      "An IBM Cloud Docs-inspired official documentation portal at inayanetwork.com/docs — real product guides, a hand-verified API/SDK/CLI reference, a real keyword search, release notes, and a downloadable OpenAPI spec, all built directly from the actual shipped implementation rather than aspirational copy.",
    securityStatement: "Every page's status badge (Live/Testnet/Beta/Planned/Deprecated) is enforced by the content loader itself — a page with a missing or invalid status fails to build rather than silently defaulting to a reassuring label.",
    features: [
      "Product Guides, API Reference (all 11 public/v1 endpoints), SDK Reference (all 5 published npm packages), and CLI Reference (all 3 published CLI tools) — every fact hand-verified against the real route files, package.json/README content, and exports, not generated or assumed",
      "A real markdown+frontmatter content engine with automatic table-of-contents generation, explicit related-doc cross-references, and a content loader that fails loudly on a missing field or duplicate slug rather than rendering a broken page",
      "A real client-side keyword search, kept deliberately separate from — and linking out to — the existing semantic AI Docs Assistant, which the new content was wired into as a new RAG source rather than a second AI stack",
      "A downloadable OpenAPI 3.0 spec generated directly from the same verified API reference data (no OpenAPI spec existed anywhere in this codebase before), validated with a real OpenAPI parser",
      "Release Notes rendered directly from this same roadmap's own stage data, so it can never drift into a second, hand-maintained changelog",
      "The site's first-ever \"Documentation\" navigation entry point — confirmed absent anywhere before this",
    ],
    notes:
      "Live-verified: 10 automated tests (frontmatter/slug/status validation, cross-reference integrity, and an OpenAPI-spec-matches-reference-data regression guard), a clean production build, and real browser verification including a genuine mobile-layout bug found and fixed (a search button overlapping its own placeholder text at narrow widths). Shipping this also surfaced and fixed an unrelated, pre-existing production issue: Vercel deployments had been silently failing for roughly 20 hours because a sibling local package's own dependencies were never installed in that environment — fixed with a postinstall hook, verified by simulating a clean install before shipping. Not built: a Tutorials/Solutions/FAQ-as-a-system content type, API/SDK/CLI drift checking against the live route files, a full CI validation/accessibility/SEO suite, an admin/governance interface, and an API playground — the SOW's own 15-phase plan spans well beyond this pass, and this stage covers Phases 0–3 plus slices of 4–7.",
  },
  {
    number: 18,
    title: "Mainframe & Legacy Data Access — Real-Time SQL Virtualization, a Connector Framework, and Real JDBC + ODBC Drivers",
    status: ROADMAP_STATUS.LIVE,
    description:
      "A Software AG CONNX-inspired live SQL virtualization layer: connect a data source, publish it as a versioned virtual schema, and query it in real time with standard SQL and standard client tooling — without moving the data or replacing the source system. A real connector framework, a real reference connector, and now a real RMS/OpenVMS connector proven against a genuine OpenVMS x86-64 instance.",
    securityStatement: "A query can only touch a table that has actually been published as a virtual table for that data source — an unpublished or unauthorized table fails closed with a real 403, never a silent partial result — and write operations are rejected outright rather than silently no-opped, since the gateway is read-only this pass.",
    features: [
      "Connector framework/SDK — a pluggable connector interface (isConfigured/testConnection/discoverMetadata/executeQuery/health/capabilities), following the same pattern already established by Inaya's storage pinning providers",
      "A real relational reference connector (Node's own node:sqlite) — real connection, real metadata discovery, real SQL execution, proven end-to-end",
      "A real RMS/OpenVMS connector (connectors/rmsOpenVms.js) — SSH + real DCL against a genuine OpenVMS x86-64 instance, since there's no ODBC/JDBC bridge for RMS without Oracle Rdb/DBMS; metadata discovery parses OpenVMS's own FDL output, not an invented schema; real record reads for text-organized sequential files, with fixed-format binary and indexed files honestly reported as needing a compiled OpenVMS-side reader",
      "An Adabas connector (connectors/adabas.js) — native ADATCP, no Software AG runtime needed; verified against real Adabas CE 7.5 (all demo files read in full, including multi-value fields, periodic groups and large objects) and cross-checked against Software AG's own Go client",
      "A mainframe record-file connector (connectors/mainframeFile.js) — VSAM and IMS unloads and sequential datasets fetched over SFTP, FTP, FTPS or z/OS FTP and decoded with the customer's COBOL copybook (EBCDIC code pages, packed/zoned/binary/floating point, OCCURS DEPENDING ON, REDEFINES); IMS segments become joinable tables. Tested with real GnuCOBOL and EBCDIC files over real SFTP/FTP/FTPS servers. Live VSAM/IMS access (CICS, IMS Connect) is not built: it needs a z/OS system",
      "Metadata & virtual schema engine — real schema discovery with explicit, versioned publishing; a re-import never silently overwrites a previously published schema",
      "SQL gateway — a real SQL parser, authorization against exactly what's been published, real query execution with row/timeout limits, and every query (succeeded, denied, or failed) audited to the same shared audit trail every other Inaya feature uses",
      "A real JDBC driver (jdbc-driver/) — a genuine, compiled java.sql.Driver implementation, tested end-to-end including a standalone-jar smoke test with zero other classpath dependencies",
      "A real ODBC driver (odbc-driver/) — a genuine, compiled Win32 DLL exporting 34 standard ODBC entry points, built with MinGW-w64 GCC against the real ODBC SDK, verified end-to-end (19/19 checks) by loading the compiled DLL directly, AND now proven to register and connect through the real Windows ODBC Driver Manager itself (the path Excel/Power BI actually use)",
      "A real REST API (/api/public/v1/data-sources/**) and Business OS admin UI (Data Sources + SQL Console tabs)",
    ],
    notes:
      "Live-verified: 11 automated tests for the connector/metadata/gateway layer, 7 automated JDBC integration tests, 19 automated ODBC direct-load tests, and 7 automated RMS/OpenVMS tests against a live OpenVMS instance. Real bugs found and fixed this pass, each confirmed against the real system: getting OpenVMS itself to boot under a hypervisor took five separate genuine firmware/controller/boot-order fixes; the RMS connector's SSH dependency broke Next.js's production bundling for every route that touches the connector registry; and getting the ODBC driver through the real Windows Driver Manager for the first time surfaced five more real bugs (a PowerShell script parameter colliding with a built-in variable, two connection-attribute handlers that hard-errored instead of no-opping, a DSN-resolution gap, and a missing mandatory ODBC Core function whose absence crashed the Driver Manager itself). ODBC registration and a real Driver-Manager-mediated connection are now proven; query execution through that same path still crashes, isolated via the Windows Event Log to a fault inside Microsoft's own odbc32.dll, not this driver — documented honestly as open. Added December 2026: the Adabas connector (verified against real Adabas CE) and the mainframe record-file connector for VSAM/IMS unloads (tested with real COBOL and EBCDIC files). Not built: live VSAM/IMS access (needs a genuine z/OS environment), write-back, and federated cross-source joins. See docs/mainframe-legacy-data-access-report.md for the full breakdown.",
  },
  {
    number: 19,
    title: "Sovereign NAS — an On-Premises SMB/NFS Storage Appliance Managed and Audited by Inaya",
    status: ROADMAP_STATUS.LIVE,
    description:
      "A control plane and appliance agent that turn a Linux machine into a managed on-premises file server: Windows, Mac and Linux computers use it like any office file server (SMB and NFS), while Inaya sets it up, controls who can open what, snapshots it, protects it from ransomware, backs it up and records every action in the tamper-evident audit trail. The office keeps working when the internet is down.",
    securityStatement: "Access fails closed: a share grants only what the person's organization membership, NAS role and folder permissions allow, and a revoked member is locked out on the appliance itself. Immutable (WORM) content cannot be deleted or changed, even by an administrator or root, until its retention date; governance mode needs an owner override with a recorded reason, compliance mode has no override at all.",
    features: [
      "SMB shares and NFSv4 exports generated from a spec, with fail-closed configuration validation and rollback, verified against a real Windows SMB client and the Linux kernel NFS client",
      "Storage pools on real RAID1 or single disks with Btrfs, disk inventory, guarded failure injection, replace/rebuild and scrub; a deliberately corrupted block is detected and the read fails rather than returning bad bytes",
      "Copy-on-write snapshots (manual, scheduled, retention) with file and share restore, and immutable snapshots and WORM shares that root-level deletion, modification and rename cannot defeat",
      "Identity and permissions tied to the organization: NAS accounts only for members holding a NAS role, groups, service accounts, password rotation, lockout policy, POSIX ACLs with explicit deny, department boundaries",
      "Quotas with warning/near-limit/hard-limit states, real file locking with plain-language lock explanations, and a recycle bin whose restore never silently overwrites",
      "Ransomware detection (change and delete ratios, extension changes, entropy jumps, ransom notes, failed logons, snapshot-deletion attempts) with automatic immutable snapshot, alert, time-limited lockdown and recovery from the last clean snapshot",
      "Backup with file-level dedup, resumable runs, read-back verification and restore drills; replication with manifest verification; recovery runbook",
      "Local autonomy: after an unclean restart the pools re-attach, mirrors reassemble and services start by themselves, with cloud reachability shown as degraded, not fatal",
      "49 API route files, an 18-section Business OS console and a background worker, reusing the existing permissions, audit chain, Evidence Graph, Digital Twin and encrypted storage",
    ],
    notes:
      "Implemented and tested end to end on ONE documented profile: a Linux VM appliance (Ubuntu 26.04, Samba, NFSv4.2, mdadm, Btrfs) with real disk failure, crash recovery and real Windows and Linux clients. NOT validated on physical hardware (SMART, temperature and UPS are reported UNKNOWN on virtual disks) — the largest remaining gap and the next step before selling hardware. December 2026: replication to a second machine over SSH (tested with an SSH server standing in for that machine), Active Directory and LDAP sign-in (tested against a real Samba AD domain controller and OpenLDAP) and Azure Blob backup (tested against Microsoft's Azurite emulator) were added. iSCSI, a local S3 gateway and Kubernetes CSI are not implemented; macOS clients are untested.",
  },
  {
    number: 20,
    title: "AI Security Workflow — One Checked, Recorded Checkpoint for Every Text AI in Inaya",
    status: ROADMAP_STATUS.LIVE,
    description:
      "A single AI Security Gateway that sits in front of Inaya's AI assistants so the AI cannot be tricked by hidden instructions, cannot leak personal data, and cannot act without permission. Every request passes identity, guardrails, model policy and monitoring, and every decision is recorded so a company can later see why something was allowed, warned, redacted, blocked or sent for human approval.",
    securityStatement: "Retrieved documents and user text are treated as untrusted data: instructions hidden inside them cannot widen permissions or trigger actions, and a risky AI action still goes through the existing human-approval flow (approval, then a 36-hour delay, then execution). The gateway blocks and records; it is strong protection, not a certification, and does not claim to make an AI model perfect.",
    features: [
      "Deterministic prompt-injection detection and personal/sensitive-data detection on user input and documents, before the model sees them",
      "A policy engine per organization (allow, warn, redact, block, require human approval), a model registry, and rate limiting wired into every route",
      "Decisions written to the existing tamper-evident audit chain and to the Evidence Graph as a new AI_SECURITY_CHECK subject — no second audit system",
      "Coverage of all six text AI routes: the business assistant, wallet assistant, security assistant, Learn assistant, documentation assistant and the OS chat",
      "An AI Security view in Inaya Business OS showing what each request was allowed to see, which checks ran and why one was blocked or redacted",
    ],
    notes:
      "Live-verified: 23/23 adversarial tests, and a real HTTP round trip against the running server in which a real injection attempt on the business assistant was blocked while normal chat was unaffected. Known boundaries: the voice assistant (speech goes browser to Gemini Live directly) is not gateway-covered; the documentation assistant streams with input-side checks only; routes that have no organization log without an organization audit chain. No independent security certification is claimed.",
  },
  {
    number: 21,
    title: "Native Document & Invoice Automation Engine — Generate, Approve, Store and Send Business Documents",
    status: ROADMAP_STATUS.LIVE,
    description:
      "One pipeline that creates professional business documents from the records Inaya already holds (Finance, CRM, Procurement): data, template, exact calculation, document, validation, approval, evidence, encrypted storage, secure delivery, verification. Nine document types run through the same engine: invoices (standard and professional layouts), purchase orders, quotations, receipts, customer statements, credit notes, debit notes, delivery notes and business reports.",
    securityStatement: "Documents are always derived from the authoritative records, never retyped; a template can contain no executable code; finalized documents are locked (Object Lock) and encrypted; every step is written to the audit chain and Evidence Graph. An AI proposal only ever produces a DRAFT that a person must approve.",
    features: [
      "Exact money handling: decimal parsing, per-currency exponents (USD/EUR/GBP/AED/PKR two decimals, JPY none, KWD/BHD/OMR three), rounding modes, pro-rata discount allocation, tax, shipping and fees, and a running balance on statements",
      "Type-specific rules: approved-only purchase orders, quotations from deals, receipts from approved payments, credit notes limited to the invoice, partial delivery notes, permission-scoped reports",
      "A safe template language: whitelisted fields and formats, controlled conditions, size and depth limits, no code execution and no template injection",
      "Approval and segregation of duties, evidence linking each document to its source records, encrypted sharded storage, and secure link delivery or identity-verified delivery through the Data Room",
      "Honest failure states (storage outage, renderer failure, evidence gap, delivery failure) with resumable jobs; a failed document never appears complete and keeps its allocated number for the retry",
      "Search, Business Brief, Activity Center and trust-health integration, permission-aware",
    ],
    notes:
      "Verified against the real database, including a storage-outage simulation and provider fallback. The Pinata plan limit blocked storage during testing; storage now falls back across configured providers. Live PDF generation, including Arabic and Urdu, was confirmed on the production site on 2026-09-27 (a bundler defect that broke every PDF export on Vercel was found by this live check and fixed the same day; see SQA-026 in the defect registry). A secure link is bearer access — the recipient's email is recorded, not verified, except in Data Room delivery. Country-specific e-invoicing formats are not built. Follow-up under investigation: one document-number ledger assertion in the lifecycle suite after an invoice cancel.",
  },
  {
    number: 22,
    title: "AI Business Operations Manager — Visual Automations, Approvals, Evidence and Notifications",
    status: ROADMAP_STATUS.LIVE,
    description:
      "A visual, node-based workflow builder inside Inaya Business OS. A company draws its own routines (a schedule, a webhook or an event as the trigger, then steps that read its own data, ask the AI to summarize or decide, send notifications, or wait for a person's approval), publishes them, and Inaya runs them on its own with a full step-by-step record. Ready-made templates cover daily business health, invoice follow-up, support escalation, and the Finance Operations Manager routine for the AI Bookkeeper.",
    securityStatement: "The AI reads only what the person who owns the automation may see, can suggest but never change records by itself, and every consequential step goes through the existing Controlled Actions approval flow. Connection credentials are stored encrypted, shown once and never returned, logged or audited.",
    features: [
      "A visual editor with validation, publishing, versions, and safe replay that never repeats an action",
      "Triggers: schedule, signed webhook, API key and event; a durable queue with retries, idempotency and stale-run recovery, driven by the existing cron (no second scheduler)",
      "Nodes for permission-scoped data, an AI agent with workflow-scoped memory, conditions, approvals, Slack and email notifications, and evidence",
      "Every run explains itself: inputs, decisions and the reason behind each step, linked into the Evidence Graph and the Business Event Passport",
      "Data readers and action nodes added by later features (support tickets, bookkeeping) through the same engine",
    ],
    notes:
      "Verified against the real database. Slack sending and Gmail delivery were each verified live from a published production workflow on 2026-09-26. A real external helpdesk product is NOT verified (tested against a local stand-in only).",
  },
  {
    number: 23,
    title: "Customer Portal & Customer Service — Tickets, Portal, SLAs, Knowledge Base, AI Assist, and Help & Support for Inaya Users",
    status: ROADMAP_STATUS.LIVE,
    description:
      "A complete support desk built into Inaya, on the customer and invoice records the company already has. Customers sign in to their own portal to raise tickets, attach files and follow the conversation; the company's team works them in a console with queues, assignment, business-hours SLAs that pause and resume correctly, saved replies, internal notes customers never see, a help centre with search, an AI helper that answers from the company's own articles with citations, satisfaction ratings, idea voting, analytics and an open API. Inaya's own users get Help & Support: Business OS members raise a ticket to Inaya's support desk, with an email copy to the support mailbox, and dApp visitors are pointed to the portal.",
    securityStatement: "One company's customers can never see another's, and one customer can never see another's tickets; internal notes never reach customers; the AI is untrusted input, cannot change anything by itself and hands over to a person when unsure. Every uploaded file is scanned for malware and stored encrypted; portal sign-in links are single-use and login never reveals whether an address exists.",
    features: [
      "Ticketing with routing, priority policy, business-hours SLAs (nights, weekends, holidays, time zones, pause/resume), macros, merge/relate, incidents and bulk actions",
      "A responsive, accessible customer portal at /portal/<name> with one-time-link sign-in (and company single sign-on via OpenID Connect with PKCE)",
      "A knowledge base with search, an AI answer helper with citations and human hand-off, ratings, ideas and voting, analytics that show honest empty states",
      "Open API with scoped API keys, signed webhooks (SSRF-safe) and export; a native workflow node and support data scope for Automations",
      "Help & Support: a Business OS view that files tickets in Inaya's own support desk from the verified account, five requests per hour, idempotent against double submission, with an email copy to the support mailbox (Reply-To set to the requester)",
    ],
    notes:
      "Verified against the real database; Help & Support verified by seven automated tests and a live production check of the endpoints. Reply by email has been live and checked since October 2026. NOT yet verified against real providers: single sign-on for the customer portal, and the outside malware scanner. To make Help & Support fully visible to dApp visitors, the Inaya Network organization's portal must be switched on in Customer Support settings.",
  },
  {
    number: 24,
    title: "Identity Integration — Microsoft Entra, Active Directory, SCIM, Rewst and MSP Multi-Tenancy",
    status: ROADMAP_STATUS.LIVE,
    description:
      "When a company hires, changes or dismisses someone in its own directory, Inaya follows automatically and can prove the person really lost access. Access is keyed to the provider's immutable identity, changes are planned, executed and verified, and a leaver's revocation is checked step by step: freeze, sessions, credentials, permissions, sharing and break-glass, with failed steps listed and retryable. Managed-service providers can look after several customer companies with strict separation.",
    securityStatement: "Nothing widens access silently: an owner can never be granted by a directory rule, administrator changes go through Controlled Actions, manual exceptions carry a recorded reason, and ambiguous identity matches fail closed. Webhooks require HTTPS, signature, timestamp, replay protection and tenant checks.",
    features: [
      "Joiner, mover and leaver lifecycle with dry-run, approval, idempotency and an evidence trail (audit chain and Evidence Graph)",
      "Standard SCIM 2.0 (Users and Groups) endpoints and an optional Microsoft Graph directory pull",
      "Six independently verified revocation steps with states PENDING / PARTIAL / COMPLETE / FAILED and retry of only the unverified steps",
      "Group and attribute mapping (versioned), temporary access, access reviews, orphan detection, manager replacement, incident restrict/restore, credential lifecycle",
      "MSP delegation with two-sided links and four delegated roles, re-verified on every request; a REST API and outbound events for automation platforms such as Rewst",
      "Reconciliation (MATCH / DRIFT / CONFLICT / UNRESOLVED) and an Identity & Access console (15 tabs) with no fabricated metrics",
      "A real, standalone on-prem Active Directory sync agent (ad-sync-agent/) — outbound-only LDAP to the customer's own DC, HTTPS to Inaya, never the reverse; real full and incremental sync via AD's own uSNChanged watermark, feeding the same signed webhook and unmodified engine already proven against Entra",
    ],
    notes:
      "Verified against a REAL Microsoft Entra tenant: the Graph directory pull, and the SCIM connection test, joiner and leaver as sent by Entra's own provisioning service, including a leaver with six verified revocation steps. Active Directory is now ALSO verified for real: a genuine Windows Server domain controller was stood up, a real test user (with mail/department/title) was created in it, and the new sync agent pulled her and pushed her through the unmodified engine end to end — PROCESSED, with real identity/membership records to show for it. Three real bugs were found and fixed along the way (tenantId derivation, AD's GeneralizedTime timestamp format, an async client-shutdown race that crashed the agent on Windows). NOT verified: group-membership push from Entra, Rewst (a paid product not available to test; Inaya works with any automation platform through its open API), Okta, and HR/PSA/RMM tools, which are built as generic adapters only. Documentation labels each integration VERIFIED, PARTIAL, UNVERIFIED, UNSUPPORTED or FUTURE.",
  },
  {
    number: 25,
    title: "AI Bookkeeper — Bank Statements, Bills and Receipts Matched, Categorized and Reconciled with Human Review",
    status: ROADMAP_STATUS.LIVE,
    description:
      "The AI reads bills, receipts and bank statements, works out what each is and which payments and invoices it matches, and sends anything doubtful or risky to a person. Statements are imported (CSV and OFX/QFX), documents arrive by upload, a signed email relay or WhatsApp, every extracted figure carries where it came from, and confidence is explained and configurable (default 99 percent).",
    securityStatement: "The AI never changes an invoice, expense or payment by itself: a person confirms a match, which records a payment and creates a DRAFT expense, and marking an invoice paid is only ever proposed through the existing Controlled Actions. Risk overrides confidence: a large or unusual payment always needs a manager, however sure the AI is. Text hidden inside a document is untrusted, lowers confidence below any automatic threshold and raises an anomaly.",
    features: [
      "Duplicate-safe bank statement import (CSV and OFX/QFX), document ingestion with malware scan, magic-byte checks, hashing and encrypted storage, and field extraction with provenance and arithmetic validation",
      "Categorization by rule, then approved mapping, then history, then AI; payment-to-bill and receipt-to-invoice matching including part payments, over/under payments, fees, one payment covering several invoices, currency differences, and purchase-order / goods-received / bill three-way match",
      "A review queue with ten actions (approve, reject, edit, re-match, split, merge, mark duplicate, request document, defer, escalate) that learns corrections without rewriting history",
      "Anomaly signals with mandatory wording (\"Potential anomaly detected: human review required\"), configurable and audited thresholds, reports (CSV), a month-end checklist that is explicitly not a statutory close, and read-only what-if scenarios labelled SIMULATED",
      "Business Insights, AI assistant tool, a Finance Operations Manager automation template, notifications, Evidence Graph and audit chain — all reusing existing systems, with no second ledger",
    ],
    notes:
      "Verified against the real database (flow, unit and security suites, including organization and department isolation, webhook signatures and replay, and hostile files). NOT verified against real outside accounts: live bank feeds (no provider is registered; import statements instead), a live email provider, a real WhatsApp Business account (tested against a stand-in for Meta), and OCR of images and scanned PDFs (no local OCR engine; depends on the AI model and is never auto-processed). Inaya has no general ledger and none was invented; no savings figures are estimated. Excel and PDF report exports are not offered.",
  },
  {
    number: 26,
    title: "Whole-Codebase Quality Review & Hardening — Independent SQA Across the Ecosystem",
    status: ROADMAP_STATUS.IN_PROGRESS,
    description:
      "An independent quality audit that deliberately tries to break Inaya rather than re-running existing tests: every API route is probed for access-control gaps, real client tools (the official AWS command line, rclone) are driven against Inaya's storage, and the money, bridge and payment flows are attacked. Each confirmed defect is reproduced, fixed and locked in with an automated regression test, and everything is recorded in a defect registry with severity, root cause and status. Phase one is delivered; the review is continuing across the remaining repositories.",
    securityStatement: "Findings are fixed without weakening permissions, changing public behavior unnecessarily or disabling tests. No 'bug-free' claim is made: the final report states what is ready, what carries evidence-backed risk and what could not be verified.",
    features: [
      "Critical bridge fix: the relayer now signs only messages the source blockchain really emitted (verified against the real contract), and public registration routes can no longer overwrite or forge transfers",
      "Card payments settle on-chain exactly once (a retried payment notification used to settle twice) and an unpaid checkout session can no longer identify a customer",
      "Storage fixes found with the real AWS command line: object names with spaces, brackets or non-ASCII characters authenticate; large uploads complete once; presigned URLs work; ranged reads pass client validation; the S3 ETag is the content MD5; writes fall back when one storage provider is blocked",
      "Access-control fixes: points, node assignment, the test faucet, the public node listing and anonymous endpoints; signatures with far-future timestamps no longer stay valid forever",
      "Two whole-product sweeps guard the result: no company can reach another company's data through any of 453 organization routes, and no other route changes anything for an anonymous visitor (225 routes); all cron routes refuse a wrong secret",
      "Test-suite health: the standard contract test run works again (175 passing), a test-runner hang that would freeze automated checks was fixed, and non-breaking dependency fixes were applied",
    ],
    notes:
      "In progress. Done: main dApp routes, bridge, payments, S3 layer against the AWS CLI and rclone, contract suite, dependency audit. Done in December 2026: Azure, Google Cloud Storage and Terraform against Inaya storage with their real tools; an attack test of every Business OS endpoint; many people acting at the same moment; a load test at 250 to 300 companies; and desktop apps on Windows, Mac and Linux machines. Still to do: more checks on real phones and hardware, and an outside audit of the smart contracts. The web framework was upgraded, and card customers are now recognized by a signed cookie. Recorded limit: file details listed by wallet address can be read without signing in, by design. Deleted objects now free their provider copy (S3 objects at once, other documents after a 30-day grace period). When one storage provider refuses a file, the next one takes it.",
  },
  {
    number: 27,
    title: "Managed Database, Document Intelligence & AI/ML Studio",
    status: ROADMAP_STATUS.LIVE,
    description:
      "A real, provisioned PostgreSQL database managed from inside Inaya Business OS; a general document-understanding studio that reads any document, not just invoices; and an AI workbench for cataloguing data, checking its quality, registering models, and running one governed piece of code at a time in an isolated, disposable sandbox.",
    securityStatement: "Provisioning a database and running code are owner/admin-only, rate-limited and fully audited. The sandbox never receives Inaya's own server secrets and has no internet access unless a person explicitly turns it on for one run. Inaya does not train AI models on its own infrastructure — registering a model tracks a real file a team already produced elsewhere.",
    features: [
      "Databases is being prepared and is not open to customers yet. Document Intelligence and AI/ML Studio are available now.",
      "Databases: provision, start, stop, list backups, restore to a point in time, and query a real PostgreSQL database through a real external provider (Supabase) — Inaya's own serverless hosting cannot run a database engine itself",
      "Databases (Dec 2026): read replicas in another region, read failover to a replica when the primary is down (the provider fails over writes itself with High Availability), and live metrics (connections, size, memory, disk, CPU) from the provider's Prometheus scrape. Built to Supabase's published API and tested at the network boundary; not yet run against a live paid project",
      "Document Intelligence: built-in readers for invoices, purchase orders, receipts and contracts, plus custom analyzers with a real draft-to-live lifecycle; every extracted field shows its confidence and whether it was actually found in the document's own text",
      "Human corrections are added to the record, never overwriting the original extraction",
      "AI/ML Studio: a data and model catalogue verified against real sources, automatic data-quality checks, a model registry with real artifact hashing, and named evaluation metrics reported separately, never as one score",
      "A single governed way to run one Python or Node.js snippet in a fresh, network-off-by-default sandbox that is destroyed the instant it finishes — deliberately not a persistent notebook",
    ],
    notes:
      "Document Intelligence and AI/ML Studio are live. Databases is built and tested, and will open after its provider account is set up. 26 real tests passing across all three workstreams, including live runs against a real, disposable cloud sandbox created and destroyed for each test — not simulated. A real bug (an Evidence Graph collection-name mismatch) was found and fixed by the tests before shipping. Not built: REGEX-type data-quality rules (the reference SQL connector has no portable REGEXP).",
  },
  {
    number: 28,
    title: "Secure Collaboration & Enterprise Governance — Competitive Expansion",
    status: ROADMAP_STATUS.IN_PROGRESS,
    description:
      "A competitive-expansion layer inspired by the strongest patterns of two well-known products — private end-to-end encrypted collaboration (chat, notes, sharing), and the controls a large organization needs (governance, classification, device management, compliance readiness) — built inside Inaya's existing encrypted storage and permission model rather than as a separate product. Each capability is switched on per organization, within the package that includes it (device inventory is on by default for Business and Enterprise).",
    securityStatement:
      "Chat and notes are end-to-end encrypted on the device; an administrator cannot read them. Nothing here is claimed as a government certification or an independently audited cryptographic protocol unless it actually is one.",
    groups: [
      {
        title: "Secure Chat & Notes",
        items: [
          "End-to-end encrypted chat on the MLS group-messaging standard (RFC 9420)",
          "Contacts, groups, organization-wide chats, mute, archive, unread counts",
          "Encrypted attachments, device-local drafts and search",
          "Optional chat backup, locked with your own passphrase, so your messages move with you to a new browser or laptop",
          "Encrypted notes with history, tags and sharing",
        ],
      },
      {
        title: "Sharing & Governance",
        items: [
          "Expiring, password-protected, watermarked and revocable share links",
          "Secure external file requests and file locks",
          "Classification, data-loss rules, retention and legal hold",
          "Data Room 2.0 and a secure document viewer",
        ],
      },
      {
        title: "Devices & Infrastructure",
        items: [
          "Device inventory, trust/block/revoke, ransomware behavior signals",
          "Endpoint backup with restore jobs",
          "Sovereign Gateway — an on-premises connector agent for a company's own file servers",
          "Site replication, Microsoft 365/Outlook integration, customer portal file requests",
        ],
      },
      {
        title: "Compliance & Developer Tools",
        items: [
          "Readiness against the NIST 800-53 control catalogue (no certification claimed)",
          "Customer-managed encryption keys",
          "Webhooks, admin dashboard, branding, unified search",
          "Public API, SDK, and CLI coverage for all of the above",
        ],
      },
    ],
    notes:
      "Built across 26 workstreams and deployed to the live website behind feature flags, 3–5 October 2026 (from 26 November 2026 several are limited to the packages that include them). Honest ledger of 114 tracked deliverables: 49 finished and independently checked against the real database and, where there's a screen, a real browser; 35 built and tested in code but not yet proven against a real outside system; 27 partly built; 3 not built at that time (mobile chat and push notifications). Phone notifications for decisions were added in December 2026; chat in the mobile app is still to come. The Sovereign Gateway, NTFS/Active-Directory folder-permission bridge, high-availability site replication, and Microsoft 365/Outlook integration are built and tested but not yet proven against a real company file server or a real Microsoft 365 tenant. The chat protocol's open-source library implementation has not had an independent security audit. The project's own final verification report states plainly that the SOW is not yet complete — this stage stays IN_PROGRESS until it is.",
  },
  {
    number: 29,
    title: "Post-Quantum Security, Private Meetings & Device Protection — Internxt-Inspired Expansion",
    status: ROADMAP_STATUS.IN_PROGRESS,
    description:
      "A delta scope on top of the Competitive Expansion above, inspired by another well-known product's strongest ideas: future-proof encryption key establishment, a private local device cleaner, private video meetings, and one coherent view over the backup system Inaya already had. Nothing here duplicates an existing system — the first engineering step was a full audit of what already existed, and every new piece extends it.",
    securityStatement:
      "The post-quantum layer protects key establishment, not file content — AES-256 remains the content cipher, unchanged. Meeting media never touches an Inaya server (peer-to-peer by design, not routed through a middle server). Nothing here is described as quantum-safe, zero-access, or fully end-to-end encrypted beyond what is actually implemented and tested.",
    groups: [
      {
        title: "Post-Quantum Cryptography",
        items: [
          "In use in the apps since December 2026: new file requests, Secure Notes, Secure Chat conversations and Inaya Code keys are locked with an elliptic-curve key and ML-KEM-768 together, so both must be broken to open them. Everything locked before still opens as before. Meetings and digital signatures don't use it yet",
          "A hybrid ML-KEM-768 + X25519 key-establishment layer (the NIST-standardized successor to what competitors market as \"Kyber\"), combined through a domain-separated HKDF — never a bare hash of two secrets concatenated together",
          "A versioned envelope format and a device key registry, with no private key ever leaving the device it was generated on",
          "An algorithm-agile extension of the existing file-sharing primitive — classical, hybrid, or PQC-required, with a policy that refuses to silently downgrade",
          "Device revocation now also revokes that device's PQC key in the same action",
        ],
      },
      {
        title: "Inaya Cleaner",
        items: [
          "A local-first scan for temporary and duplicate files, built into the existing desktop app rather than a separate application",
          "A platform-specific protected-path list so system, application and Inaya's own files can never be touched",
          "Trash, not permanent delete, by default — reviewed and confirmed before anything is removed",
          "A warning (never a silent skip) when a file is inside a folder actively protected by backup",
        ],
      },
      {
        title: "Inaya Meet",
        items: [
          "Private, peer-to-peer video meetings — media flows directly between participants' browsers, never through an Inaya server",
          "A lobby with host approval, server-enforced moderator controls (lock, end, remove, mute request)",
          "Four guest-access modes, including a named-invite list verified by a one-time emailed code",
          "In-call chat reuses the existing Secure Chat system rather than a second messaging engine, and is ephemeral by default",
          "A public join link for guests with no Inaya account, plus desktop (native window) and mobile (join screen) support",
        ],
      },
      {
        title: "Device Protection",
        items: [
          "Backup, Sync, Cleaner and Device status consolidated into one surface instead of four scattered screens",
          "A per-device PQC-capability badge and backup-health badge",
          "A full audit of the 8 existing backup-related files found nearly everything Internxt-style already existed — the only new work was reconciliation, not a second backup engine",
        ],
      },
    ],
    notes:
      "Post-quantum cryptography and Computer Backup reconciliation are complete and verified (127/127 SDK cryptography tests, including official ML-KEM test vectors and adversarial downgrade/tamper cases). Cleaner is built and tested (9/9 real filesystem tests on Windows); the live round trip through the compiled desktop app's native command bridge was attempted but not completed in this environment. Meet is functionally complete — 28 server-side tests passing, including every guest-access mode and server-enforced PQC-downgrade rejection — and was verified against a real running server in a real browser, a pass that found and fixed two genuine bugs (a pre-existing crash affecting any user, and a Meet-specific false error for anyone without a camera). What Meet still needs, honestly: a real two-person video call with real cameras, and a real phone running the mobile build — both need real hardware this engineering environment cannot provide. This stage stays IN_PROGRESS until that real-world test happens.",
  },
  {
    number: 30,
    title: "Sovereign Infrastructure Fabric — Bring-Your-Own-Hardware Compute",
    status: ROADMAP_STATUS.LIVE,
    description:
      "Inaya could always store and protect files, but had no way to actually run compute for a customer. This stage closes that gap: a customer connects their own computer (or a rented server) and it comes online as real, managed infrastructure — their own private slice of cloud-like compute, running on hardware they own, not shared with anyone else. Built independently, inspired by how BYOH providers like Spinifex approach the problem, reusing Inaya's existing security, permissions and activity-logging rather than a second stack.",
    securityStatement:
      "Each connected node authenticates with its own signed-request credential, never a shared password, and can be revoked at any time. Each customer's virtual machines sit in their own isolated network with default-drop firewall rules. TPM and confidential-compute hardware is detected and reported, never claimed as in use beyond what's verified — see what's explicitly not built below.",
    groups: [
      {
        title: "Compute, storage & networking",
        items: [
          "Real QEMU/KVM virtual machines on a customer's own connected hardware — create, start, stop, restart, delete, confirmed by a real guest OS genuinely booting and coming online with its own network address, not just an engine starting and stopping",
          "Real qcow2 block storage, written and read back byte-for-byte, with image-backed overlay disks for fast VM creation",
          "A private, isolated network per customer with default-drop nftables rules and NAT so guests reach the internet safely without reaching each other",
          "An Infrastructure console in Inaya Business OS showing connected nodes, VMs, capacity, clusters, load balancers and access keys, with real Terraform provider support (3 compute resources, separate from the earlier storage-only provider)",
        ],
      },
      {
        title: "AWS CLI compatibility",
        items: [
          "The real, official `aws` command-line tool — not a lookalike — authenticated with a real Inaya-issued key pair and real SigV4 request signing, genuinely creating, listing, starting, stopping and terminating virtual machines on a customer's own hardware",
          "A working subset only: instance and volume lifecycle plus VPCs. S3, IAM and autoscaling are not included — never claimed as \"full AWS compatibility\"",
        ],
      },
      {
        title: "Load balancing",
        items: [
          "A real HAProxy process per load balancer, run on the customer's own node, spreading real TCP connections round-robin across healthy backends and surviving a live configuration change without dropping traffic",
          "TCP-level only today — no HTTP-aware routing yet, and no AWS-compatible load-balancer API",
        ],
      },
      {
        title: "Kubernetes",
        items: [
          "Real upstream Kubernetes (k3s, not a custom orchestrator) installed on real guest VMs this stage creates, with a working kubeconfig handed to the customer's own `kubectl` — proven by `kubectl get nodes` showing real nodes Ready and a real test pod reaching Running",
          "This required building real guest OS boot from scratch as new groundwork — the first VM in this project to ever boot and come online, now reused by every capability above",
        ],
      },
      {
        title: "Hardware detection",
        items: [
          "Honest detection and reporting of whether a connected node has a TPM security chip or a confidential-compute CPU feature (SEV/TDX) — detection only, same precedent as existing GPU detection",
          "Not yet built: GPU passthrough (needs a dedicated GPU host this environment can't test against), TPM-backed node identity, and actual SEV/TDX-encrypted VM execution",
        ],
      },
    ],
    notes:
      "Built in two rounds and tested against real hardware throughout, not just written and assumed to work — a real VM, a real disk, a real VPC, a real `aws` CLI call, a real HAProxy round-trip, and a real k3s cluster were each exercised end to end on a real QEMU/KVM host. 82+ automated tests pass (30 Rust, 52 Node.js). Real hardware testing caught and fixed 7 genuine bugs a code review alone would have missed, including a pre-existing camelCase/snake_case wire-format mismatch in the node scheduler's capacity comparison (fixed at the customer's own request) and an SSH protocol ordering bug that silently truncated longer guest responses. Explicitly not built: GPU passthrough, full AWS coverage (S3/IAM/autoscaling), HTTP-aware load balancing, and TPM-backed identity or real SEV/TDX execution — each deferred for a stated, concrete reason, not silently skipped.",
  },
  {
    number: 31,
    title: "Education OS — Schools and Colleges",
    status: ROADMAP_STATUS.LIVE,
    description:
      "The seventh industry vertical of Inaya Business OS, for small and mid-sized schools, colleges and academies in Pakistan, India, Bangladesh and the UAE. It runs in ERP mode alongside the existing Finance, HR and Documents modules, and is built around the three things schools asked to keep safe: students' personal data, fee payments, and documents.",
    securityStatement:
      "Guardian contact details, home addresses, national ID numbers and medical notes are encrypted before they are stored, and a teacher can only open the records of students in the classes they are assigned to, with ID numbers masked.",
    groups: [
      {
        title: "Student and guardian data",
        items: [
          "Student register with guardians, encrypted at the field level (AES-256-GCM); name, admission number and class stay searchable",
          "Role-based views: principal and admissions see the full record, accounts see contact details only, a class teacher sees masked ID numbers and no address; anyone else is refused",
          "ID formats for B-Form/CNIC, Aadhaar (last 4 digits only, never the full number), APAAR, Bangladesh birth registration/NID, Emirates ID and passport",
          "Every opening of a student record, every mark change and every payment is written to the tamper-evident audit chain",
          "Student data export (JSON) and erasure on request; erasure removes personal data and keeps the fee ledger under an anonymised name",
          "Document checklist per student, linked to files in Documents, which are encrypted on the uploader's device",
        ],
      },
      {
        title: "Fees and payments",
        items: [
          "Fee structures with fee heads, in PKR, INR, BDT or AED, stored as whole minor units",
          "Fee invoices generated per period without ever billing a student twice for the same period",
          "Concessions (sibling, merit, staff child, need-based, scholarship) that need a second person to approve",
          "Payment recording that can't overpay an invoice, sequential receipt numbers, printable receipts, and reversals with a reason instead of deletions",
          "Late fees, an overdue list with days overdue, and collection totals by payment method",
        ],
      },
      {
        title: "School operations",
        items: [
          "Academic years, classes and sections, subjects, and teacher assignments",
          "Admissions pipeline from application to enrolment",
          "Daily attendance registers; teachers can correct a register for 3 days, after that only the principal",
          "Exams and report cards: results are locked once published, and a change needs the principal and a reason, with the old mark kept",
          "Read-only parent links (30 days by default, 90 at most) showing fees, attendance and published results only; revocable, logged, and dead on erasure",
          "Education AI assistant with 6 read-only tools that see only what the person asking could see",
        ],
      },
    ],
    notes:
      "Verified with 14 automated tests against the real database (encryption at rest, per-role views, duplicate billing, overpayment, self-approval, publish lock, parent-link contents, revocation and erasure) plus a static check that every Education OS API path is locked to the education vertical; the screens and the parent page were checked in a running app. Not yet built: online fee collection through a payment gateway (fees are recorded, not collected online), SMS/WhatsApp fee reminders, timetables, transport and hostel, and mobile screens. No claim is made of compliance with India's DPDP Act, the UAE PDPL, or Pakistani or Bangladeshi data-protection law; the features help a school meet its own obligations.",
  },
  {
    number: 32,
    title: "Appointments & Email Marketing — Online Booking, Team Calendars, Campaigns and Follow-ups",
    status: ROADMAP_STATUS.LIVE,
    description:
      "An online booking calendar and a mass email marketing tool inside Inaya Business OS, both connected to the CRM, so an enquiry becomes a lead, a booking, a meeting on the customer's record and a follow-up campaign without leaving Inaya. Included in the Business and Enterprise packages.",
    securityStatement:
      "Customer phone numbers, meeting notes and calendar addresses are encrypted before they are stored, staff email addresses never appear on public booking pages, and every marketing email carries a one-click unsubscribe that is honoured for good.",
    groups: [
      {
        title: "Appointment calendar",
        items: [
          "A public booking page per company: service, optional choice of person, and a time shown in the visitor's own time zone, plus an enquiry form",
          "Confirmation with a calendar invite and a private link to reschedule or cancel; the link changes whenever the appointment moves",
          "Staff working hours, time off, buffers, notice, booking window, daily limits and round-robin assignment; double bookings refused",
          "Day, week and month views for yourself, the team or a department, with total, completed, upcoming-today and customers-engaged cards",
          "Two-way Google Calendar and Outlook sync: each person signs in to their own calendar, appointments are written to it and kept up to date, and busy times there block bookings. A private calendar address still works for people who prefer not to connect an account",
          "Email reminders, encrypted notes and attachments, Inaya Meet links, and the meeting outcome written to the CRM record",
        ],
      },
      {
        title: "Email marketing",
        items: [
          "A four-step builder (design, audience, review, send) with five starter templates and personalisation",
          "CRM segments, including inactive customers for re-engagement and people who have or haven't booked",
          "Two-person approval, one-off or repeating schedules, and test sends to colleagues",
          "Follow-up sequences after an enquiry, a meeting or a campaign that stop on unsubscribe, bounce or booking",
          "Opens, clicks, bounces, unsubscribes and top links per campaign, against open-rate and click-through targets",
          "A separate sending domain, one-click unsubscribe, the sender's postal address, and automatic suppression of bounces and complaints",
        ],
      },
      {
        title: "Everywhere",
        items: [
          "Web, mobile app (agenda and approvals) and public API endpoints",
          "Workflow node and ready-made automations for enquiry nurture and after-meeting follow-up",
          "The AI Business Assistant can answer calendar, enquiry and campaign questions",
        ],
      },
    ],
    notes:
      "Verified with automated tests against the real database (booking, double-booking refusal, encryption at rest, reschedule and cancel links, reminders, CRM logging, the calendar feed, two-person approval, delivery, bounce and complaint suppression, tracking, unsubscribe and sequences) and checked in a running app. Campaign sending starts once the separate marketing sending domain is connected. SMS reminders are built but off because no SMS provider is connected, so reminders go by email.",
  },
  {
    number: 33,
    title: "Hospitality OS — Reservations, Tables, Menu, Stock and Daily Operations for Restaurants",
    status: ROADMAP_STATUS.LIVE,
    description:
      "An industry edition of Inaya Business OS for restaurants, cafes, caterers and cloud kitchens. It connects reservations and guests to the CRM, recipes and wastage to Inventory, reorders to Procurement, shifts to HR and guest campaigns to the Campaigns module, instead of being a separate restaurant app.",
    securityStatement:
      "Every action is checked on the server by role and by location, guest contact details and staff notes are hidden from service staff, the public booking page shows only free times, and reservations, price and allergen changes, wastage and stock counts are written to the tamper-evident audit chain.",
    groups: [
      {
        title: "Front of house",
        items: [
          "Locations with opening hours, closures, time zone, currency and a reservation policy",
          "Seating areas and tables, combinable tables and temporary closures",
          "Reservations by phone, in person, walk-in or an online booking page, with a table chosen automatically and double bookings refused",
          "A guest limit per time slot, a live floor view and a waitlist that suggests the next party that fits, with a likely wait worked out from how long similar parties actually waited",
          "Order from the table: a QR code per table opens the live menu; orders go to the kitchen and guests pay at the till",
          "Confirmation, change, cancellation and reminder emails, and a private link for guests to view or cancel",
        ],
      },
      {
        title: "Guests",
        items: [
          "Guests are CRM contacts: completed visits, feedback and preferences on the customer record",
          "Phone-only matches are reviewed by a manager, never merged automatically",
          "Marketing opt-in recorded separately from the booking, and a 'guest visits' audience in Campaigns",
          "Export and erase a guest's data",
        ],
      },
      {
        title: "Kitchen and stock",
        items: [
          "Menus, categories, items, options (edited with a simple form), dietary labels and allergens, reviewed and published by a manager",
          "Dishes linked to the Inaya till: every sale takes one portion of the recipe's ingredients out of stock and records the food cost",
          "A kitchen display: till and table orders, oldest first, moved through preparing, ready and served",
          "Recipes from Inventory ingredients with versions, stock coverage and an estimated cost only when every price is known",
          "Wastage with reasons and approval, stock counts, reorder suggestions that draft purchase requests, and delivery checks",
        ],
      },
      {
        title: "Daily operations",
        items: [
          "Weekly roster with publishing, unavailability, approved leave from HR and shift swaps",
          "Opening and closing checklists with due times and required evidence",
          "Guest complaints and operational incidents with assignment and escalation",
          "Reports with metric definitions, read-only AI assistant tools and four automation templates",
        ],
      },
    ],
    notes:
      "Verified with automated tests against the real database, including simultaneous booking attempts, capacity limits, role and location access, other-company isolation and the public booking page. December 2026: the kitchen display, table ordering and recipe stock deduction from Inaya POS sales were added and tested. Online card payments and deposits, other POS systems and two-way calendar sync are not offered.",
  },
  {
    number: 34,
    title: "Launch Readiness — Package Activation, Invoices, Data Export, Daily Backups and Built-in Help",
    status: ROADMAP_STATUS.LIVE,
    description:
      "Everything a paying company needs before the public launch on 1 January 2027: a clear way to request and pay for a package without a card, invoices from our side, a copy of all its data on demand, daily backups, and help inside the Workspace that can fix common problems on the spot.",
    securityStatement:
      "A company's workspace stays closed until its package is paid and activated. The data download is limited to owners and admins, backups are encrypted before they are stored, and the support assistant can only make a short list of safe account fixes, each recorded in the activity log; anything else goes to a person.",
    groups: [
      {
        title: "Packages and billing",
        items: [
          "Request a package from inside the Workspace with your contact details and how you will pay (bank transfer, NayaPay for USD and PKR, or a card payment link on larger invoices); a confirmation email arrives straight away",
          "Prices in USD, EUR (Europe), GBP (UK) or PKR (Pakistan), with the pilot discount and setup fee shown before you send",
          "Numbered PDF invoices with the payment details, emailed in one click by the Inaya team",
          "The workspace opens as soon as the payment is confirmed, and the company is emailed when its package is active",
          "Extra users on top of a package, up to each package's limit, and upgrades to a larger package",
        ],
      },
      {
        title: "Your data",
        items: [
          "Owners and admins can download all of the company's records and documents as one ZIP file from Billing",
          "Company records are backed up every day, encrypted, with a restore that only adds missing records and never overwrites",
        ],
      },
      {
        title: "Help",
        items: [
          "A support assistant in the Workspace Help panel that checks your account, explains what is wrong in plain words and, once an owner or admin says yes, fixes common problems such as a missing company name, the wrong business type or a lost invitation",
          "Problems it cannot fix are emailed to the support team with the details, and the team replies within one working day",
          "A step-by-step setup guide, downloadable from the Workspace and the website",
        ],
      },
    ],
    notes:
      "Verified with automated tests and in a running app. Payment is confirmed by the Inaya team when the transfer arrives, not by an automatic payment gateway.",
  },
  {
    number: 35,
    title: "License Manager — Package Licences, Payment Reminders, Grace Period and Suspension",
    status: ROADMAP_STATUS.LIVE,
    description:
      "Every company has a licence tied to its package and billing cycle, so access follows payment automatically and fairly, with plenty of warning before anything is paused.",
    securityStatement:
      "Only the Inaya founder account can change licences, and every change is recorded. A suspended company keeps access to Billing, Help & Support and its full data export, so it can always pay or take its data.",
    groups: [
      {
        title: "Licences and reminders",
        items: [
          "A licence per company with its package, billing cycle and next payment date (Pakistan time)",
          "Payment reminders by email and in the app before the due date",
          "A 14-day grace period after a missed payment, with a daily notice counting down the days left",
        ],
      },
      {
        title: "Suspension and return",
        items: [
          "Automatic suspension when the grace period ends, with Billing, Help and the data export still open",
          "Access returns as soon as the payment is confirmed, with an email to the company",
          "A licence report and export for the Inaya team",
        ],
      },
    ],
    notes: "Verified with automated tests, including the daily countdown notices, one suspension notice per billing contact and reactivation.",
  },
  {
    number: 36,
    title: "Ransomware Protection & Recovery — Immutable Snapshots, Tripwires and Tested Rollback",
    status: ROADMAP_STATUS.LIVE,
    description:
      "If ransomware reaches a company's files, Inaya can spot it, stop it spreading and roll the files back to a clean point in time, so the company restores its data instead of paying a ransom.",
    securityStatement:
      "Protected copies cannot be changed or deleted by an attacker using the company's own access, and recovery is tested end to end in a controlled demonstration rather than only promised.",
    groups: [
      {
        title: "Protection",
        items: [
          "Immutable snapshots and point-in-time rollback for business files, switched on by default",
          "A hidden decoy file in every storage bucket that raises the alarm the moment it is touched",
          "Protection for data that already existed before the feature was switched on",
          "Off-site copies of network storage (Sovereign NAS) by default",
        ],
      },
      {
        title: "Recovery",
        items: [
          "Restore to a clean point in time from the Security & Resilience screens",
          "An Enterprise Resilience Demonstration on a synthetic company in an isolated environment, with a published demo video",
        ],
      },
    ],
    notes: "The demonstration rehearsal found three defects, which were fixed before release.",
  },
  {
    number: 37,
    title: "Inaya Commerce — Point of Sale, Returns, Shifts, Orders and Commerce Reporting",
    status: ROADMAP_STATUS.LIVE,
    description:
      "A full shop counter inside the same system as the office: every sale updates stock, the books, the customer's history and the cash drawer at once.",
    securityStatement:
      "Prices and taxes are worked out on the server, never trusted from the till. Discounts or price changes above a cashier's limit need a supervisor or manager to approve them from their own screen, and every sale, refund, void and drawer opening is recorded.",
    groups: [
      {
        title: "At the counter",
        items: [
          "Sell by scanning, searching or tapping, with configurable tax (for example Pakistan sales tax or UK VAT)",
          "Cash, bank transfer and other payments, split payments and cash rounding",
          "Returns, exchanges and voids linked to the original sale, with approvals",
          "Parked sales, receipts to print, email or save as PDF",
        ],
      },
      {
        title: "Shifts and orders",
        items: [
          "Registers and shifts with an opening float, cash in and out, and a counted close that flags differences",
          "Sales orders from quote to delivery, with stock reservations and customer deposits",
          "Commerce reports with drill-down to every transaction",
        ],
      },
    ],
    notes: "Verified with automated tests against the real database and in a running app.",
  },
  {
    number: 38,
    title: "Stock Control — Availability, Transfers, Counts, Purchasing and Replenishment",
    status: ROADMAP_STATUS.LIVE,
    description: "One accurate picture of stock across every branch and warehouse, so a shop never sells what it does not have.",
    securityStatement: "Every stock change is a recorded movement; concurrent sales cannot oversell, and corrections need a reason.",
    groups: [
      {
        title: "Stock",
        items: [
          "Stock in hand per branch, with low and out-of-stock flags",
          "Transfers between branches that arrive only when received",
          "Stock counts with approved differences",
          "Purchasing and replenishment suggestions from sales",
        ],
      },
    ],
    notes: "Verified with automated tests, including simultaneous sales of the last item.",
  },
  {
    number: 39,
    title: "Customer Growth — Promotions, Loyalty Points, Gift Cards and Store Credit",
    status: ROADMAP_STATUS.LIVE,
    description: "Tools that bring customers back, used automatically at the shop counter.",
    securityStatement: "Gift cards and store credit are treated as money owed to the customer until they are spent; card codes are never stored in readable form.",
    groups: [
      {
        title: "Growth",
        items: [
          "Promotions and coupon codes, applied automatically when a cart qualifies",
          "Loyalty points and member discounts",
          "Gift cards and store credit as tenders at the till",
          "Customer segments for campaigns",
        ],
      },
    ],
    notes: "Verified with automated tests.",
  },
  {
    number: 40,
    title: "Online Selling — Your Own Web Store and Two-Way Shopify & WooCommerce Sync",
    status: ROADMAP_STATUS.LIVE,
    description: "Sell online from the same products, stock and books as the shop: an Inaya web store, plus a Shopify or WooCommerce store the company already has.",
    securityStatement: "Card payments go through the company's own Stripe or Safepay account; Inaya never holds the money. Store keys are kept encrypted.",
    groups: [
      {
        title: "Online",
        items: [
          "An Inaya web store with the company's branding, delivery options and bank transfer or cash on delivery",
          "Card payments through the company's own Stripe or Safepay account",
          "WooCommerce: products matched, stock sent and orders brought in once each",
          "Shopify: the same sync, connected by installing the Inaya app",
        ],
      },
    ],
    notes: "WooCommerce and Shopify sync were verified with real test stores. One-click Shopify installation for every shop is waiting for Shopify's app review.",
  },
  {
    number: 41,
    title: "Workforce & Branches — Rotas, Clock-In, Commissions, Branch Access and Manage Users",
    status: ROADMAP_STATUS.LIVE,
    description: "Run the people side of a multi-branch business: who works where and when, and what each person may see and do.",
    securityStatement: "Branch access is enforced on the server: a person only reaches the branches they are assigned, even through a direct link. Only admins change access, and every change is recorded.",
    groups: [
      {
        title: "People and branches",
        items: [
          "Weekly rotas per branch, clock-in and clock-out at a branch",
          "Sales commissions worked out from the till",
          "Opening and closing checklists",
          "Manage users: role templates, module permissions and assigned branches",
        ],
      },
    ],
    notes: "Verified with automated tests, including cross-branch access attempts.",
  },
  {
    number: 42,
    title: "Commerce Pricing, Commerce Starter and Suggest an Improvement",
    status: ROADMAP_STATUS.LIVE,
    description: "Clear Commerce prices for every size of business, and a way for customers to shape what we build next.",
    securityStatement: "Plan limits apply only to new companies on the new prices; existing customers are never blocked.",
    groups: [
      {
        title: "Pricing",
        items: [
          "Commerce Starter on Professional ($49 / PKR 8,000 a month), the Commerce add-on on Business ($79 / PKR 12,000) and a Business + Commerce bundle ($269 / PKR 40,000)",
          "Commerce included in Enterprise, with unlimited branches and tills and three connected stores",
          "Extra branches and tills when a company grows",
          "Extra 1,000 online-order blocks ($15 / PKR 2,500), monthly or for one month only, up to three a month",
        ],
      },
      {
        title: "Ideas",
        items: [
          "Suggest an improvement from inside the Workspace, with voting on other companies' ideas",
          "Ideas planned into development sprints, with a notice when an idea is planned and when it ships",
        ],
      },
    ],
    notes: "Live on the pricing page and in the Workspace.",
  },
  {
    number: 43,
    title: "Till Hardware and Offline Selling (Beta)",
    status: ROADMAP_STATUS.LIVE,
    description: "The till keeps selling cash sales when the internet drops, and works with everyday shop hardware. In Beta with our first pilot shops, who confirm each feature on their own equipment.",
    securityStatement: "Offline sales are signed and kept encrypted on the till, then checked again by the server before they reach the books; anything that does not match goes to the manager, never straight into the books.",
    groups: [
      {
        title: "Offline selling",
        items: [
          "Cash sales at shelf prices during an internet outage, even after a restart (desktop app 0.3.1)",
          "Every offline sale recorded exactly once when the connection returns",
          "An Offline review list for the manager",
        ],
      },
      {
        title: "Hardware (desktop app)",
        items: [
          "Silent receipt printing on USB or network printers (80 mm and 58 mm) and full A4 or A5 receipts on laser printers",
          "Cash drawers through the printer, a USB trigger box or a network controller, with every opening recorded",
          "Barcode labels for any printer, plus Zebra and TSC / Xprinter label printers",
          "Camera scanning, and a phone as a wireless scanner for a computer till",
        ],
      },
    ],
    notes: "Verified with automated failure tests and printer emulators; phone scanning was also confirmed on a real Android phone. Beta until pilot shops confirm each item on real hardware.",
  },
  {
    number: 44,
    title: "Inaya Business OS — New Name, Modern Look and User Guide",
    status: ROADMAP_STATUS.LIVE,
    description: "The Business Workspace is now Inaya Business OS, a Business Operations Platform: run your whole business on one connected system.",
    securityStatement: "A new name and look only; companies, data and sign-in are unchanged.",
    groups: [
      {
        title: "Identity and look",
        items: [
          "New name and landing page: back office, front office and online selling, with ransomware resilience",
          "A modern look across every screen, plus a new Calm theme",
          "A 36-page illustrated user guide in plain language",
        ],
      },
    ],
    notes: "Live on inayanetwork.com/business.",
  },
  {
    number: 45,
    title: "Why Inaya Business OS — Differentiators, Comparison and AI Walkthrough",
    status: ROADMAP_STATUS.LIVE,
    description: "One page that explains what Inaya Business OS does, what makes it different, and how it compares with the tools businesses use today.",
    securityStatement: "The optional AI walkthrough only uses what a visitor types in; nothing is stored against a company.",
    groups: [
      {
        title: "The page",
        items: [
          "Differentiators: back office, front office and online selling on one connected system, with ransomware resilience",
          "A comparison with Odoo, Shopify, Lightspeed, Zoho and Cin7, with sources",
          "An optional AI walkthrough for a visitor's own business, with a spoken explainer",
        ],
      },
    ],
    notes: "Live on inayanetwork.com/business/why-inaya.",
  },
  {
    number: 46,
    title: "Inaya Connect — WhatsApp Business & AI Gateway",
    status: ROADMAP_STATUS.LIVE,
    description: "A company's own WhatsApp Business number connected to the whole Business OS: one team inbox, answers about the business on WhatsApp, and bills and files sent on WhatsApp landing in the right place.",
    securityStatement: "Official WhatsApp Cloud API only. Every message must carry a valid Meta signature for that company's number; keys are encrypted and never shown again; staff answers follow each person's permissions and WhatsApp is read-only; customers' own records are shared only after an email code.",
    groups: [
      {
        title: "For the team",
        items: [
          "Link a phone in one tap (or by QR code), then ask about sales, stock, work and repair orders, orders waiting to go out and today's rota",
          "Bills, invoices and receipts sent on WhatsApp go to AI Bookkeeper as drafts, recognised from the caption or by AI from the image",
          "Other files saved in a dated Inaya Connect folder, with an email to the sender giving the path and a link",
        ],
      },
      {
        title: "For customers",
        items: [
          "One shared inbox: reply, take over or resume the assistant, assign, internal notes and one-click Support Desk tickets",
          "Greeting, business hours and after-hours replies; STOP and START respected",
          "An optional customer assistant: help-article answers, and a customer's own orders, repairs, appointments and invoices after a 6-digit email code",
        ],
      },
    ],
    notes: "Payslips on WhatsApp (27 Nov 2026): Payroll sends each employee's password-locked payslip PDF through the company's own approved document template. Included in the Business and Enterprise plans; verified live on our own WhatsApp number on 26 November 2026. Setup is guided in the customer's own Meta account; one-click sign-up follows Meta Tech Provider status.",
  },
  {
    number: 47,
    title: "Payroll and Local Currencies: Payslips, Tax, Loans, Bank Files and 22 Currencies",
    status: ROADMAP_STATUS.LIVE,
    description: "Monthly payroll on top of HR, clock-in and leave: salary structures, allowances and deductions, overtime from clock-ins, unpaid leave, loans and advances, country tax and contribution rules the company reviews and confirms, a second-person approval, payslips employees view and download, password-locked PDFs by email and WhatsApp, bank files and the ledger entry. Books and payroll in 22 currencies, including the Gulf, South-East Asia and Central Asia.",
    securityStatement: "Salary, bank and tax details are encrypted field by field; whoever prepares a payroll can't approve it; an employee sees only their own payslips; emailed and WhatsApp payslips open only with the employee's own payslip password, which HR never sees. Inaya calculates from confirmed rules and never files taxes.",
    groups: [
      { title: "Country rules", items: ["Pakistan: tax year 2027 salaried slabs, EOBI, provident fund, provincial social security", "UAE: end-of-service gratuity, GPSSA for nationals, WPS salary file (SIF)", "Saudi Arabia: GOSI (annuities, SANED, occupational hazards) and end-of-service award; Qatar: social insurance for Qataris and end-of-service gratuity", "United States: federal withholding (Publication 15-T 2026), social security, Medicare, FUTA, your state rate", "Kazakhstan, Uzbekistan and Azerbaijan 2026 rules; any other country with your own rates"] },
      { title: "Running payroll", items: ["Prepare, recalculate, submit, approve by a second person, mark paid", "Loans and advances repaid by instalments", "Bank transfer file (CSV) and the ledger entry posted automatically"] },
      { title: "Payslips", items: ["My payslips with Download PDF on web, desktop and Android", "Password-locked PDF by email and on WhatsApp through Inaya Connect"] },
    ],
    notes: "Included in Business and Enterprise; a $35 / PKR 7,500 a month add-on for Professional (owner decision 27 Nov 2026). Live-verified on 29 November 2026 on Inaya's own company: a November payroll prepared by the owner, approved and paid by a second person, posted to the books, and the password-locked payslip emailed and opened. Pay and tax from earlier in the tax year (staff who join mid-year, or companies switching to Inaya mid-year) now count towards the year's tax. The WhatsApp payslip waits on the company's own Meta template approval.",
  },
  {
    number: 48,
    title: "Microsoft Power BI Integration",
    status: ROADMAP_STATUS.LIVE,
    description: "A Power BI connector for Inaya Business OS: install it, choose Get data > Inaya Business OS, sign in the same way as Inaya and approve. Power BI then loads 17 datasets across sales, stock, purchasing, finance, HR and work orders, with a starter report and scheduled refresh in the Power BI cloud service through a gateway.",
    securityStatement: "Read-only; every person sees only the datasets and branches their Inaya role allows; OAuth 2.0 with PKCE and rotating tokens; disconnecting in Inaya stops the next refresh; every connection and dataset read is in the audit trail.",
    groups: [
      { title: "For analysts", items: ["17 datasets with clean names and types", "Starter report: 5 pages, 18 tables, 23 measures", "Power BI Desktop and cloud refresh through the on-premises data gateway"] },
      { title: "For admins", items: ["Admin > Integrations > Microsoft Power BI: every connection, last use and instant disconnect", "Members blocked until the owner allows them"] },
    ],
    notes: "Included in Enterprise; a $79 / PKR 10,000 a month add-on for Business. Live-tested 26-27 November 2026 on Power BI Desktop and a Power BI cloud refresh through a gateway.",
  },
  {
    number: 49,
    title: "AI Gateway: Claude and ChatGPT on Your Inaya Data",
    status: ROADMAP_STATUS.LIVE,
    description: "Connect Claude or ChatGPT to Inaya Business OS as a custom connector, sign in with a magic link, passkey or company SSO, and ask about live sales, stock, finance, payroll, work orders and more. 143 AI tools cover all 89 modules, each with a written exposure decision. New AI tools for Sales/POS, stock, work orders and payroll also power Inaya's own assistant.",
    securityStatement: "OAuth 2.1 with PKCE; the assistant sees only what the person can see in Inaya, checked again on every call; it can never pay, refund, mark invoices paid, change people or permissions, run SQL or read encrypted chat; disconnecting stops the next call; every call is in the audit trail without storing questions or answers.",
    groups: [
      { title: "Permission levels", items: ["Read (default)", "Draft: nothing saved or sent", "Request approval: a person accepts it in Inaya (Enterprise)", "Change: owners, admins, Finance Controllers and area managers, with preview, confirm, 100 a day and Undo (Enterprise)"] },
      { title: "For admins", items: ["Admin > Integrations > AI Assistants: setup steps, company policy switches, every connection, AI changes with Undo, recent activity", "New Finance Controller role (finance only, above manager)"] },
      { title: "Assistants", items: ["Claude on the web and desktop, synced to mobile", "ChatGPT on the web", "Gemini planned for March 2027"] },
    ],
    notes: "Included in Enterprise (2,000 calls per person a day); a $99 / PKR 12,000 a month add-on for Business (read and draft, 500 a day). Live-tested 28-29 November 2026 with Claude and with ChatGPT (on a Free account): connect, sign in, live answers, disconnect and reconnect. Released to customers 29 November 2026.",
  },
  {
    number: 50,
    title: "Payroll and Tax Provider Integrations",
    status: ROADMAP_STATUS.LIVE,
    description: "Keep the payroll and tax services you already use. Inaya brings in Employment Hero pay runs, matches staff by email, checks each run against the books and posts it once, and warns about double payroll. For UK companies it syncs HMRC VAT periods, prepares the 9-box return from Inaya's sales and expenses, and files it with HMRC after a second person approves. Claude and ChatGPT can read all of it through the AI Gateway.",
    securityStatement: "Provider keys and HMRC tokens are encrypted and never shown again; whoever prepares a VAT return can't approve it; the draft must match HMRC's period exactly; approved figures are locked and filed only once; HMRC's fraud-prevention data is sent with every call.",
    groups: [
      { title: "Now", items: ["Employment Hero Payroll (UK, Australia, New Zealand, Singapore, Malaysia)", "HMRC VAT, Making Tax Digital", "Prepare and export a VAT working as CSV or JSON"] },
      { title: "After March 2027", items: ["Deel Global Payroll", "Avalara AvaTax (US sales tax)", "HMRC live filing (needs the registered company)"] },
    ],
    notes: "Comes with the AI Gateway: included in Enterprise, part of the Business add-on. HMRC VAT filing live-tested in HMRC's sandbox on 29 November 2026 (form bundle 587570347592). Employment Hero live sync waits on a customer or trial key.",
  },
  {
    number: 51,
    title: "Quality Control and Available-to-Promise in Inventory",
    status: ROADMAP_STATUS.LIVE,
    description: "One rule for what you can sell or promise at each branch, used by the till, sales orders, the web store, Shopify, WooCommerce and Inaya Connect: usable stock is on hand minus anything awaiting inspection, on hold, damaged, rejected or expired, and available-to-promise is usable stock minus what is reserved. Goods can be inspected before they are sold, and an order that can't be promised says why and when more is expected.",
    securityStatement: "Nothing is cancelled, written off or returned automatically: people decide. A second approval must come from a different quality manager, every decision is recorded and can be reversed once without rewriting history, and branch access applies to every read and write.",
    groups: [
      { title: "Availability", items: ["Inventory > Availability: on hand, held back, promised and still available, per branch", "In-transit and incoming stock shown as projected, never as available today", "Expired batches never sold or picked", "Order promise check: shortfall, the reason, other branches with stock, and the next purchase order"] },
      { title: "Quality", items: ["Inspections for purchase receipts, customer returns and transfers, with sampling and checklists", "Holds, quarantine and a second approval by a different manager", "Alerts for slow inspections, stock on hold, expiry, orders at risk and supplier rejections", "Nine reports, including supplier quality and blocked orders"] },
    ],
    notes: "Released 7 December 2026. The availability rule applies to every company. Quality control is included in Enterprise and is a $29 / €29 / £25 / PKR 5,000 a month add-on on Professional and Business.",
  },
  {
    number: 52,
    title: "December 2026: Your Own Storage, Faster Restores, Company Sign-in for the NAS, and Euro and Pound Prices",
    status: ROADMAP_STATUS.LIVE,
    description: "A round of improvements for IT teams and for customers outside Pakistan: keep a bucket's data in the company's own S3-compatible storage, restore and clone snapshots without re-uploading, give the office NAS a copy at a second site and company sign-in, and pay in euros or pounds.",
    securityStatement: "Data sent to a company's own storage is still encrypted and split with the company's own key before it leaves Inaya, so the provider only sees ciphertext. Only owners and admins can route a bucket, and only to a storage connection that passed its own write, read and delete test. NAS directory join passwords are passed through and never stored.",
    groups: [
      { title: "Storage", items: ["Route a bucket to the company's own S3-compatible storage (AWS S3 in a chosen region, MinIO, Ceph, Wasabi and others)", "Fast snapshot restore, copy and clone that reuse the stored encrypted pieces", "Deleted documents can be restored for 30 days, then their stored bytes are removed (legal holds and retention dates are respected)"] },
      { title: "Sovereign NAS", items: ["Replication to a second machine over SSH, checksum-verified", "Active Directory and LDAP sign-in for shares", "Azure Blob Storage as a backup target"] },
      { title: "Billing and apps", items: ["Prices in euros for Europe and pounds for the UK (excluding VAT)", "Card payment link on larger invoices, alongside bank transfer and NayaPay", "Mac desktop app for Apple Silicon and Intel", "User guide version 4, with Mac and restaurant sections"] },
    ],
    notes: "Live 8 December 2026. Tested with automated tests against real software: NAS replication with an SSH server standing in for the second machine, directory sign-in against a real Samba AD domain controller and OpenLDAP, Azure against Microsoft's Azurite emulator. Not yet run with a customer's own Microsoft domain or a live Azure account.",
  },
  {
    number: 53,
    title: "December 2026: Screenshots and Videos in Help, a Business AI for Every Module, and Customization Studio",
    status: ROADMAP_STATUS.LIVE,
    description: "Customers can show the problem instead of describing it: the + button in Help adds a screenshot or a short video, and with their permission the AI support assistant reads it. The Business AI inside the workspace now answers questions about every module a person can open. Customization Studio lets a company set its own colours, logo, words, Home cards and custom fields.",
    securityStatement: "The AI looks at a screenshot or video only when the person ticks the box, every time. Images are re-encoded and videos have location and device data removed before storage; files are scanned, stored privately and deleted after 24 hours unless attached to a ticket. Every Business AI tool reads through the module's own access rules, and anything that would change a record is proposed for a person to approve.",
    groups: [
      { title: "Screenshots and videos in Help", items: ["+ button: image or screenshot, or a video (MP4, MOV or WebM, up to 60 seconds and 50 MB)", "Cover parts of an image before sending", "The AI reads them only with permission, and asks you to cover passwords it sees", "Files go with the ticket so the support team can see or play them", "The same + button in every company's own customer portal: assistant chat, new requests and replies (off until the company switches it on)", "Pictures on help articles: staff add them as drafts and a reviewer approves them", "Analytics card: files received and refused, AI reads, AI time, estimated AI cost and how many reached the team"] },
      { title: "Business AI", items: ["Answers about sales, shop counter, customer growth, online store, tickets, work orders, purchasing, supplier payments, stock, stock control, production, accounting, staff, time, rota, commissions, payroll, documents, tasks, reports, security, compliance, storage, integrations, Customization Studio and the industry editions", "Reads only what the person may see"] },
      { title: "Customization Studio", items: ["Emails to customers and suppliers can come from your own address (Business and Enterprise)", "Company colours, logo, fonts, words and Home cards, with draft, preview, publish and roll back", "Brand on invoices, receipts, quotes and reports", "Custom fields on customers, suppliers, products, employees and orders", "A hint under Publish explains it turns on after Save draft & preview"] },
    ],
    notes: "Live 13 December 2026; customer portal, help-article pictures and the usage numbers added 15 December. Tested end to end with the real AI on a test copy and on the live site (it read a screenshot and named the real cause of the error), and it refuses images showing a password. Still to do: the first help pictures (waiting for review) and checks on real phones and tablets. Live screen sharing needs a separate approval.",
  },
  {
    number: 54,
    title: "December 2026: Switch to Inaya, Data Import, Status Page, US Phone Support and the Migration Agent App",
    status: ROADMAP_STATUS.LIVE,
    description: "Everything a new company needs to move in and trust the service: bring the whole company over from its old system in one go, or import lists from a spreadsheet; see the live health of the service on a public status page; call a US support line; and move files from AWS, Azure or Google Cloud with a desktop app.",
    securityStatement: "A success manager can run Switch to Inaya only with the owner's permission, and every step is recorded. Attached documents are stored encrypted with the company's own key. The Migration Agent keeps cloud keys on the customer's own computer and never sends them to Inaya. The second backup copy is encrypted and private.",
    groups: [
      { title: "Moving in", items: ["Switch to Inaya: customers, suppliers, products, account names and types, open invoices and bills, sales history and attached documents in one go, big moves in parts", "Choose which department the records go into when a company has more than one", "Import data: products, customers, suppliers, opening stock, employees and opening balances from CSV or Excel, with a column check and preview", "Set up your company checklist that ticks itself from real data"] },
      { title: "Trust and support", items: ["Public status page at /status with five areas, measured every minute", "Daily backup with a second encrypted copy kept 14 days, and a restore check that rebuilds every record", "US phone support, Monday to Saturday 8:00 AM to 8:00 PM New York time, with click-to-call and phone-call tickets", "Expired invitations can ask for a new link"] },
      { title: "Apps and partners", items: ["Inaya Migration Agent desktop app for Windows, Mac and Linux: progress bar, time left, Stop, and resume mid-file", "Payroll rules for Saudi Arabia and Qatar", "Affiliate and Partner Program: applications, terms and referral links (annual and monthly plans)", "Portals with AI assistants for sales partners, success managers and finance operations"] },
    ],
    notes: "Live 15 to 21 December 2026. Switch to Inaya and the department picker are covered by automated tests against a real database and were used in a success manager's practice demo. The Migration Agent is tested with simulated clouds (including a dropped upload that resumes) and built on all three systems by GitHub; it has not yet been run against a customer's real AWS, Azure or Google account.",
  },
  {
    number: 55,
    title: "ERX (Enterprise Resource Execution): Problems Found in Your Records, Fixed After You Approve",
    status: ROADMAP_STATUS.IN_PROGRESS,
    description: "ERP records your business. ERX helps run it. Inaya looks through a company's own records, finds what needs attention, shows the numbers behind it and prepares one step. A person approves, and Inaya creates the record in the right module and follows it to the result. Example: a branch will run out of milk before the supplier can deliver, so Inaya proposes a transfer from the main warehouse.",
    securityStatement: "Off until an owner or admin turns the beta on, and every check starts switched off. Approval uses the approver's own permissions, and stock, limits and permissions are read again just before anything is created. Paying suppliers, payroll, access changes, and sending or receiving stock always stay with a person. Every decision is in the company's audit trail.",
    groups: [
      { title: "Built and tested", items: ["Branch shortages: a transfer from another branch first, then a draft purchase request in whole packs", "Bank lines matched to one invoice, with unclear lines left for a person", "Paid web orders and customer orders nobody has started, and shifts without enough people", "Buying: the supplier order, the email to the supplier, the delivery and the bill, shown as one case that stops when a price or a quantity differs", "Payment reminders in the company's own wording, customer orders reserved and started, and open shifts offered to staff who are free", "Rules for all 105 modules, each with its own automated test. For each check the owner chooses what happens: open a task, tell people, run a What-If check or start an automation, and where it fits do the work or write the email", "Your own rules: say when and what should happen, for 41 kinds of records in 29 modules, with your own Studio fields", "What-If and the Digital Twin: ask what would be hit before you decide, or let a rule run the check", "Email for urgent decisions and one daily summary for the rest, and approval through the AI assistant with a check before anything runs"] },
      { title: "Control", items: ["Four settings per workflow: observe only, recommend, approve, or act by itself within limits the owner sets", "By itself, only if the owner allows it: stock transfers, internal steps, reminders in approved wording, small orders to a known supplier, and a bank line that fits exactly one invoice", "Pause one workflow or stop everything at once", "Measures: accepted, dismissed and why, held back, and what was asked for against what arrived"] },
      { title: "Still to do", items: ["What the first companies in the beta tell us"] },
    ],
    notes: "Open beta since 23 December 2026 for Professional, Business and Enterprise, free during the beta. Tested in our demo company with fictional data and by automated tests against a real database. It isn't on sale.",
  },
  {
    number: 56,
    title: "Inaya Code: A Private Home for Your Code, Encrypted Before It Reaches Us",
    status: ROADMAP_STATUS.LIVE,
    description: "Companies can keep their code in Inaya with full history, invite their team and work with normal git or with an app for Windows, Mac and Linux. The code is encrypted on the customer's own device before it is sent. We don't have the key, so we can't read it.",
    securityStatement: "Keys are made and kept on the customer's devices. Each person saves a backup file and the company saves a recovery file, because we can't reset a lost key. Uploads that carry a private key are refused. Deleting a project removes it from storage straight away, and its key disappears from our backups within 14 days.",
    groups: [
      { title: "Built and tested", items: ["Projects, history, comparing versions and search in the browser", "Invite codes, joining from a phone, access codes for each computer and changing the company key", "Big files up to 5 GB each with Git LFS", "Apps for Windows, Mac and Linux, and a command line for developers", "A version for one person or a small team on the Inaya dApp, with the encrypted files on IPFS", "More storage by the month or by the year"] },
      { title: "New in December 2026", items: ["Inaya Code AI: ask about the files you pick. It suggests a change and a developer presses Apply. An add-on, with your own AI key as an option", "Builds and tests on your own GitHub account or your own computer"] },
      { title: "Still to do", items: ["A review by an outside security expert"] },
    ],
    notes: "Part of the Business and Enterprise packages with 20 GB free. The dApp version has 1 GB free.",
  },
  {
    number: 57,
    title: "Planning & Control: Eleven Screens That Complete the ERP",
    status: ROADMAP_STATUS.LIVE,
    description: "Budgets and month-end, quotes and contracts, shipping, manufacturing, quality, project control, service contracts, vehicles and maps, hiring and reviews, reports and forms, and privacy requests. They use the products, customers, suppliers, invoices and employees a company already has in Inaya.",
    securityStatement: "Each person sees what their role and department allow. A second person approves hours, tax returns, design changes and contracts. Suppliers, customers and applicants open private pages that show only their own data. Keys for outside services are stored encrypted and never shown again.",
    groups: [
      { title: "Money and buying", items: ["Budgets, a 13 week cash forecast, cash flow and closed months", "Fixed assets with monthly depreciation, income spread over time, tax returns and group accounts", "Requests for quotes that suppliers answer on their own page, contracts with reminders, and spending analysis"] },
      { title: "Making, moving and quality", items: ["Material planning on every level, a schedule per machine, shop floor reports and design changes", "Shipments with a tracking page, delivery trips, planning between branches, RFID, consignment and customs papers", "Quality problems, corrective actions, control charts, measuring tools and safety plans"] },
      { title: "Projects, people and service", items: ["Time charts, hours, costs, invoices, subcontractors and profit per project", "Open positions with a public page, reviews, courses, benefits and a staff plan", "Service contracts, equipment readings, vehicles, a map, and Facebook and Instagram messages in one inbox"] },
      { title: "Security score and tighter access", items: ["A security score out of 100 for your own company, with what to do next, and a Monday email if the owner wants it", "One page with every key and connected app, people who left but still have something open, and roles that should be with two people", "An outside accountant or auditor who sees only the books, until a date; cost prices and margins hidden from staff; the company opened only from chosen countries or offices"] },
      { title: "Sales planning, reports in words and attendance files", items: ["Sales forecast by month, person and area, with targets, and which campaign brought in which sales", "A report explained in a few plain sentences, a QR code on printed documents that opens the document again, and times from an attendance machine's file (beta)"] },
      { title: "Data and privacy", items: ["A report builder, forms for a website, predictions and a nightly copy to the company's own storage", "Privacy requests, consents, data breaches and name checks against public lists", "An open API for these records, a shop for business customers, and field work without internet"] },
      { title: "Still to do", items: ["App Store version for iPhone, after the Apple developer account in March 2027", "Filing tax returns directly with more tax offices"] },
    ],
    notes: "Manufacturing, quality, project control, shipping and maintenance are part of Business ERP and Enterprise; the others start at Business, and privacy requests are in every package. Tested by automated tests against a real database and in a demo company with fictional data. Bank connections, live delivery prices, supplier shops and social messages need the company's own account with that service.",
  },
  {
    number: 58,
    title: "December 2026: Six Packages, a New Business ERP Tier, and Elite for Larger Companies",
    status: ROADMAP_STATUS.LIVE,
    description: "The packages were rebuilt around what companies actually buy. There are now six, from one person starting out to a company of 250 and more, with a tier for companies that make, move or maintain things, and a tier for larger companies that want the work done with them rather than handed over. Every package is paid by bank transfer or NayaPay, with no card needed, and yearly billing saves 17 per cent.",
    securityStatement: "Prices, limits and what each package includes are the same for everyone and published on the pricing page; nothing is quoted privately. A package change never alters a company's data, keys or access, and seat and storage limits are enforced by the same checks that were already in place.",
    groups: [
      {
        title: "The six packages",
        items: [
          "Starter, $7.99 a month or $79 a year: 2 users, 250 GB, for one person or a very small team",
          "Professional, $39 a month or $390 a year: 5 users, 500 GB, finance, inventory and HR, and one industry edition",
          "Business, $199 a month or $1,990 a year: 10 users, 5 TB, payroll, appointments, API, and 20 GB of private code storage in Inaya Code",
          "Business ERP, $299 a month or $2,990 a year: everything in Business, plus manufacturing, quality, project control, shipping, maintenance and vehicles",
          "Enterprise, $799 a month or $7,990 a year: up to 25 users, 10 TB, single sign-on, custom retention, and Inaya Code DevOps and Power BI included",
          "Elite, $1,299 a month or $12,990 a year for 50 users and rising with headcount: everything in Enterprise with Inaya Commerce, a custom demo built around the company's own process, migration, three walkthroughs for managers, staff and administrators, and a named support contact",
        ],
      },
      {
        title: "Add-ons instead of a bigger package",
        items: [
          "Professional can take single Business features on their own: payroll, appointments, email campaigns, Inaya Connect, a client portal, a custom domain, API access, extra storage, and quality control",
          "Business and above can add the AI Gateway for ChatGPT and Claude, Inaya Code Team or DevOps, Inaya Code AI, and Microsoft Power BI",
          "Prices are published in US dollars, euros, pounds and Pakistani rupees",
        ],
      },
      {
        title: "Setting up",
        items: [
          "A one-time setup fee covers data import, configuration and training: $99 on Starter, $299 on Professional, $599 on Business and Business ERP, $1,499 on Enterprise, and $2,999 up to 100 users or $4,999 up to 250 on Elite",
          "Companies above 250 users are tested at their own size before a price is agreed",
        ],
      },
    ],
    notes: "Live since 26 December 2026 on the pricing page. Prices exclude VAT where it applies. Commercial launch was on 1 January 2027.",
  },
  {
    number: 59,
    title: "January 2027: Document Versions, a Fuller CRM, Your Own Document Designs and an Easier Start",
    status: ROADMAP_STATUS.LIVE,
    description: "Improvements made around the commercial launch, many of them from the first people who tried Inaya Business OS.",
    securityStatement: "An earlier version of a document is never overwritten: making it current adds a new version. Creating a company and applying to the affiliate program now include a check that a person is there, not a bot.",
    groups: [
      { title: "Documents", items: ["Version history: download any version, upload a new one, or make an earlier one current", "Use your own Word design for invoices and purchase orders", "Print a purchase order or save it as PDF"] },
      { title: "Customers and sales", items: ["One timeline for each customer, a lead score that learns, and suggestions for the next step", "Find and merge duplicates, lead forms for your website, and a list of complaints"] },
      { title: "Easier to start", items: ["Simpler Inventory, Customers and Sales screens", "A five-minute practice tour", "A calculator on the pricing page"] },
      { title: "Safer", items: ["An authenticator app for sign-in, which the owner can ask everyone to use", "A list of sign-ins, an email when a new device signs in, and sign out everywhere"] },
    ],
    notes: "Live between 26 December 2026 and 2 January 2027.",
  },
];

export const VISION = {
  title: "The Inaya Business Platform",
  paragraphs: [
    "Inaya's long-term goal is to make decentralized infrastructure invisible to everyday business users.",
    "Businesses should experience a familiar SaaS platform for documents, projects, teams, workflows, operations and business intelligence.",
    "Underneath that experience, Inaya provides privacy-focused decentralized infrastructure, encrypted storage and verifiable data integrity.",
  ],
  closingStatement: "Make decentralized infrastructure as easy to use as traditional cloud software.",
};
