// Inaya SaaS Business Model — editable content. Source of truth for
// public/documents/inaya-saas-business-model.pdf. Edit this file, then run
// `node scripts/fundraising-docs/generate.mjs`. See README.md.
//
// Companion to the existing inaya-business-model.pdf (which covers the
// Web3/DePIN storage engine's tokenomics) — this one covers the second,
// SaaS engine: Business OS. Content here is drawn only from what's
// actually built and already-approved language elsewhere in this repo:
// pricing/limits from src/lib/orgPlans.js, product scope from
// src/lib/saasRoadmap.js, and the "two-engine" framing + Business
// Workspace customer segmentation already approved for the Investment
// Memorandum/GTM Strategy. No new financial projections are introduced —
// Section 09 is explicitly labeled illustrative unit economics, not a
// forecast, and doesn't touch the Investment Memorandum's protected
// Section 13 figures.
//
// ADDITIVE EDIT (October 2026) — Section 03's lead block gained one
// sentence naming the two October SOWs (Secure Collaboration; Device
// Protection), and Section 10's Product Roadmap gained two new "LIVE
// (flag-gated)" stage entries. Factual only, hedged the same way the
// underlying ledgers hedge them — no new financial projections, doesn't
// touch Section 09's illustrative-only framing.
//
// EDIT (29 October 2026) — Section 03 and Section 10 gained the six industry
// editions and ERP mode (live in production; Education OS shipped e2bc7ca,
// ledger posting f1bec0e). Section 08's regional-partnership bullet was
// removed at founder request (not current), and schools were added to the
// target segments.

