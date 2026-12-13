# AI Visual Support: discovery and integration points

SOW: *Inaya AI Visual Support, Engineering Scope of Work v2.0* (13 Dec 2026). This is step 1 of §10 ("inspect
existing support routes, tenant authorization, ticket schema, AI security layer, storage and UI components;
document integration points before coding").

## What already exists (reused, not rebuilt)

| Need in the SOW | Existing code | Notes |
|---|---|---|
| Signed-in `? Help` agent | `src/lib/supportAgent.js`, `POST /api/ai/support-agent`, `SupportAgentPanel.js` | Gemini tool loop, Groq fallback, AI security gateway on input and output. Text only today. |
| Help & Support form | `HelpSupportView.js`, `POST /api/help/ticket`, `src/lib/help.js` | Files a ticket on Inaya's own desk (`INAYA_SUPPORT_ORG_ID`) through the shared pipeline. |
| Support Desk, tickets, numbering | `src/lib/support/tickets.js`, `flows.js` | Per-desk prefix, idempotency keys, SLA, AI triage, audit chain. |
| Portal chat + handoff | `src/lib/support/ai.js` `chat()` / `handoffChat()`, `PortalApp.js` | Answers only from published KB; handoff is idempotent (`chat:<sessionId>`). |
| Ticket attachments | `src/lib/support/attachments.js` | Type allow-list, magic bytes, malware scan (`scanner.js`), encrypted object storage (`s3-compat/store.js`, per-org `support-attachments` bucket), permission re-check and audit on every download, `nosniff` + sandbox CSP. |
| Large uploads | `src/lib/support/uploads.js` | 3 MB chunks, TTL collection for abandoned chunks. |
| Ticket replies with files | Portal (`PortalApp.js`) and agent console (`SupportView.js`) | Already attach any allowed file to a reply. |
| Help articles with review | `src/lib/support/kb.js` | DRAFT → IN_REVIEW → PUBLISHED → ARCHIVED, versions, reviewer ≠ author, `manage_kb` permission. |
| Retention | `src/lib/support/retention.js` | Hourly lock, legal hold respected. |
| AI security | `src/lib/aiSecurity/*`, `gatedJson()` in `support/ai.js` | Rate limit, approved model, prompt-injection and PII screening, output validation. |

## Decisions in this implementation

- **No new MongoDB collections.** Customer screenshots and official help images are records in the existing
  `supportAttachments` collection, told apart by `kind: "visual"` and `kind: "help_media"`. They have no
  `ticketId` until linked, so every existing ticket query (which filters by `ticketId`) is unaffected.
  Consent is stored on the attachment record (`consent`), with an audit event for every grant and revocation.
- **Storage:** the same encrypted object storage and bucket as ticket attachments. Bytes never go in the database.
  This is support evidence the customer chose to share; it is separate from zero-knowledge document storage,
  which is not touched.
- **Images are re-encoded** with `sharp` (PNG/JPEG/WebP only, pixel limit, EXIF orientation applied, all metadata
  dropped) before they are stored. Only re-encoded images are ever shown inline; everything else stays a download.
- **Feature switch:** `settings.visual` on the support desk (off by default) plus a platform kill switch
  (`INAYA_VISUAL_SUPPORT_OFF=1`). AI analysis has its own switch (`settings.visual.aiEnabled`). With either off,
  text-only support is unchanged (A16, A35).
- **Vision provider:** Gemini through the existing `callModel()` seam and `gatedJson()` (same model the support
  agent already uses). Image text and model output are untrusted evidence, never instructions.
- **Request size:** the hosting platform limits one request to about 4.5 MB. The browser shrinks and re-encodes a
  picked image before upload (also removing metadata); the server still enforces the configured limits.

## Not reused / gaps found

- The portal chat (`support/ai.js chat()`) serves every company's customer portal, not only Inaya's. Image input
  there is gated by the same per-desk switch, so it stays off for other companies unless they turn it on.
- No inline image viewer exists for staff; downloads are forced. A sanitized-image preview is added for
  `kind: "visual"` and `kind: "help_media"` records only.

## Founder decisions needed before the switch is turned on

1. Provider and data handling: confirm the Gemini API account is on a paid tier (Google does not use paid-tier
   API data to improve its products) and approve the consent wording.
2. Retention: proposed 24 hours for screenshots never sent to a ticket, 90 days after a ticket closes for
   ticket screenshots.
3. Quotas: proposed 30 uploads per person per hour, 20 AI image checks per person per day, 300 per desk per day.
