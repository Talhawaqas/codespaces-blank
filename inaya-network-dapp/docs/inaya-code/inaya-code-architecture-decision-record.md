# ADR-IC-001: Inaya Code Git engine and storage architecture

**Status:** Accepted. The founder approved the Phase 0 results and Forgejo on 20 Dec 2026 (SOW §3.4 gate passed). Decisions D1–D7 were accepted as recommended on the same day; the D6 server is awaiting quotes.
**Date:** 20 Dec 2026

## Context
Inaya Code adds private Git hosting to the Inaya Network dApp. The SOW forbids building a Git server ourselves and forbids live Git on sharded/IPFS storage. The dApp runs on Vercel serverless, with MongoDB Atlas (at its collection limit) and Filebase. None of these can hold live Git repositories.

## Decision
1. **Engine: Forgejo, the 15.x maintained line (15.0.14 at the time of testing).** It runs unmodified as an isolated service on its own VM, under its own service account (never root; Forgejo refuses to run as root), with its own **PostgreSQL** database. SSH is off and HTTPS Smart HTTP is the only transport. `FORCE_PRIVATE`, `DISABLE_REGISTRATION` and `REQUIRE_SIGNIN_VIEW` are set. There is no public admin interface. **Gitea 28.5.0 is the tested fallback.**
2. **Live storage:** a persistent block disk on the Git host.
3. **Control plane:** a new Inaya Code API in the dApp (`/api/orgs/[orgId]/code/*`). It reuses `requireMembership`, `planGates`, `auditChain` and `org-activity-log`, and stores its mapping as fields on existing org/membership documents (no new collections). It talks to the engine with a server-only platform token.
4. **Identity:**
   - No separate engine accounts for customers. The engine users are created by the control plane.
   - Git uses Inaya-issued scoped tokens, with an Inaya-side expiry enforced by a cron.
   - Suspension and removal propagate at once.
5. **Backup:**
   - The engine-supported dump (plus `pg_dump`) is encrypted with the Inaya Storage Protocol (`storeBytesChunked`) under the org's data key from `keys/service.js`.
   - A signed manifest is kept, and the backup is read back and verified straight after upload.
   - A scheduled isolated restore runs with `git fsck` and a ref comparison.
   - The protocol is a backup destination only, never the live filesystem.

## Evidence
The Phase 0 sandbox proof covered 24 checks per engine, all passing: `inaya-code-phase0-report.md` §4 and `phase0-evidence-raw.txt`.

## Consequences
- A VM and its upkeep are needed: patching, monitoring, and disk capacity (founder decision D6).
- Git traffic does not touch Vercel, so the function size limit does not apply.
- Engine tokens have no native expiry, so Inaya must enforce expiry.
- Per-tenant backup needs per-repo bundles or separate engines (D3).
- Restores must use PostgreSQL tooling, or SQLite ≥ 3.50 for SQLite dumps.

## Alternatives rejected
- **Writing our own Git server:** forbidden by the SOW.
- **Git directly on Filebase/IPFS:** no POSIX locking or atomic ref updates, and forbidden by SOW §3.16.
- **Forking the engine:** not needed. Everything required is done through configuration and the API.
