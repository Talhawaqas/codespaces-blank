---
slug: business-workspace
title: Inaya Business OS (formerly Business Workspace)
description: The organization, department, project, and document layer that every Business Operations module (Tasks, CRM, Procurement, Inventory, Finance, HR) builds on.
product: Inaya Business OS
category: concept
contentType: Product Guide
audience: [enterprise-it, business-workspace-admin]
status: live
version: current
tags: [business-workspace, organizations, permissions, documents]
lastVerifiedAt: "2026-12-21"
relatedDocs: [security-layer, appointments-email-marketing, education-os, hospitality-os, ai-bookkeeper, customer-portal]
---

## Overview

Inaya Business OS (formerly Business Workspace; the same product, data and sign-in) is Inaya's SaaS-style layer on top of the core storage/encryption platform: organizations, departments, projects, documents, and a real role-based permission model, with a growing set of business-operations modules built directly on top of it rather than as separate products.

## Core structure

- **Organizations** — the top-level tenant. Sign-in is an emailed sign-in link or Google, independent of crypto wallets; a wallet is never required to use Business Workspace.
- **Departments and Projects** — the scoping unit most permissions are checked against (`canAccessDepartment`).
- **Documents** — org-wide file storage with per-document ACL/versioning, distinct from (but built on the same underlying pipeline as) the S3-compatible storage layer.
- **Roles** — owner, admin, and per-domain roles (e.g. a `storageRole` of manager/staff) layered on top of basic membership.

## Packages and getting started

Inaya Business OS launches publicly on 1 January 2027. A new company starts on the package screen and its workspace opens once a package is paid and activated. Prices are shown in US dollars, euros (Europe), pounds (UK) or rupees (Pakistan), depending on where the company is; euro and pound prices exclude VAT:

| Package | Users included | Storage | USD a month | EUR a month | GBP a month | PKR a month (Pakistan) |
| --- | --- | --- | --- | --- | --- | --- |
| Starter | 2 | 250 GB | $7.99 | €7.99 | £6.99 | PKR 8,000 |
| Professional | 5 | 500 GB | $39 | €39 | £35 | PKR 20,000 |
| Business | 10 | 5 TB | $199 | €199 | £169 | PKR 30,000 |
| Business ERP | 10 | 5 TB | $299 | €299 | £255 | PKR 45,000 |
| Enterprise | 25 | 10 TB | $799 | €799 | £699 | PKR 60,000 |

Packages are requested from inside Business OS ("Request activation") and paid against an emailed, numbered invoice: by bank transfer, by NayaPay (USD and PKR), or with the card payment link printed on larger invoices (card payments have a minimum amount, so a small monthly package such as Starter is paid by card a few months at a time). Yearly billing costs 10 months instead of 12. Extra users cost $3 / €3 / £2.50 a month (PKR 2,500), up to 3 on Starter, 10 on Professional, 15 on Business and Business ERP, and 20 on Enterprise. Every package has a one-time setup fee: $99 / €99 / £89 for Starter, $299 / €299 / £259 for Professional, $599 / €599 / £519 for Business and Business ERP, and $1,499 / €1,499 / £1,299 for Enterprise; in Pakistan PKR 10,000 for Starter and PKR 25,000 otherwise. For USD, EUR and GBP customers, finance, inventory and HR start at Professional, which also includes one industry edition of your choice (you can change your mind for 30 days). Business and larger packages can switch between all the industry editions. **Business ERP** is Business plus manufacturing, quality and safety, project control, shipping and stock planning, and maintenance and vehicles. The [step-by-step setup guide](/docs/business-workspace-guide.md) walks through creating a company, choosing a package and the first week.

## Your data and help

