---
slug: ai-gateway
title: "AI Gateway: use ChatGPT or Claude with Inaya"
description: "Connect Claude or ChatGPT to Inaya Business OS: ask about live sales, stock, finance, payroll, work orders and more, prepare drafts, request approvals and (Enterprise) let managers make confirmed, undoable changes, all under your Inaya permissions."
product: Inaya Business OS
category: guide
contentType: Product Guide
audience: [business-admin, operations, finance]
status: live
version: current
tags: [ai gateway, mcp, model context protocol, chatgpt, claude, openai, anthropic, connector, ai assistant, oauth]
lastVerifiedAt: "2026-12-08"
relatedDocs: [payroll-tax-providers, sign-in-and-package-features]
---

## What it is

The AI Gateway lets your company use **Claude** or **ChatGPT** with your live Inaya data. The assistant sees only what you can see in Inaya (your role, departments and branches) and every request is checked again by Inaya and recorded.

Included in **Enterprise**; a **$99 / PKR 12,000 a month add-on for Business** (read and draft only).

## Connect

Admin > Integrations > **AI Assistants** shows your connector URL (`https://www.inayanetwork.com/api/mcp`).

- **Claude** (web and desktop; then also the Claude mobile apps): Customize > Connectors > Add custom connector > paste the URL > Connect.
- **Claude Code** (terminal): `claude mcp add --transport http inaya https://www.inayanetwork.com/api/mcp`, then `/mcp` > Authenticate.
- **ChatGPT** (web only; tested live on a ChatGPT Free account on 29 Nov 2026): Plugins > Add > Add custom MCP server > name it, paste the URL, keep OAuth, tick "I understand" > Create > sign in to Inaya and Allow. Then turn the Inaya plugin on in a chat. Which ChatGPT plans may use actions that change data is decided by OpenAI.

Then sign in to Inaya (passkey, company SSO or email link), choose the company, check what the assistant may do, and Allow.

## What the assistant can do

| Level | Examples | Who |
|---|---|---|
| Read | Sales by branch, overdue invoices, stock and low stock, work orders, payroll summary, CRM, procurement, HR, documents, insights; since December 2026 also online orders, support tickets, timesheets, automations, loyalty, e-signatures, customer requests, Evidence Graph business events and What-If Studio results | Everyone with the gateway, within their access |
| Draft | VAT return draft, client letters, reports, WhatsApp replies through Inaya Connect: nothing saved or sent | Business add-on and Enterprise |
| Approval request | "Approve this expense", "move this purchase order": a person approves it in Inaya | Enterprise, if your admin allows it |
| Change | Tasks, CRM, documents, expense/leave/purchase decisions, invoice send/cancel, stock transfer requests and counts, work orders | Enterprise, if allowed; owners, admins, Finance Controllers and the area's manager; previewed and confirmed; 100 a day; undo by managers/admins |

Never through an assistant: payments, refunds, payroll submission, employee status, permissions or security settings.

## Control

Admin > Integrations > AI Assistants: every connected assistant, who connected it, what it may do and when it was last used; disconnect one or everyone; company policy (Enterprise); recent activity; AI changes with Undo. Every call is also in the Audit Trail.
