# AI Visual Support: progress

Status words: **implemented** (code exists) · **automated-tested** (passes tests on a test database) ·
**browser-checked** (driven in a real browser against a local production build) · **released** (on
www.inayanetwork.com) · **enabled** (switched on for Inaya's desk; needs founder approval).

## Phase 1 (screenshots): increment 1, 13 Dec 2026

| Requirement | What exists | Status |
|---|---|---|
| VS-01 composer: `? Help` panel | Attach button, paste, drag and drop, phone photo picker, preview, remove, retry, cancel, upload progress, privacy warning, "cover private details" step (black boxes painted on the device) | implemented · automated-tested · browser-checked |
| VS-01 composer: Help & Support form | Same composer; screenshots go to the team only (no AI) | implemented · browser-checked |
| VS-01 limits | PNG/JPEG/WebP, 10 MB per image, 5 per message, 25 MB total, quotas per person; all configurable per desk (`settings.visual`), maximums enforced by the server | implemented · automated-tested |
| VS-02 consent | Sharing with support and letting the AI read are separate choices. The AI choice is off by default and shows the provider, purpose and retention. Consent is recorded per image (provider, policy version, time) and can be revoked. An outdated notice is refused | implemented · automated-tested |
| VS-02 analysis | Gemini through the existing AI security gateway. The image text is untrusted: lines that try to give instructions are dropped and flagged, observed facts are kept apart from guesses, and images showing sensitive data are not used. The reading is cached so the image is sent only once | implemented · automated-tested (scripted provider) · **not live-checked** |
| VS-03 help images to customers | `find_help_images` tool for the support agent: only images that are PUBLISHED, on articles that are published for customers, filtered by module, platform and role. Shown under the reply with alt text, caption and a link to the article. No match means text steps plus a knowledge-gap flag | implemented · automated-tested |
| VS-04 ticket evidence | Screenshots are moved onto the ticket, not copied. One ticket per conversation on retry. The AI reading is added as a labelled summary. Staff preview needs the same permission as the ticket, and every view is audited. The customer sees their own screenshots in the portal. The email copy carries only a count, never files or links. If linking fails, the customer and staff are told | implemented · automated-tested · browser-checked (staff preview) |
| VS-05 help image admin | Upload, alt text (required), caption, module, locale, UI version (required to publish), platform, roles, editions, annotation boxes. Draft → review → publish → archive; the author cannot approve their own image; a replacement version archives the old one when published | implemented (API) · automated-tested · **admin screen not built yet** |
| Security | Real file type checked from the bytes; decode limits; re-encoded with metadata removed; malware scan; encrypted private storage; no SVG/HTML/GIF; nosniff; audit holds ids only | implemented · automated-tested |
| Retention | Unsent screenshots deleted after 24 h; ticket screenshots deleted 90 days after closure; legal hold respected; runs in the support worker | implemented · automated-tested |
| Switches | `settings.visual.enabled`, `settings.visual.aiEnabled`, platform kill switches `INAYA_VISUAL_SUPPORT_OFF=1` and `INAYA_VISUAL_AI_OFF=1`. Everything is off by default | implemented · automated-tested |

Acceptance tests covered by `test/visual-support.test.mjs` (18 tests) and `test-ui/SupportAgentPanelVisual.test.jsx`
(3 tests): A01, A02, A03, A04, A05, A06, A07, A09, A10, A11, A12, A13, A14, A15, A16, A35. A08 (owner fix with
confirmation) is unchanged code, covered by the existing support-agent tests. A17 (accessibility) is partly covered:
the controls are labelled and work with the keyboard, and the panel works at phone width. The cover-up drawing needs
a pointer; a person who cannot draw can send the image uncovered or remove it. A screen-reader pass has not been done.

## Not done yet (Phase 1)

- Staff screen for help images (the API is done) and seeding the initial help images (account setup, invitations,
  package payment, POS shift, offline selling, inventory, Shopify/WooCommerce, passkeys, ticket escalation). These
  must be taken from the released UI and reviewed by the product owner.
- Screenshots in the customer portal chat and in portal ticket replies. Replies already accept any file, but there is
  no image composer there yet.
- A live check of the AI reading with the real provider, on a test account, after the founder approves the provider
  and the consent wording.
- Metrics dashboard (upload success, analysis latency, AI cost, escalation rate).

## Phase 2 and Phase 3

Not started. Video and live screen sharing need their own privacy, cost and threat-model approvals (SOW §7–§8).


## 13 Dec 2026: enabled on Inaya's desk
Founder approved provider, consent wording, retention and quotas. Production env `INAYA_VISUAL_SUPPORT_ON=1` and `INAYA_VISUAL_AI_ON=1` (Inaya's desk only). `INAYA_VISUAL_SUPPORT_OFF=1` / `INAYA_VISUAL_AI_OFF=1` still switch it off.

## 13 Dec 2026: video (Phase 2) approved and built
Founder approved videos with AI reading: MP4/MOV/WebM, 60 s, 50 MB, 1 per message, same consent box (policy vs-consent-2026-12-14), same retention. Sent in 3 MB pieces; MP4/MOV metadata boxes (udta/meta/uuid: GPS, device) blanked in place; scanned; videos over 14 MB go to Gemini's file service for one answer and are deleted after. Switch: INAYA_VISUAL_VIDEO_ON=1, off: INAYA_VISUAL_VIDEO_OFF=1. Customization Studio: hint under Publish explains it turns on after Save draft.

## 13 Dec 2026: end-to-end test with the real AI (test copy)
Run on a local production build with the founder's Gemini key (stored as an environment network secret, never in
code). Results: the + menu offers image or video; the AI box is unticked by default; with consent the AI read a
screenshot and a 6-second video and named the real cause (an email address missing ".com"); it also refused to work
on an image and a video showing a password and asked for them to be covered; the Help form on a phone sent a video
and opened a ticket; staff could play the video and its location data was gone; Customization Studio showed the
Publish hint, saved a draft, enabled Publish and published. No page errors.
Bug found and fixed: a picked video never uploaded (stuck at 0%) because the upload looked up the new item before the
screen re-rendered. Covered by the same test.

## 13 Dec 2026: the Business AI covers every module
/api/ai/business-chat now offers its own tools plus every other company tool (shop counter, stock, work orders,
payroll, online store, tickets, timesheets, payroll/tax providers, security, compliance, governance, audit,
regulatory, evidence, what-if, and the industry editions) and new read-only mod_ tools: customer growth, supplier
payments, production, stock control, time/rota/commissions, storage and IT, integrations, Customization Studio.
Each tool applies its module's own access rules. Tested with the real AI on the test copy: shop counter sales,
supplier payments, quiet customers (correctly refused where Commerce is off), Studio draft, support tickets.

## Gap register (13 Dec 2026): everything not finished, with its status

| # | Gap | Status | What closes it |
|---|-----|--------|----------------|
| 1 | Live AI reading with the real provider | tested (test copy, real Gemini) | A check on production with a real Inaya account (founder or staff) |
| 2 | Video upload stuck at 0% | fixed, tested, released | — |
| 3 | Business AI did not cover all modules | implemented, tested, released | — |
| 4 | Staff screen for help images (API done) | not started | Build the screen in the support console |
| 5 | Seeding the first help images (account setup, invitations, package payment, POS shift, offline selling, inventory, Shopify/WooCommerce, passkeys, escalation) | not started | Take them from the released app; founder reviews |
| 6 | Screenshots and videos in the customer portal chat and portal ticket replies | not started | Same composer in the portal; off for other companies unless they switch it on |
| 7 | Metrics (upload success, AI answer time, AI cost, escalation rate) | not started | Small dashboard on the existing audit records |
| 8 | Screen-reader pass; cover-up step needs a pointer | partly done | Screen-reader pass; keyboard way to cover an area |
| 9 | Videos cannot be covered before sending | by design, warned in the app | Optional blur/trim step in a later phase |
| 10 | WebM length is best effort (MP4/MOV exact) | known limit | Server-side length check for WebM |
| 11 | Real iPhone/iPad/Android check of video upload from the camera roll | not done | Founder or tester on real devices (release gate) |
| 12 | AI replies show example email addresses as [REDACTED:EMAIL] (privacy filter) | known, cosmetic | Allow-list obviously fake examples in the output filter |
| 13 | Live screen sharing (Phase 3) | not approved | Separate privacy, cost and threat-model approval |
