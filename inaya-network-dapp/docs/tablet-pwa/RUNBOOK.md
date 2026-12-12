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

- **Fastest switch (no code change):** set `NEXT_PUBLIC_INAYA_PWA=off` in the Vercel project and redeploy. The manifest and install hint disappear and each tablet removes the Business app worker on its next visit. The offline till's own worker (`/business/pos-offline`) and its saved sales are not touched, so no offline transaction is stranded. Remove the variable and redeploy to turn it back on.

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
| Installed app shows an old version | The app shows "A new version of Inaya is ready" with a **Reload** button when it is next opened or within 30 minutes. Reload waits while a sale is open or offline sales are still sending. Otherwise close the app fully and reopen; pages are never cached. |
| "Offline sales could not sync" | Tap **Try again**. After repeated failures the till waits longer between automatic tries (up to 5 minutes) so the server is not flooded; reopening the app or **Sync now** sends at once. |
| Cashier signs out with unsent sales | Sign-out sends them first. If there is still no connection it asks before signing out; the sales stay encrypted on the tablet and send the next time anyone from the company opens the till there. |
| Receipt doesn't print from the iPad app | Check that the printer supports AirPrint. Otherwise use **Email receipt** or **Save to Documents**. |

## Testing without the cloud test database

The server suites need `TEST_MONGODB_URI`. When cluster0 (the separate test cluster) is not reachable, for example from a cloud container that only allows HTTPS out, run them against a throwaway local replica set:

```bash
npm i --prefix /tmp/mdb mongodb-memory-server@10   # outside the repo
node -e "require('/tmp/mdb/node_modules/mongodb-memory-server').MongoMemoryReplSet.create({replSet:{count:1}}).then(r=>console.log(r.getUri()))"
TEST_MONGODB_URI=<uri> MONGODB_URI=<uri> INTEGRATION_ENCRYPTION_KEY=<random 32 bytes base64> S3_COMPAT_ENCRYPTION_KEY=<random 32 bytes base64> \
  node --import ./test/_delete-guard.mjs --import ./test/_next-loader.mjs --experimental-test-module-mocks --test-force-exit --test --test-concurrency=1 test/<file>.test.mjs
```

Use random throwaway keys only. Never use the production keys locally.
