---
slug: tablet-and-installed-app
title: "Inaya on iPad and Android tablets"
description: "Use Inaya Business OS on an iPad or Android tablet: open it in the browser or add it to the Home Screen as an app, sell at the till with a barcode scanner or the camera, print receipts, and keep selling cash sales when the internet drops."
product: Inaya Business OS
category: guide
contentType: Product Guide
audience: [business-admin, cashier, store-manager]
status: live
version: current
tags: [ipad, tablet, android, pwa, install, home screen, offline, point of sale, barcode scanner, receipt printer]
lastVerifiedAt: "2026-12-12"
---

# Inaya on iPad and Android tablets

Inaya Business OS runs in the tablet's web browser. There is nothing to download from the App Store or Google Play. You can use it straight in Safari or Chrome, or add it to the Home Screen so it opens full screen like an app.

## Add Inaya to the Home Screen

**iPad (Safari)**
1. Open `inayanetwork.com/business` in **Safari** and sign in.
2. Tap **Share** (the square with an arrow).
3. Tap **Add to Home Screen**, then **Add**.
4. Open Inaya from the new **Inaya OS** icon.

**Android tablet (Chrome)**
1. Open `inayanetwork.com/business` in **Chrome** and sign in.
2. Tap **Install** when Inaya offers it, or open the Chrome menu (⋮) and choose **Install app** (on some devices **Add to Home screen**).

Installing is optional. Everything works in the browser too, and you sign in the same way, including with a passkey.

## Layout

- Portrait and landscape both work, and you can rotate during a sale without losing the cart.
- In portrait, the menu opens from the ☰ button at the top left. In landscape on larger tablets, the menu stays on the left.
- Split View and Slide Over on iPad, and split screen on Android, are supported. Narrow windows switch to the compact layout.
- An external keyboard, mouse or trackpad works as on a computer, including the till shortcuts (F2 search, F8 park, F9 pay) where the keyboard has function keys.

## Selling at the till

**Barcode scanners**
- USB and Bluetooth scanners that type like a keyboard ("keyboard mode", also called HID) work. Pair or plug the scanner into the tablet, then scan into the till's search box.
- Scanners that need their own app or driver are not supported in the browser.

**Camera scanning**
- Tap **Scan with camera** and allow camera access. Inaya uses the back camera.
- Camera frames stay on the tablet. They are never uploaded.

**Receipts**
- **Print receipt** opens the tablet's print screen. Use an AirPrint printer (iPad) or a printer your Android tablet can print to.
- You can also **Email receipt** or **Save to Documents**.
- Silent printing, opening a cash drawer, and printing straight to a USB or Bluetooth receipt printer need the Inaya desktop app. A browser can't do these on a tablet.

**Card payments**
- Card payments use the methods your company already has set up. Tap-to-pay on the tablet itself is not available.

## When the internet drops

If your company has **offline selling** turned on, the till keeps working for **cash sales at shelf prices**.

**How sales are kept**
- Sales are saved encrypted on the tablet and sent to Inaya as soon as the connection is back, or as soon as you reopen the app.
- Each sale is recorded exactly once, even if it is sent more than once.
- The till shows how many sales are waiting to sync and when sales were last sent. If sending fails, tap **Try again**.

**Before going offline**
- Open Point of Sale once while online, with a shift open. This downloads the offline price list and keeps the offline till page on the tablet.

**Limits**
- Each offline period has a time limit and a maximum number of sales, both set by your company.
- Discounts, refunds and card payments need a connection.

**Keep the waiting sales safe**
- A browser can clear a website's stored data when the tablet is very low on storage. On iPad, Safari can also clear it for a website that hasn't been opened for several weeks.
- If the till shows a note that storage is not guaranteed, sync before closing for the day.
- Adding Inaya to the Home Screen keeps its storage more reliably.
- Don't sign out or clear website data while sales are waiting to sync.

**If you open the app with no connection**
- If you open Inaya with no connection, you'll see an offline screen with a link to the offline till and to **Enter work** (hours, machine jobs, readings and fuel; see [Planning & Control](/docs/products/erp-planning-and-control)).
- Other parts of Inaya need a connection. Inaya doesn't store your documents, invoices or reports on the tablet.

## Shared tablets

- Each cashier signs in with their own account. Sign out at the end of the shift; waiting offline sales stay on the tablet and sync later. If sales are still waiting when you sign out, Inaya tries to send them first and tells you if it couldn't.
- If a tablet is lost, an administrator can sign it out and wipe its Inaya data from **Device Protection** (in All apps). Before wiping, the tablet first tries to send any waiting offline sales.

## Updates

When a new version of Inaya is released, the installed app shows **A new version of Inaya is ready** with a **Reload** button. It never reloads by itself. If a sale is in progress or offline sales are still sending, finish first; the Reload button waits until then.

## Notifications

Inaya doesn't rely on push notifications for anything important. Check **Approvals** and the bell icon inside the app.

## Supported devices

| Device | Browser | Status |
|---|---|---|
| iPad | Safari on a current iPadOS version | Supported |
| Android tablet | Chrome on a current Android version | Supported |
| Any tablet | Firefox, Samsung Internet, other browsers | Works in the browser. Installing and offline selling are not tested |

Physical-device testing is still in progress. The exact tested versions, scanners and printers will be listed here as they are confirmed.