- Owners and admins can download all of the company's records and documents as one ZIP file from Settings, then Billing.
- Company records are backed up every day, encrypted, with a second encrypted copy kept for 14 days (December 2026).
- See whether everything is working at [inayanetwork.com/status](/status): five areas, measured every minute.
- US customers can call support on the number shown in Help & Support, Monday to Saturday, 8:00 AM to 8:00 PM New York time.
- Bring in products, customers, suppliers, opening stock, employees and opening balances from a CSV or Excel file: Admin, then Company setup, then Import data. A checklist at the top of Settings ticks itself as you add real data.
- A deleted document can be restored for 30 days; after that its stored bytes are removed for good, unless it is under a legal hold or retention date or another document still uses them (December 2026).
- Use it in a web browser, in the desktop app for Windows, Mac (Apple Silicon and Intel) or Linux, or on Android. Download the desktop apps at [inayanetwork.com/download](/download). Step-by-step pictures: the [Business OS User Guide (PDF)](/docs/inaya-business-os-user-guide.pdf).
- "? Help" opens the support assistant: it checks your account, fixes common problems (a missing company name, the wrong business type, a lost invitation) after an owner or admin confirms, and emails anything else to the support team, who reply within one working day. Press **+** to add a screenshot or a short video (up to 60 seconds); the assistant reads it only if you tick the box to let it (see [Customer Portal, Screenshots and short videos](/docs/products/customer-portal#screenshots-and-short-videos)).
- The **Business AI** (the assistant inside the workspace) can answer questions about every module you can open: sales and customers, shop counter, customer growth, online store, customer service tickets, work and repair orders, purchasing and supplier payments, stock, stock control and production, accounting, staff, time, rota and commissions, payroll, documents, tasks and projects, reports, security, compliance, storage and IT, integrations, Customization Studio, and the industry editions. It only reads what you are allowed to see, and anything that would change a record is proposed for a person to approve (December 2026).

## Pictures of the main screens

![Home screen](/docs/help/home.png)

*Home: what needs you today, the setup checklist and quick actions (+ Invoice, + Customer, + Expense).*

![Billing screen](/docs/help/billing.png)

*Billing: download your company data at any time, see your current plan, and pick a package. Payment by NayaPay or bank transfer.*

![Point of Sale screen](/docs/help/pos.png)

*Point of Sale: search or scan a product, tap to add it to the sale, then Pay (F9). Stock goes down with each sale.*

![Inventory screen](/docs/help/inventory.png)

*Inventory: every product with its SKU, barcode and stock on hand. Use + New product, Scan or Transfer stock.*

![Help and Support screen](/docs/help/help.png)

*Help & Support: our hours, the migration guide, and the form to send a request to the Inaya team.*

Moving from another system? See [Switch to Inaya](/docs/products/switch-to-inaya).

## Business Operations modules

Tasks, CRM, Procurement, Inventory, Finance, and HR are real, shipped, integrated modules — not disconnected add-ons. Procurement's PO receiving, for example, genuinely moves real Inventory stock rather than just referencing it.

Alongside them:

- [Planning & Control](/docs/products/erp-planning-and-control): budgets and month-end, quotes and contracts, shipping, manufacturing, quality, project control, service contracts, vehicles and maps, hiring and reviews, reports and forms, and privacy requests (Business, Business ERP and Enterprise packages).
- [Appointments & Email Marketing](/docs/products/appointments-email-marketing): a public booking page, team calendars and reminders, plus approved email campaigns and follow-up sequences to CRM contacts (Business and Enterprise packages).
- [Inaya Connect](/docs/products/inaya-connect): your own WhatsApp Business number connected to the workspace: a shared team inbox, a business assistant staff can ask about sales, stock and orders, an optional customer assistant, and bills sent on WhatsApp landing in AI Bookkeeper (Business and Enterprise packages).
- [AI Bookkeeper](/docs/products/ai-bookkeeper), [Document & Invoice Automation](/docs/products/document-automation), [Automations](/docs/products/ai-business-operations-manager) and the [Customer Portal](/docs/products/customer-portal).

## Industry editions

The same workspace can run as an industry edition, chosen at signup or later in Settings: Health, Legal, Regulated Enterprise, Financial / Private Capital, Government, [Education](/docs/products/education-os) and [Hospitality](/docs/products/hospitality-os). An optional ERP-style layout puts each industry's own modules first, and a short sidebar plus an All apps launcher keep everyday areas close at hand.

## Trust and evidence

Every mutation across Business Workspace calls into one shared, tamper-evident audit chain. The Evidence Graph connects invoices, purchase orders, purchase requests, and AI-proposed actions into one traceable Business Event, with a "Why?" explanation and a portable, independently-verifiable evidence passport. A read-only Digital Twin extends the same discipline into "what would happen if..." simulations — a simulation can compute what a real change would affect, but can never make that change happen, verified by tests that snapshot every touched record before and after and confirm each is left byte-for-byte identical.

## Storage inside Business Workspace

See [Storage Control Plane & Terraform Provider](/docs/products/storage-control-plane) for the volume/snapshot/backup-policy control panel, and [S3-Compatible Storage](/docs/products/s3-compatible-storage) for the underlying storage layer itself. To move existing files from AWS S3, Azure Blob Storage or Google Cloud Storage, use the Inaya Migration Agent desktop app (Windows, Mac and Linux) from [inayanetwork.com/download](/download), with its [step-by-step guide (PDF)](/documents/inaya-pilot-guide-data-migration.pdf).

## Related

- [Security Layer](/docs/products/security-layer)
- [Appointments & Email Marketing](/docs/products/appointments-email-marketing)
- [Education OS](/docs/products/education-os)
- [Hospitality OS](/docs/products/hospitality-os)
- [Inaya Connect](/docs/products/inaya-connect)
