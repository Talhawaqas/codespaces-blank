---
slug: hospitality-os
title: "Hospitality OS"
description: "The Inaya Business OS edition for restaurants, cafes, caterers and cloud kitchens: reservations with optional card deposits, tables, a waitlist with wait estimates, a kitchen display, ordering from the table, guest profiles on your CRM, menu and recipes, ingredient stock and wastage, staff shifts, daily checklists and reports."
product: Inaya Business OS
category: guide
contentType: Product Guide
audience: [business-admin, restaurant-manager, host, kitchen, stock]
status: live
version: current
tags: [hospitality, restaurant, cafe, catering, reservations, tables, waitlist, menu, recipes, wastage, stock, shifts, roster, checklists, guests]
lastVerifiedAt: "2026-12-08"
relatedDocs: [business-workspace, appointments-email-marketing]
---

## What it is

Hospitality OS is an industry edition of Inaya Business OS. It adds the day-to-day workflows of a food business and connects them to the modules you already have: CRM, Inventory, Procurement, HR, Finance, Campaigns and Automations.

Choose **Restaurant / cafe / catering (Hospitality OS)** as your business type when you create the company, or later in Settings.

It works with the Inaya Commerce till: dishes sold at the till can use their recipes' ingredients and appear on the kitchen display. Guests can also order from a QR code on their table. It doesn't connect to delivery apps.

## Getting started

1. **Add a location** in Hospitality > Settings: name, time zone, currency, opening hours and your reservation policy.
2. **Add seating areas and tables**, with the smallest and largest party each table takes. Mark tables that can be pushed together.
3. **Give your team roles** in Settings > Roles & access. With more than one location, tick the locations each person works at.
4. **Link a stock location** if you want stock, wastage and reorder on the Stock tab.

## Roles

| Role | What they can do |
|---|---|
| Manager | Everything at their locations, including approvals and reports |
| Host | Reservations, waitlist and guest notes |
| Service | Today's reservations (no contact details or staff notes), seating, checklists |
| Kitchen | Menu drafts, recipes, wastage, checklists |
| Stock | Counts, wastage, reorder requests, deliveries |

Owners and admins can do everything at every location.

## Reservations

- Take a booking by phone, in person or as a walk-in. The system picks the smallest free table that fits, or you choose one.
- Two bookings can't hold the same table at the same time, and you can set the most guests you'll take at once.
- A booking moves through confirmed, arrived, seated and completed, or is cancelled, declined or marked as a no-show.
- Guests get a confirmation email, a reminder, and an email if the booking changes or is cancelled. Each reservation shows whether the email was handed to the mail provider.
- The **Floor** view shows every table as free, reserved or seated, with what's next.

### Online booking page

Turn it on per location in Settings and choose a web address. Guests pick a party size, a date and a free time, and get a link to view or cancel their booking. The page shows only your name, address, hours and free times.

### Booking deposits (December 2026)

In Settings > This location > Reservation policy you can ask for a card deposit per guest, from a party size you choose. The guest pays through your own Stripe or Safepay account, the same one your web shop uses, so Inaya never holds the money or sees card details. The table is held while the deposit is due; an unpaid deposit releases it after 30 minutes. Refunds are made in your provider's dashboard and show on the booking.

### Waitlist

Add walk-ins who are waiting. When a table that fits them is free, the waitlist says so and you can seat them in one step.

The waitlist also suggests a typical wait, worked out from your own location's history: how long parties of a similar size actually waited in the last 30 days, at a similar time of day where there is enough history. It is shown as a range, never as a promise, and only once at least 5 similar parties have been seated. You can still note the time you quoted.

## Kitchen display (December 2026)

Hospitality > Kitchen shows every order from the till and from the tables, oldest first. Cooks move each ticket through new, preparing, ready and served; cancelling needs a reason. Tickets turn amber after 10 minutes and red after 20.

## Ordering from the table (December 2026)

In Settings > Tables & seating, press **Ordering QR** on a table and put the printed code on it. Guests scan it, see your live menu with allergens, choose options and send the order. No app or sign-in is needed. The order goes to the kitchen display and the bill is paid at the till as usual. Prices always come from your published menu, never from the guest's phone. **New link** replaces a code and **Turn off** stops it.

## Guests

Guests are your CRM contacts. A booking with an email address links to the existing contact or creates one. A booking that only shares a phone number with an existing contact is never merged automatically: a manager reviews it. Completed visits are added to the contact's history.

Marketing consent is separate from the booking. A guest is only opted in if they ticked the box.

## Menu and recipes

- Menus, categories and items with prices, options (sizes, add-ons, choices such as spice level, built in a visual options editor), dietary labels and allergens.
- Kitchen staff draft items. A manager reviews the allergen information and publishes. Price and allergen changes on a published item are manager-only and recorded.
- A recipe lists ingredients from Inventory with quantities. It shows stock on hand and how many servings that covers.
- An estimated cost per serving appears only when every ingredient has a purchase price.

Allergen and dietary information is entered by the restaurant, which remains responsible for ingredient accuracy and cross-contamination practices.

## Stock

- **Stock & reorder:** stock at the location, low-stock flags and a suggested order quantity. One click drafts a purchase request, which still has to be submitted and approved in Procurement.
- **Wastage:** record what was lost and why. Above a quantity you set, a manager other than the person who recorded it has to approve before stock is reduced.
- **Stock counts:** enter what you counted. Small differences are applied; large ones wait for a manager.
- **Deliveries:** tick the delivery checks and record anything short or damaged against the purchase order.

When a manager links a menu item to its till product, every till sale of that dish uses the recipe's ingredients, so stock goes down as dishes are sold (December 2026).

## Operations

- **Staff shifts:** build the week, publish it, and staff are notified. Staff can mark days they can't work and ask to swap a shift; a manager decides.
- **Checklists:** opening and closing checklists with due times. Items can require a photo or document.
- **Staff meetings (December 2026):** put a team meeting on the roster with a time, attendees and an optional agenda. Attendees are told in the app, and a clash with someone's shift, leave or unavailability is shown to the manager as a warning.
- **Incidents:** record guest complaints, equipment faults, shortages and safety incidents, assign them and resolve them.

## Campaigns, automations and the assistant

- Guest campaigns are sent from **Campaigns**, with one unsubscribe list and an approval step. Use the "Guest visits" audience rule to reach guests who have, or haven't, visited recently.
- **Automations** has four hospitality templates: new reservation alert, no-show follow-up, delivery discrepancy alert and guest feedback follow-up.
- The **assistant** can answer questions such as "what reservations are expected in the next two hours?" or "which ingredients are low?". It can't book, cancel, change stock or send anything.

## Reports

Reservations by status, guests served, no-show and cancellation rates, how bookings came in, waitlist, wastage, stock-count differences, purchase orders by supplier, checklists and incidents, for any date range and location. A figure with too little data says so instead of showing zero.
