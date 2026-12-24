# Inaya Code: known limitations and open risks (after Phase 0)

> **24 December 2026:** customers get Private mode (`private-mode.md`), which needs no code server. L1 to L10 belong to the
> parked server design (Forgejo) and don't apply to Private mode. Its own limits are listed in `private-mode.md`.

**Capability status:**
- Implemented in the product: **nothing**.
- Proven in a sandbox: the Phase 0 checks.
- Tested live, approved for production, or released: **nothing**.

| # | Limitation | Plan |
|---|---|---|
| L1 | The proof ran in a sandbox on SQLite and plain HTTP, with no TLS. | Repeat the checks on the real host with PostgreSQL and TLS before claiming them. |
| L2 | Engine access tokens have **no built-in expiry**. | Inaya stores an expiry per credential; a cron revokes expired ones and the dApp shows the expiry. |
| L3 | A private org's repo-list call returns "200 with 0 repos" to outsiders, not 404, so an org name could be confirmed to exist. | Engine org names are opaque tenant slugs, never company names. |
| L4 | Forgejo's SQL dump needs SQLite ≥ 3.50 to import. With older tooling, the server restores with **no users**. | Production uses PostgreSQL (`pg_dump`/`pg_restore`). Restore tests check that the user count is above zero. |
| L5 | Retrying straight after an interrupted push can be refused for a moment (`cannot lock ref`). | Guidance text: "wait a few seconds and push again". The engine's locking stops any damage. |
| L6 | Backups were stored in a **local stand-in** for the Filebase bucket (the format's documented test hook), because the sandbox has no storage credentials. | Decision D7: re-run B2–B6 against the real bucket on the deployed host. |
| L7 | `forgejo dump` backs up the whole engine, not one tenant. | Solved for the server design by per-repository copies (`reserve-storage.md`). |
| L8 | Engine and storage errors can include file paths. | The control API maps every error to plain messages (SOW §4.3, §6.4). |
| L9 | Performance numbers come from one 4-vCPU sandbox and are not service-level targets. | Measure on the real host, then set targets (§5.1). |
| L10 | SSH, OIDC with the engine, and provider-specific import flows (GitHub/GitLab OAuth) are not tested. | Not advertised until tested end to end. Big files (LFS) and their limits are built and tested. |
| L11 | Wallet-only dApp users have no team model. | Decision D1: organisations first. |
