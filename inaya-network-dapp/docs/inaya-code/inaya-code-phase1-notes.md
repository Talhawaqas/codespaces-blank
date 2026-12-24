# Inaya Code: Phase 1 build notes (20 Dec 2026)

> **24 December 2026:** the screen described here was replaced by Private mode (`private-mode.md`). The server parts are parked.

Status: built on the development branch, switched off, not released. Tested against a sandbox Forgejo 15; the real
server (D6) and the real Filebase run (D7) are still pending.

## What was built
| Part | Where |
|---|---|
| Engine client (Forgejo/Gitea `/api/v1`, admin token, opaque names) | `src/lib/code/engine.js` |
| Control service (tenant, repos, git tokens, sweep) | `src/lib/code/service.js` |
| API | `GET/POST /api/orgs/code`, `POST /api/orgs/code/repos`, `PATCH /api/orgs/code/repos/[repo]`, `GET/POST /api/orgs/code/tokens`, `DELETE /api/orgs/code/tokens/[tokenId]` (all take `orgId`) |
| Screen | Business OS sidebar, "Inaya Code" (`src/components/business/InayaCodeView.js`) |
| Switch | `FEATURE_INAYA_CODE` (off by default) + package feature `inayaCode` (Business, Enterprise; `isNew`, so no grandfathering) |
| Sweep | inside the identity worker (every 5 min): deletes expired/revoked git tokens in the engine; removes and suspends people who left or were frozen |
| Tests | `test/inaya-code.test.mjs` (6 tests: 5 pure + 1 end-to-end with real git) |

## Rules enforced
- Every route: signed-in member (`requireMembership`: device, licence and access-scope gates), then the switch and package.
- Owner/admin only: switch on, create repository, archive/restore. Deleting a repository is not offered in Phase 1.
- Git tokens: per member, read or write, 7/30/90 days, at most 10 active, 10 new per hour. Shown once. Members with an
  authenticator app must step up (`/api/orgs/step-up`) first.
- No new collections: tenant on `orgs.code`; tokens in `api_keys` with `kind: "code"`, no token or hash stored (so a git
  token can never be used as a Business OS API key; `requireApiKey` and the API-key list also exclude `kind: "code"`).
- Identity revocation already revokes every `api_keys` row of the person, so the sweep removes their git access too.
- Audit: `code.enabled`, `code.repo.created|archived|restored`, `code.token.created|revoked`, `code.member.removed`
  via `logOrgActivity` (hash-chained).
- Engine error bodies are logged, never shown to customers (L8).

## Test results (sandbox Forgejo 15.0.14, 20 Dec 2026): 6/6 pass
Enable (owner only, idempotent) · repo create (owner only, name rules, duplicate refused) · write token clone + push ·
cross-tenant read refused · read token cannot push · raw token never stored, no hash · listing never shows tokens ·
other company cannot revoke · revoke refused at once · 7-day expiry enforced by the sweep · archived repo refuses push,
restore works · leaver's token refused, removed from the team · audit events written.
Note: run with `TEST_MONGODB_URI` set to the test database (the plan rules import the Mongo module); without it the
file reports one extra failure from the refused connection after all tests pass.

## Deviations from the ADR
- Routes follow the codebase convention `/api/orgs/code?orgId=` rather than `/api/orgs/[orgId]/code/*`.
- Step-up applies only to members with an authenticator app (the existing step-up needs TOTP). Others are not blocked.
- Tokens are deleted in the engine by setting a one-off random password and using it once (the engine needs the user's
  login to delete tokens). The password is never stored.

## To go live (needs founder approval)
1. Server (D6) with Forgejo + PostgreSQL + HTTPS. 2. Vercel env: `INAYA_CODE_URL`, `INAYA_CODE_ADMIN_TOKEN`,
`INAYA_CODE_SLUG_KEY` (secrets). 3. Switch on per company (`FEATURE_INAYA_CODE`). 4. Phase 2: backups to Filebase (D7).
