# Customization Studio: audit, gap matrix and progress log

SOW: *Inaya Business OS — Customization Studio, Revision 2* (Dec 2026). Started 13 Dec 2026.
Status words: implemented · automated-tested · browser-verified (real browser, test database) · device-verified (physical
iPad/Android) · production-approved · released.

## 1. Phase A: what already existed (reused, not duplicated)

| Area | Existing code | Used by the Studio |
|---|---|---|
| External branding (share links, data rooms, file requests, emails, custom domain with DNS check) | `src/lib/branding/branding.js`, collection `org_branding`, Settings → Branding | Same document and its image check (`checkImage`: PNG/JPEG/WebP by bytes, SVG refused) |
| Theme tokens (light/dark/neon CSS variables) | `src/lib/theme.js`, `ThemeProvider.js` | The brand colour overrides `--inaya-accent*` inside the workspace only |
| Module registry and visibility | `src/lib/navigation/navItems.js` (`NAV_ITEMS`, `isNavItemVisible`) | Hidden modules and custom names are applied on top; access control unchanged |
| Industry editions | `src/lib/industry-config.js` (`orgs.vertical`) | Edition default words (Patient, Client, Student, Guest…) |
| Package entitlements | `src/lib/planGates.js` | Two new gates: `branchBranding` (Business+), `whiteLabel` (Enterprise) |
| Versioned document templates (draft/published/archived) | `src/lib/documentAutomation/templateStore.js` | Phase E will extend this, not build a second engine |
| Workflow engine (triggers, approvals, retries, logs) | `src/lib/workflows/*` | Phase F will configure this, not replace it |
| AI settings and AI Gateway | `orgs.aiPolicy`, `/api/orgs/ai-gateway` | Phase F |
| Branches | `warehouses` (locations) | Branch kits are keyed by warehouse |
| Audit trail | `org_activity` via `logOrgActivity` | Every Studio change |

## 2. Gap matrix

