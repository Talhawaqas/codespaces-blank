# Customization Studio: release checklist

Status words follow the SOW: implemented / automated-tested / browser-verified (local test database) / live (deployed) /
device-verified (real iPad or Android tablet) / owner-approved.

## 1. What is live

| Area | Status |
|---|---|
| Brand identity, workspace menu, words, branches, history, draft → preview → publish, rollback, reset, import/export | implemented, automated-tested, browser-verified, live |
| Studio replaces the old Branding logo/colour (one-time carry-over into a draft) | implemented, automated-tested, live |
| Brand on generated documents, POS receipts, printable invoices | implemented, automated-tested, live |
| Custom fields on customers, suppliers, products, employees, orders | implemented, automated-tested, browser-verified, live |
| Home cards, ERP-mode colour/logo/name, words on more screens | implemented, automated-tested, browser-verified, live |
| Installed app (PWA) name, colour and icon on a company's verified custom domain | implemented, automated-tested, checked locally with a custom Host header |
| AI assistant tone, business notes, company words (published kit only, after every platform rule) | implemented, automated-tested, browser-verified (Studio tab; instruction-like notes refused) |
| Workflows | the existing Automations engine (templates, test runs, versions, run log, approvals); the Studio links to it |

## 2. Release gates (not yet met)

- [ ] **Physical iPad check (founder)**: Safari and installed app. Open Settings → Customization Studio; change colour,
      logo and words; publish; check Home cards, a customer's "More details", ERP mode, sign-out/sign-in. Note iPadOS version.
- [ ] **Physical Android tablet check (founder)**: same steps in Chrome and the installed app.
- [ ] **Owner decision: package limits** (SOW §9). Today every package gets the same technical limits (40 active custom
      fields per record type, 16 images, 20 history versions). Plan-based quotas or an add-on price need the owner; the
      SOW's prices are illustrative and nothing was charged or changed.
- [ ] **Custom domain install test**: on a real verified custom domain, install the app and confirm the name and icon
      (needs a company with a verified domain; the icon must be a square PNG of at least 192 px).

## 3. Migration and rollback

- No migration. Everything is additive on the existing `org_branding` document (`studio`, `fields`) and a `customFields`
  field on existing records. No new MongoDB collection.
- Rollback of code: revert the commits; stored settings and custom values stay in the database and are ignored, so a
  later redeploy restores them. Nothing is deleted by a rollback.
- Rollback of a company's look: Studio → History → "Make live again", or "Reset to Inaya".
- Custom fields are never deleted by the Studio: archive keeps values (still exported and shown read-only).

## 4. Support notes

- "My colour looks different in dark mode": the Studio adjusts it so text stays readable (WCAG AA); the original is kept.
- "A field's type can't be changed": by design, so values already entered keep their meaning. Archive it and add a new one.
- "The assistant ignored our notes": notes are background only; anything that reads like an instruction is refused when
  saving, and the assistant's safety rules always come first.
- "Home didn't change": Home cards follow the Studio only after the company publishes a kit.
- Audit trail: every save, publish, rollback, upload, field change and custom-value change is logged (values themselves
  are not logged, only which fields changed).

## 5. Known limitations

- Custom fields are not yet columns in lists, the report builder or import files.
- On www.inayanetwork.com the installed app is "Inaya Business OS" for everyone (one app per web address); the company's
  own app name and icon need its custom domain.
- The iPad home-screen title on a custom domain still reads "Inaya OS" (it comes from the page, not the manifest).
- "What changed this week" is always on Home; it is not one of the selectable cards.
