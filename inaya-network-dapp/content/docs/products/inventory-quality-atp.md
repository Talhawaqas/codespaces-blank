---
slug: inventory-quality-atp
title: "Quality Control & Available-to-Promise (Inventory)"
description: "Inspect goods before they can be sold, hold or quarantine stock, and see exactly what you can still promise to customers at every branch: one rule for the till, sales orders, the web store, Shopify and WooCommerce."
product: Inaya Business OS
category: guide
contentType: Product Guide
audience: [business-admin, store-keeper, quality-manager, sales]
status: live
version: current
tags: [inventory, quality, inspection, holds, quarantine, expiry, atp, available-to-promise, stock, backorder]
lastVerifiedAt: "2026-12-08"
relatedDocs: [business-workspace, hospitality-os]
---

## What it is

Two connected features in Inaya Business OS Inventory, released in December 2026:

- **Available to promise (ATP)**: one rule, used everywhere, for how much of a product you can still sell or promise at each branch.
- **Quality control**: inspections, holds and quarantine, so stock that hasn't been checked, or failed a check, is never sold by mistake.

## The availability rule

For every product at every location:

- **Usable** = on hand − restricted stock (stock awaiting inspection, on hold, quarantined, damaged, rejected or expired).
- **Available to promise** = usable − reserved for orders.
- Stock in transit between branches and goods still on a purchase order are shown as **projected** supply. They are never counted as available today.

The till, sales orders, the Inaya web store, Shopify and WooCommerce stock pushes, Inaya Connect stock answers and the stock screens all use this same calculation. Open **Inventory > Stock > Availability** to see on hand, held back, promised and still available, per branch.

These corrections apply to every company, with or without the quality add-on: sales and first-expiry-first-out picking skip expired batches, and in-transit or incoming stock no longer counts as available.

## Promising an order

When you confirm a sales order, Inaya checks each line and shows:

- how much is available and any shortfall;
- why stock isn't available (awaiting inspection, on hold, rejected or damaged, expired, or reserved);
- other branches you can see that have stock (a transfer would be needed);
- when more is expected: the next purchase order and its date, marked scheduled, overdue, no date, or no supply scheduled.

With quality control switched on, confirming an order above what is available (a backorder) needs a supervisor, a commerce or quality manager, or the owner or an admin, plus a reason. It is recorded and audited.

## Quality control

Open **Inventory > Quality**: Inspections, Holds, and Policies & settings.

**Inspections**

- Goods received against a purchase order can arrive *awaiting inspection* (not sellable until checked) or usable with an inspection opened, depending on your policy.
- Customer returns and transfers between branches can be inspected too.
- The inspector accepts, rejects, holds, marks as damaged or quarantines, in any mix, with a reason, notes, a checklist, a sample size and evidence documents.
- A policy can inspect a sample. A passed sample never releases the rest automatically: every unit gets an explicit decision.
- A policy can require a second approval, always or above a stock value. The accepted units stay on hold until a *different* quality manager approves them.

**Holds after receipt**

- A quality manager can place, release or reclassify a hold, with a reason.
- Orders whose reserved stock is now held are listed as **at risk** and alerted. Nothing is cancelled automatically.
- Any status decision can be reversed once. History is never rewritten.
- Disposal is always done by a person: a write-off, or a return to the supplier drafted straight from the hold.

**Expiry**

Expired batches stop counting as available immediately and are put on an expired hold automatically (checked every 15 minutes).

**Alerts and reports**

Quality managers and owners or admins are alerted about inspections waiting too long, pending second approvals, high-value stock on hold, expiry, orders at risk, repeated supplier rejections and available stock at or below the reorder level. Reports cover stock by status, inspection workload, holds by age, rejected, damaged and expired stock, supplier quality, blocked and at-risk orders, incoming supply, branch comparison and quality history.

## Roles

People can be given the **Quality inspector** or **Quality manager** role. Owners and admins are quality managers. Branch access applies to everything: people only see and act on the branches they work at.

## Packages

Quality control is included in Enterprise. On Professional and Business it is an add-on at $29 / €29 / £25 / PKR 5,000 a month. The availability rule itself applies to every company.

## Honest limits

- Nothing is ever cancelled, written off or returned automatically: people decide.
- If quality control is switched off for a company, existing holds stay in place, so nothing becomes sellable unexpectedly; a manager can release them after switching it back on.