| SOW section | Status on 13 Dec |
|---|---|
| §2 Versioned configuration: schema, precedence, draft/preview/publish, optimistic concurrency, history, rollback, reset, import/export, audit, no executable content | **implemented · automated-tested · browser-verified** |
| §3.1 Brand identity screen: display name, colours, light/dark logos, icon, fonts (allowlist), text size, density, mode, reset | **implemented · automated-tested · browser-verified** |
| §3.1 Applied to workspace header, sidebar, accent colour, menu | **implemented · browser-verified** (standard layout). ERP layout: menu only, not colours (deferred) |
| §3.1 Applied to invoices, receipts, quotes, reports, emails | Not yet: Phase E (document templates) |
| §3.1 Branch kits | **implemented · automated-tested** (API; screen ready, not browser-checked with real branches) |
| §3.2 Co-branding / white-label | **implemented · automated-tested**: "Powered by Inaya Network" stays unless the package includes white-label; a downgrade brings it back and keeps the setting |
| §3.2 Custom domains | Existing (Settings → Branding); not changed |
| §3.2 Tenant-specific PWA name/icon | Not yet (the manifest is shared; documented limitation) |
| §3.3 Acceptance: two tenants + branch, no leakage, draft/publish/rollback/reset, downgrade, contrast, long names, invalid uploads | Automated + browser pass done; physical tablet check pending |
| §4 Dashboards and navigation | Hidden modules and names **done**; own menu item and search entry (13 Dec). Home: the key-numbers row follows the kit, quick actions for hidden modules are dropped. Other card choices are stored; those cards do not exist on Home yet |
| §5 Custom fields, terminology | Terminology **stored and resolved** (edition → company); **applied** on Home (quick actions, overdue invoices, low-stock line) and Customers (type filter, form, convert button), browser-verified; other screens still to do. **Custom fields implemented, automated-tested and browser-verified locally** (see §5b) |
| §6 Workflows, §7 Reports/templates, §8 AI | Phases E–F (existing engines to be configured) |
| §9 Billing and entitlements | Two gates added; **no price changes**. The SOW's add-on prices are proposals only |
| §10 Security | Owner/admin only for changes, any member reads the published kit, tenant-scoped storage, audited, sanitized CSS |
| §11 Offline | Kit cached per company in the session, cleared on sign-out; a kit failure never blocks work (falls back to Inaya's look) |
| §13 Physical iPad/Android validation | **Pending** (release gate) |

## 3. Entitlement matrix (no price changes)

| Capability | Starter | Professional | Business | Enterprise |
|---|---|---|---|---|
| Brand kit: name, colours, logos, font, mode, density, words, menu | ✓ | ✓ | ✓ | ✓ |
| Branch brand kits | – | – | ✓ | ✓ |
| Remove "Powered by Inaya Network" (white-label) | – | – | – (proposed add-on, not approved) | ✓ |
| Custom domain (existing) | – | – | ✓ | ✓ |

## 4. Design

- `src/lib/customization/studio.js`: schema validation (`validateConfig`), contrast (`accentTokens`: nudges a colour until
  text reads at 4.5:1, picks black/white text on buttons), precedence (`resolveEffective`: Inaya → edition → company →
  branch → personal mode/density), storage and all actions.
- Stored on `org_branding.studio` (no new collection): draft (with revision), published (with version), last 20 versions,
  images by content hash (`asset:<sha256>`), branch kits.
- `src/app/api/orgs/customization/route.js`: GET studio / effective / export; POST saveDraft, publish, discard,
  rollback, reset, upload, import, branch.
- `src/lib/customization/client.js`: cache, sanitized CSS scoped to `.bw`, menu filter.
- `src/components/business/admin/CustomizationStudio.js`: Settings → Customization Studio (tabs: Brand identity,
  Workspace, Words, Branches, History; live preview of the draft).

## 5. Evidence (13 Dec)

- `test/customization-studio.test.mjs`: 10/10. Covers validation, contrast, uploads, two-tenant isolation, drafts hidden
  from members, conflicts (stale draft, stale publish, two publishes at once), history/rollback/reset, audit, white-label
  downgrade/upgrade, branch kits (entitlement, other company's branch refused), export/import, edition words, personal
  preferences cannot change brand or menu.
- `test-ui/customizationClient.test.js`: 4/4 (CSS injection attempts dropped, menu filter, sign-out clears cache).
- Browser pass on the local test database (Chromium, 1180×820 and 820×1180): company A shows its name, logo and colour
  (#c85014 in light mode, adjusted to #cb5920 in dark for contrast); company B shows Inaya's look; a member sees A's kit;
  a saved draft shows in the preview only. No page errors.
- Regression: UI 192/192, plan-capabilities, license-route-coverage, free-plan suites pass; production build passes.

## 5b. Later increments (13 Dec)

- **Studio replaces the old Branding logo/colour** (founder decision): one-time carry-over of the old logo, icon and
  accent into a Studio draft (`carryOverLegacyBranding`); links, sign-in pages and emails use the published kit
  (`brandFromKit` in branding.js), falling back to the old fields. Old panel keeps sign-in background, texts and domain.
- **Brand on documents**: `documentBrand(orgId)` gives the published logo and accent to Document Automation renders,
  POS receipts and the printable finance invoice when Document settings have none. Drafts never reach documents.
- **Custom fields (Phase D)**: `src/lib/customization/fields.js`, `/api/orgs/customization/fields`,
  `src/components/business/CustomFields.js` (Studio → Fields tab; "More details" on customer, supplier, product,
  employee and sales-order screens).
  - Definitions on `org_branding.fields` (outside the brand config, so rollback/reset never hides data); values on the
    existing records as `customFields` (no new collection).
  - Types: text, number, date, yes/no, choice list, link to a customer/supplier/product/employee of the same company.
    Required, default, help text, order, managers-only visibility, searchable.
  - Keys and types are permanent; fields are archived, never deleted; choices in use cannot be removed. Archived values
    still show (read-only) and export.
  - Access: department access as on the lists; employee fields HR managers only (the employee can read their own);
    managers-only fields invisible to others. Audit logs keys only (values may be personal data).
  - CSV export of values (owner/admin) with formula injection neutralised.
  - Limits: 40 active / 60 total per record type, 50 choices. These are technical limits, the same on every package:
    plan-based quotas need an owner decision (SOW §9, not invented here).
  - Evidence: `test/customization-fields.test.mjs` 6/6; customization-studio and license-route-coverage pass; UI 195/195;
    production build passes; browser pass (define fields, fill on a customer, member cannot see the managers-only field
    or export, other company refused, 0 page errors).
  - Not yet: custom fields in list columns, report builder and record import files (Phase E reporting).
- **Home cards** (`src/components/business/HomeCards.js`): once a company publishes a kit, Home shows the cards it picked,
  in its order: Waiting for approval, Recent documents, Tasks, Sales today (Point of Sale supervisors), Low stock, Money
  owed to you (unpaid invoices per currency, never summed across currencies), Today's appointments (packages with the
  calendar). A card the member cannot read is left out. Companies without a kit keep Home unchanged. "What changed this
  week" stays on for everyone (removed from the Studio list so publishing a kit never hides it). UI tests 4/4.
- **ERP mode** uses the published colour (light-mode token, contrast-checked) for its accent, focus and active items, and
  the company logo and name in the title bar ("Powered by Inaya Network" unless white-label). No kit: unchanged.
- **Company words** now also on the Inventory, Procurement, HR and Finance tabs and the sales-order screens.
- Evidence: UI 199/199, production build passes, browser pass (company A cards and ERP colour #c85014 with its name;
  company B unchanged; 0 page errors).

- **Phase F (13 Dec)**: workflows reuse the existing Automations engine (the Studio links to it). AI personalization:
  `ai: { tone, notes }` in the kit; `personalizationText` + `aiPersonalization` in studio.js append style preferences
  after every platform rule in the business chat, OS chat and voice assistant; published kit only; notes fenced as data
  and refused when the prompt-injection detector flags them. `test/customization-ai.test.mjs` 4/4; AI suites 47/47.
- **Phase G (13 Dec)**: installed-app manifest per company on its verified custom domain (`src/lib/branding/manifest.js`,
  `/api/public/workspace-manifest`, `/api/public/workspace-icon`, middleware rewrite). Main domain unchanged.
- **Release checklist**: `docs/customization-studio/RELEASE_CHECKLIST.md` (device gates, owner decision on package
  limits, rollback, support notes, known limitations).

## 6. Next increments

1. Apply terminology and dashboard cards across screens; brand colours in ERP layout.
2. Done 13 Dec: custom fields (see §5b).
3. Done 13 Dec: brand kit on invoices, receipts and generated documents (see §5b). Report templates: Phase E.
4. Phase F: workflow and AI configuration on the existing engines.
5. Phase G: tenant PWA name/icon audit, custom-domain lifecycle check.
6. Phase H: physical iPad and Android check, migration rehearsal, release checklist.