export const saasBusinessModel = {
  cover: {
    company: "INAYA NETWORK",
    classification: "CONFIDENTIAL",
    kicker: "INAYA SAAS — BUSINESS MODEL",
    title: "Business OS: The SaaS Engine",
    subtitle:
      "A zero-knowledge, encrypted business collaboration platform — built on the same client-side encryption and decentralized storage infrastructure as Inaya's DePIN network, packaged as a recurring-revenue SaaS product for companies of every size.",
    docLine: "Document INAYA-SAAS-BM-2026-V1 · Classification Confidential · Updated 21 December 2026",
  },
  docId: "INAYA-SAAS-BM-2026-V1",
  sections: [
    {
      number: "01",
      title: "Executive Overview",
      blocks: [
        {
          type: "paragraphs",
          text: [
            "Inaya Network operates two complementary engines. The Web3/DePIN engine turns users into node operators and storage demand into on-chain network activity. The Business SaaS engine — Business OS — turns that same zero-knowledge storage infrastructure into a recurring-revenue product for companies: document management, team collaboration, and an AI business assistant, all encrypted client-side before it ever reaches a server.",
            "Business OS is not a hypothetical roadmap item. Company/department/project/document hierarchy, role-based permissions, secure sharing, a full document approval workflow, and a permission-aware AI assistant are built and live today. This document covers that product specifically: what it does, who it's for, how it's priced, and how it generates revenue.",
            "It's one of several products now built on Inaya's infrastructure alongside the core DePIN storage layer — a decentralized Security Layer, an Oracle & Automation Layer, Inaya Learn, an Investor Data Room, and two desktop apps — each covered in its own dedicated document; this one stays scoped to Business OS specifically.",
          ],
        },
      ],
    },
    {
      number: "02",
      title: "The Problem",
      blocks: [
        { type: "lead", text: "Small and mid-sized businesses face the same structural cloud problems enterprises do, with fewer resources to work around them." },
        {
          type: "bullets",
          items: [
            "Provider-managed encryption. Most business cloud storage is encrypted with keys the provider holds, not the customer — meaning the provider technically can access customer data, whether prompted by an internal breach, a compromised employee, or a legal request.",
            "Egress-driven lock-in. Cheap-to-enter, expensive-to-leave pricing structures make switching providers costly enough that businesses stay even when a better option exists.",
            "Fragmented tooling. Document storage, approvals, permissions, and team communication typically live in separate, loosely-integrated tools, each with its own access model to manage and audit.",
            "AI without data-ownership guarantees. As AI assistants increasingly read and act on company documents, businesses have no cryptographic guarantee that a provider (or a provider's AI training pipeline) can't access what's stored.",
          ],
        },
      ],
    },
    {
      number: "03",
      title: "The Solution — Business OS",
      blocks: [
        {
          type: "columns",
          items: [
            {
              heading: "Structured by Design",
              body: "Every company using Business OS organizes its documents in a real hierarchy — Company → Department → Project → Document — not a flat file dump. Role-based membership (owner, admin, member) governs who can see what, enforced server-side on every request.",
            },
            {
              heading: "Workflow, Not Just Storage",
              body: "Documents move through real states — draft, under review, approved, rejected, archived — with a full activity log. Approvals are a first-class feature, not a spreadsheet bolted on afterward.",
            },
            {
              heading: "Permission-Aware AI",
              body: "The built-in AI Business Assistant only ever operates over documents the asking user already has access to — permission scoping happens before the model sees anything, not as a prompt-level instruction the model could ignore.",
            },
          ],
        },
        {
          type: "lead",
          text: "Also included: secure, expiring document share links; per-document and per-project access grants; a dashboard and activity feed built from the same permission resolution as everything else; full mobile access via the Inaya app; and, as of September 2026, an OS Home screen — real-time trust & health status, cross-module notifications, one search across every module, and an AI assistant that answers both business and security questions in a single conversation. Also as of September 2026: real OAuth connections to nine external business tools, a spoken-voice mode for the AI Assistant, and a usability pass across the whole workspace — a real shared component system, accessible form labels everywhere, and three navigation bugs fixed, with zero change to any permission or backend behavior underneath. As of October 2026: a flag-gated Secure Collaboration suite (end-to-end encrypted chat and notes, controlled sharing, governance, device control) and a Device Protection suite (a hybrid post-quantum key-establishment layer, a local-only Cleaner, and Inaya Meet private video calls) — both off by default per organization. As of late October 2026: six industry editions (Health, Legal, Regulated Enterprise, Financial, Government and Education), each with its own sidebar of the modules that kind of organization uses every day, and an optional ERP-style layout with module tiles and a task panel for teams used to desktop ERP software. As of November 2026: a seventh edition, Hospitality, for restaurants, cafes and caterers; online appointment booking and email campaigns for the Business and Enterprise packages; a support assistant in the Workspace Help panel that diagnoses and fixes common account problems; a one-click download of all company data as a ZIP file; and a daily encrypted backup of company records. Inaya Business OS launches publicly on 1 January 2027.",
        },
      ],
    },
    {
      number: "04",
      title: "Why Zero-Knowledge Architecture Matters Here",
      blocks: [
        {
          type: "lead",
          text: "Business OS inherits the same client-side encryption model as Inaya's core storage layer — a business document is encrypted in the browser before it ever leaves the user's device.",
        },
        {
          type: "bullets",
          items: [
            "A breach of Inaya's storage backend reveals nothing usable — an attacker gets encrypted fragments, not documents.",
            "Inaya cannot comply with a data request it structurally cannot fulfill — there is no key on Inaya's side to hand over.",
            "The permission-aware AI Assistant means even Inaya's own AI layer never sees a document outside what the requesting user is already authorized to view.",
          ],
        },
        {
          type: "note",
          label: "Positioning:",
          text: "This is the product's core differentiator against traditional business collaboration SaaS — competitors encrypt data on their servers with keys they control; Business OS encrypts it before it arrives.",
        },
      ],
    },
    {
      number: "05",
      title: "Pricing & Plans",
      blocks: [
        {
          type: "lead",
          text: "Six packages, priced monthly or annually (about 17% less on annual billing). Since 15 November 2026 every package, Enterprise included, is requested from inside the Workspace and paid by NayaPay or bank transfer against an emailed invoice; the workspace opens when the payment arrives. Since 7 December 2026, invoices in USD, EUR and GBP can also carry a single-use card payment link (via Payoneer) for amounts above 20. There is no automatic checkout and no free trial: companies that have not paid for a package are restricted from 1 January 2027. Since 7 December 2026 visitors in Europe and the UK see fixed euro and pound price lists (EUR uses the USD numbers, for example Professional €39; GBP sits at sterling price points, for example Starter £6.99, Professional £35, Business £169, Enterprise £699 a month), invoiced and paid in that currency. Quality control and available-to-promise is included in Enterprise and is a $29 a month add-on (PKR 5,000, €29, £25) on Professional and Business.",
        },
        {
          type: "table",
          headers: ["Plan", "Price", "Users", "Storage", "Max File Size"],
          rows: [
            ["Starter", "$7.99/mo · $79/yr", "2", "250 GB", "5 GB"],
            ["Professional (Most Popular)", "$39/mo · $390/yr", "5", "500 GB", "10 GB"],
            ["Business", "$199/mo · $1,990/yr", "10", "5 TB", "25 GB"],
            ["Business ERP", "$299/mo · $2,990/yr", "10", "5 TB", "25 GB"],
            ["Enterprise", "$799/mo · $7,990/yr", "Up to 25", "10 TB", "100 GB"],
            ["Elite", "$1,299/mo · $12,990/yr", "50", "10 TB", "100 GB"],
          ],
        },
        {
          type: "bullets",
          lead: "Extra users and storage:",
          items: [
            "Additional users — $3/user/month (PKR 2,500 in Pakistan), up to 3 on Starter, 10 on Professional, 15 on Business and 20 on Enterprise; beyond that a company moves to the next package",
            "Additional storage — $30/TB/month, on Professional only",
            "Companies with 50 or more users — the Elite package (up to 250 users); larger companies are quoted directly. Elite is not sold in Pakistan, where Enterprise can add up to 100 extra users",
          ],
        },
        {
          type: "table",
          headers: ["Package", "PKR a month (Pakistan)", "PKR a year", "One-time setup (Pakistan)"],
          rows: [
            ["Starter", "PKR 8,000", "PKR 80,000", "PKR 10,000"],
            ["Professional", "PKR 20,000", "PKR 200,000", "PKR 25,000"],
            ["Business", "PKR 30,000", "PKR 300,000", "PKR 25,000"],
            ["Business ERP", "PKR 45,000", "PKR 450,000", "PKR 25,000"],
            ["Enterprise", "PKR 60,000", "PKR 600,000", "PKR 25,000"],
          ],
        },
        {
          type: "bullets",
          lead: "Pilot programmes (current terms):",
          items: [
            "Pakistan — the first 5 customers that pay yearly get 30% off the first year (package and extra users) and free setup. Monthly packages and later years are at the standard price.",
            "Asia (India, Bangladesh, Sri Lanka, UAE, Saudi Arabia, Malaysia, Indonesia, Singapore, Philippines) — priced in USD, 10 pilot places per country, 30% off the package and extra users ($2.10) for 6 months. Setup is always charged: $99 (Starter), $299 (Professional), $599 (Business) or $1,499 (Enterprise: data migration and configuration, with dedicated onboarding included).",
          ],
        },

        { type: "lead", text: "Inaya Commerce pricing. Inaya Commerce adds the front office (point of sale) and online selling to the back office. Approved prices, live on the pricing page since 23 November 2026; annual billing is 10x the monthly price." },
        {
          type: "table",
          headers: ["Option", "USD a month", "PKR a month", "What is included"],
          rows: [
            ["Commerce Starter (add-on to Professional)", "$49", "PKR 8,000", "1 branch, 1 till, own web store, 1 Shopify or WooCommerce store, 300 online orders a month"],
            ["Commerce add-on (add-on to Business)", "$79", "PKR 12,000", "2 branches, 3 tills, own web store, 1 Shopify + 1 WooCommerce store, 1,000 online orders a month"],
            ["Business + Commerce bundle", "$269", "PKR 40,000", "The Business package with the Commerce add-on, saving $9 / PKR 2,000 a month"],
            ["Enterprise", "Included", "Included", "Unlimited branches and tills, 3 connected stores, unlimited online orders"],
            ["Extra branch / extra till", "$19 / $12", "PKR 5,000 / 3,000", "Per month"],
            ["Extra 1,000 online orders", "$15", "PKR 2,500", "Per block, monthly or for one month only; Commerce Starter and Commerce add-on, up to 3 blocks a month"],
          ],
        },
        { type: "bullets", items: [
          "Plan limits apply only to companies on the new prices; existing customers are never blocked.",
          "From 30 November 2026, finance, inventory, HR and the industry editions start at Professional for USD customers; Starter covers documents, storage and CRM. In Pakistan, Starter (PKR 8,000) keeps every module.",
          "Card payments in the online store go through the shop's own Stripe or Safepay account; Inaya never holds the money.",
          "Offline selling and till hardware are in Beta with the first pilot shops and move to \"Available now\" once pilots confirm them on their own equipment.",
        ] },
      ],
    },
    {
      number: "06",
      title: "Revenue Model",
      blocks: [
        {
          type: "bullets",
          items: [
            "Recurring subscription revenue. Monthly or annual per-company billing across six packages, invoiced and paid by NayaPay or bank transfer before the workspace opens (prepaid, so no unpaid usage).",
            "One-time setup fees. Charged per company in Pakistan (PKR 10,000 or 25,000) and for USD customers ($99 (Starter), $299 (Professional), $599 (Business and Business ERP), $1,499 (Enterprise: data migration and configuration, with dedicated onboarding included) or from $2,999 (Elite)), covering setup time.",
            "Seat and storage expansion revenue. Companies that outgrow their package's limits pay incrementally for additional users or storage rather than being forced into a full package jump.",
            "Enterprise contracts. Organizations with more than 250 users are handled as direct sales engagements with custom pricing.",
            "Inaya Commerce add-on revenue. Commerce Starter, the Commerce add-on, the Business + Commerce bundle, extra branches and tills, and extra online-order blocks ($15 / PKR 2,500 per 1,000 orders, added 24 Nov 2026 and not yet in the forecast below). The Combined Financial Model's base case (take-up of 20% of Professional, 30% of Business and 50% of Enterprise customers) puts Commerce revenue at about $2.2K in year 1 rising to about $57.5K in year 5, shown separately from the package revenue above.",
            "Shared infrastructure economics. Business OS runs on the same encrypted storage backend as Inaya's core DePIN product — SaaS subscription revenue and DePIN storage/staking revenue draw on shared infrastructure investment rather than requiring a separate cost base.",
          ],
        },
      ],
    },
    {
      number: "07",
      title: "Market Positioning",
      blocks: [
        {
          type: "lead",
          text: "Business OS competes in the business collaboration and document management category — the space occupied by mainstream cloud productivity suites and document platforms — on a specific, structural axis: who actually holds the encryption key.",
        },
        {
          type: "bullets",
          items: [
            "Most incumbent platforms in this category encrypt customer data with provider-managed keys — meaning the provider retains the technical ability to access customer data.",
            "Business OS encrypts client-side before data ever reaches a server, so Inaya never holds a decryption-capable key for any customer's documents.",
            "This isn't positioned as a replacement for full enterprise-suite platforms (email, calendaring, spreadsheets) — it's positioned specifically for the document storage, workflow, and permissioning layer, where the zero-knowledge guarantee matters most.",
          ],
        },
        {
          type: "note",
          label: "Note:",
          text: "This document intentionally avoids citing specific competitors' current pricing — third-party pricing changes independently of this document and should be verified directly against each provider's current published rates before use in any external-facing material.",
        },
      ],
    },
    {
      number: "08",
      title: "Go-to-Market",
      blocks: [
        {
          type: "bullets",
          items: [
            "Assisted activation. A company is created self-serve; its owner requests a package from inside the Workspace, our team contacts them within one working day, emails an invoice, and activates the package when payment arrives. A public demo video, a customer onboarding guide and the in-app support assistant carry the rest of onboarding.",
            "Pilot outreach. Direct email outreach to mid-size companies in Pakistan, the UK and nine Asian countries (manufacturers and pharma, traders and distributors, clinics, schools), each offered a limited number of discounted pilot places. Public launch: 1 January 2027.",
            "Cross-promotion from the existing DePIN dApp. Wallet-connected users of Inaya's core network are shown Business OS directly inside the dApp, converting an already-engaged audience into a second product line.",
            "Primary target segments: Web3 builders, AI startups, SaaS companies, healthcare technology, financial technology, legal technology, schools and colleges, managed service providers (as direct multi-tenant buyers, not just distribution partners, via Identity Integration's MSP support), and any organization whose documents carry real confidentiality requirements.",
          ],
        },
      ],
    },
    {
      number: "09",
      title: "Illustrative Unit Economics",
      blocks: [
        {
          type: "note",
          label: "Illustrative only — not a forecast:",
          text: "The figures below are simple arithmetic on the published pricing in Section 05, shown to illustrate how the pricing tiers translate into recurring revenue at different levels of adoption. They are not a projection, do not assume any particular growth rate or timeline, and are independent of the Investment Memorandum's financial projections.",
        },
        {
          type: "table",
          headers: ["Scenario", "Mix", "Monthly Recurring Revenue"],
          rows: [
            ["Early traction", "100 Starter", "$799"],
            ["Modest adoption", "200 Starter + 100 Professional", "$5,498"],
            ["Established base", "300 Starter + 200 Professional + 50 Business", "$20,147"],
            ["Broader base", "500 Starter + 400 Professional + 150 Business + 10 Enterprise", "$57,435"],
          ],
        },
      ],
    },
    {
      number: "10",
      title: "Product Roadmap",
      blocks: [
        {
          type: "lead",
          text: "Business OS ships in stages — every stage below is live today, extending it toward a full business operations platform.",
        },
        {
          type: "numbered",
          items: [
            { heading: "Secure Business Foundation — LIVE.", body: "Company/department/project/document hierarchy, auth, and role-based access." },
            { heading: "Document Workflow — LIVE.", body: "Draft/review/approval states with a full activity log." },
            { heading: "Enterprise Permissions & Secure Sharing — LIVE.", body: "Per-document access grants and expiring share links." },
            { heading: "AI Business Assistant — LIVE.", body: "A permission-aware assistant scoped to each user's real access." },
            { heading: "Business Operations — LIVE.", body: "Projects & tasks, CRM (unified lead/customer records with a sales pipeline), procurement (purchase requests/orders with a real approval chain), and inventory (real stock movements, including purchase orders that actually move inventory on receipt)." },
            { heading: "Finance & HR — LIVE (testnet demonstration layer).", body: "Invoices, expenses, payments, and CSV financial reporting; employee records, employee documents, computed leave balances, and Department Manager administration — built on the exact same permission foundation as every earlier stage. Not regulated banking or tax filing; every screen carries a visible \"Testnet / Beta\" badge. Payroll was added later (November 2026): Inaya calculates pay, tax and contributions from confirmed country rules, with second-person approval and password-locked payslips, but never files payroll taxes." },
            { heading: "Institutional Trust Infrastructure — LIVE.", body: "A public Trust Center with client-side cryptographic verification of the audit chain; cross-organization trust primitives; a scoped API-key developer platform; a merged evidence-trail view for any record." },
            { heading: "Autonomous Resilience Layer — LIVE.", body: "Recovery capability that's automatically, continuously re-tested against real infrastructure using synthetic canary assets — never real customer data — on a daily schedule, with a plain five-state dashboard." },
            { heading: "Four New Business Primitives — LIVE.", body: "Inaya Sign (document signing with document/version-bound signatures and an optional on-chain completion anchor), DePIN Storage Manager (an org's own storage-node control plane), Milestone Escrow (an approval-gated, timelocked release workflow), and Financial Attestation (a cryptographic hash-commitment proof over real financial data)." },
            { heading: "Business Intelligence — LIVE.", body: "KPI cards, period-over-period comparison, and business alerts computed from the same permission-scoped data every other module reads, plus trend charts on web (mobile has KPIs/alerts, trend charts not yet ported)." },
            { heading: "AI-Powered Business Operations — LIVE (guided, not autonomous).", body: "A real LLM-backed assistant that walks a user through a multi-step task one real step at a time — advancing only on real proof the step was completed, never on its own say-so, and with no path to creating a business record on its own. Any actual mutation it proposes still requires human approval and a built-in delay before it executes." },
            { heading: "Secure Collaboration Suite — LIVE (flag-gated).", body: "End-to-end encrypted Secure Chat (MLS/RFC 9420) and Secure Notes; Sharing 2.0 (expiring/password-protected/watermarked links, file requests); Governance (classification, DLP, retention, legal hold); device trust/block/revoke; and a Sovereign Gateway agent for on-premises file servers. Off by default per organization; the chat library has not had an independent security audit." },
            { heading: "Device Protection & Post-Quantum Key Establishment — LIVE (flag-gated).", body: "A hybrid key-establishment layer combining the existing classical X25519 exchange with ML-KEM-768 (additive, not a replacement of classical crypto); a local-only Cleaner that never uploads a file inventory; and Inaya Meet, private peer-to-peer video calls with a conservative default room size rather than a scalable SFU. Backup, sync, Cleaner, and device status are now one consolidated view." },
            { heading: "Identity Integration & MSP Multi-Tenancy — LIVE.", body: "Microsoft Entra ID and on-premises Active Directory sign-in, SCIM user provisioning, a Rewst automation connector, and multi-tenant management for managed service providers, verified against a real Entra tenant and a real Windows Server AD domain controller." },
            { heading: "AI Bookkeeper — LIVE.", body: "AI-assisted transaction categorization, reconciliation, and reporting on top of the existing Finance & HR layer, with every suggested entry reviewed and confirmed by a person before it posts." },
            { heading: "Managed Database, Document Intelligence & AI/ML Studio — LIVE.", body: "A provisioned PostgreSQL database managed from inside Inaya Business OS, a document-understanding studio for invoices, purchase orders, receipts and contracts, and an AI workbench for data cataloguing, model registration, and running one governed script at a time in an isolated, disposable sandbox." },
            { heading: "Sovereign Infrastructure — LIVE.", body: "Bring-your-own-hardware compute: a customer connects their own server and runs real virtual machines, block storage, and private networking on it, with a working subset of AWS CLI compatibility, a real HAProxy load balancer, and real Kubernetes (k3s) on guest VMs this stage creates. A structurally distinct revenue line from the SaaS seat/storage tiers above — the customer's own hardware, managed through Business OS." },
            { heading: "Industry Editions & ERP Mode — LIVE.", body: "Six industry operating systems on the same workspace and permission model: Health, Legal, Regulated Enterprise, Financial / Private Capital, Government, and Education for schools and colleges (student ID numbers, addresses, phone numbers and medical notes encrypted before they are stored; fees in PKR, INR, BDT or AED, recorded rather than collected online). Legal bills and school fees post to the same general ledger as the Finance module. An optional ERP-style layout puts each industry's own modules first." },
            { heading: "Appointments & Email Marketing — LIVE (Business and Enterprise).", body: "A self-service booking page with team calendars, email reminders, Google/Outlook calendar sync and CRM logging of every meeting, plus email campaigns with templates, CRM segments, two-person approval, scheduling and open/click reporting, and automatic follow-up sequences. Business includes 50,000 marketing emails a month and Enterprise 250,000, so neither package needs a separate marketing subscription." },
            { heading: "Hospitality OS — LIVE.", body: "An industry edition for restaurants, cafes, caterers and cloud kitchens: locations, tables, reservations with double bookings refused, an online booking page, a waitlist, guests as CRM contacts, menus with allergens, recipes from Inventory, wastage and stock counts, rosters and daily checklists. Since December 2026 it is linked to Inaya's point of sale: till sales use each dish's recipe to reduce ingredient stock, with a kitchen display, table QR ordering, booking deposits through the restaurant's own Stripe or Safepay account, a waitlist wait estimate and two-way Google Calendar and Outlook sync." },
            { heading: "Launch Readiness — LIVE.", body: "Package activation by NayaPay or bank transfer with numbered PDF invoices, no workspace access before payment, a one-click ZIP download of all company data, a daily encrypted backup of company records, and a support assistant in the Help panel that checks a user's account and fixes common problems or hands them to the team." },
            { heading: "License Manager — LIVE.", body: "A licence per company tied to its package: payment reminders, a 14-day grace period with a daily countdown, then automatic suspension that keeps Billing, Help and the data export open." },
            { heading: "Ransomware Protection & Recovery — LIVE.", body: "Immutable snapshots and point-in-time rollback on by default, decoy tripwire files in every bucket, and a recorded Enterprise Resilience Demonstration." },
            { heading: "Inaya Commerce — LIVE.", body: "Point of sale with server-side pricing, approvals, returns, shifts and cash control; stock control across branches; promotions, loyalty and gift cards; an Inaya web store with Stripe/Safepay on the shop's own account and two-way Shopify and WooCommerce sync; rotas, commissions and branch-level access." },
            { heading: "Offline Selling & Till Hardware — LIVE (Beta).", body: "Cash sales continue during an internet outage and sync exactly once; silent receipt printing, cash drawers, A4/A5 receipts, barcode labels, camera and phone scanning in the desktop app." },
            { heading: "Inaya Connect — LIVE (Business and Enterprise).", body: "The company's own WhatsApp Business number connected to Business OS through the official Cloud API: a shared team inbox with Support Desk tickets, a business assistant staff can ask about sales, stock and orders, an optional customer assistant with email-code verification, and bills sent on WhatsApp going to AI Bookkeeper as drafts. Included in Business and Enterprise (not Professional), so it strengthens the upgrade case; Meta bills message charges to the customer directly." },
            { heading: "Inaya Business OS — LIVE.", body: "Inaya Business OS's new name and identity as a Business Operations Platform, with a modern look and an illustrated user guide." },
          ],
        },
      ],
    },
    {
      number: "11",
      title: "Conclusion",
      blocks: [
        {
          type: "paragraphs",
          text: [
            "Business OS turns Inaya's core zero-knowledge storage infrastructure into a second, independent revenue engine — recurring SaaS subscriptions from companies, rather than storage fees from individual users and node operators. The product is built, live, and priced today, not a roadmap promise.",
            "The two engines share infrastructure but serve different buyers and different revenue mechanics, giving Inaya Network two distinct paths to growth from a single underlying technology investment.",
          ],
        },
      ],
    },
  ],
};
