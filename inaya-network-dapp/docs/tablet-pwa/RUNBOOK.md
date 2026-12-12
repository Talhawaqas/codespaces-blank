# Tablet / PWA: release, rollback and support runbook

## What ships

| Piece | Where | Risk |
|---|---|---|
| Manifest and icons | `public/business.webmanifest`, `public/pwa/*` | None for existing users: the browser just reads them. |
| Business service worker | `public/business-sw.js`, scope `/business` | Low. It caches nothing and only answers a page load that failed with the offline screen. |
| Install hint | `src/components/business/InstallAppHint.js` | Low. Touch devices only, dismissible, never shown in the installed app or desktop app. |
| Menu as a drawer below 1024 px | `BusinessClient.js` Sidebar | Layout only. |
| Offline till: resume sync, storage durability note | `OfflinePos.js`, `offlineStore.js` | Low. Only adds extra sync triggers; the server is idempotent. |
| Wipe sends pending sales first | `DevicesView.js` | Low. Extra sync attempt before an existing wipe. |
| Receipt print fallback | `PosView.js`, `globals.css` | Low. Only used when a pop-up can't open. |

There are no database migrations and no API changes. Desktop (Tauri) and Android builds load the same web app: the business worker is not registered inside the desktop app.

## Deployment order

1. Merge to the preview branch and check the Vercel preview:
   - `/business.webmanifest` is served as `application/manifest+json` or JSON;
   - `/business-sw.js` is served as JavaScript;
   - Chrome DevTools → Application shows the manifest with no errors and the worker active for scope `/business`.
2. On a real iPad (Safari) and an Android tablet (Chrome), do the device checklist below on the preview URL. Note that passkeys are tied to `inayanetwork.com`, so test passkey sign-in on production or a subdomain.
3. Founder approval, then promote to production.

## Device checklist (record the device model, OS version and browser version)

- [ ] Add to Home Screen / Install works; the app opens full screen with the Inaya icon and name.
- [ ] Sign in (email link, Google, passkey) works in the browser and in the installed app.
- [ ] Rotate during a sale: the cart is kept.
- [ ] Portrait: the menu opens from ☰ and closes with a tap outside it or Escape (keyboard).
- [ ] Split View or split screen at its narrowest width: no page-wide sideways scrolling.
- [ ] Keyboard-mode barcode scanner: 10 quick scans add 10 items; no doubles.
- [ ] Camera scan: the rear camera opens; leaving the screen turns the camera off.
- [ ] Print receipt from the installed app (AirPrint on iPad).
- [ ] Offline: turn on airplane mode with offline selling on, sell 3 cash sales, close and reopen the app, then reconnect. Exactly 3 sales appear on the server; stock and cash move once.
- [ ] Offline while the installed app is opened: the offline screen appears with "Open the offline till".
- [ ] Remote wipe of a device with waiting offline sales while online: the sales arrive before the wipe.

## Rollback

- **Layout or install hint:** revert the commit and deploy. Nothing is stored on devices.
- **Business service worker:** replace the contents of `public/business-sw.js` with a worker that unregisters itself, and deploy it. Browsers check for a new worker at least every 24 hours and on navigation:
  ```js
  self.addEventListener("install", () => self.skipWaiting());
  self.addEventListener("activate", (e) => e.waitUntil(self.registration.unregister()));
  ```
  Do **not** delete the file outright. A missing worker script leaves the old worker running until the browser's update check fails over.
- **Offline till:** offline sales stay in the device's encrypted store through any rollback. Older code reads the same store (no schema change), so nothing is lost or duplicated.

## Support: common cases

| Case | What to do |
|---|---|
| "Sales waiting to sync" won't go down | Check the connection, then open Point of Sale (sync runs on open). Rejected sales are in **Point of Sale → Offline review** for a manager. |
| Tablet lost with waiting sales | If it can still get online, a wipe sends the sales first. If it never comes back online, those sales stay on the lost device (encrypted, with a key that can't be exported). Reconcile the shift's cash from the counted drawer. |
| Storage not guaranteed note | Add Inaya to the Home Screen (iPad), sync before closing, and keep free storage on the tablet. |
| Installed app shows an old version | Close it fully and reopen. Pages are never cached, so the next load is current. |
| Receipt doesn't print from the iPad app | Check that the printer supports AirPrint. Otherwise use **Email receipt** or **Save to Documents**. |
