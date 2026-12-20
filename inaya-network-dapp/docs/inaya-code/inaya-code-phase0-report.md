# Inaya Code: Discovery Report and Phase 0 Proof

**SOW:** Inaya Code: Private Git Repository Hosting, v1.0 (29 Nov 2026)
**Side:** Inaya Network dApp (inayanetwork.com), not Business OS screens
**Date:** 20 Dec 2026
**Status:** Phase 0 complete. **Approved by the founder on 20 Dec 2026: Forgejo selected (D0).** **D1–D7 accepted as recommended on 20 Dec 2026**; server quotes requested for D6 (nothing bought yet). No product code was changed and nothing was deployed.

Read with:
- `inaya-code-architecture-decision-record.md`: the decision and the recommendation.
- `inaya-code-known-limitations.md`: what is not proven yet.
- `phase0-evidence-raw.txt`: the result line of every check.
- `scripts/inaya-code-poc/`: the scripts that produced the evidence. Anyone can re-run them.

---

## 1. Discovery (SOW §7.1)

Everything in this section was found by reading the code. Nothing here is assumed.

| Area | What exists today | What it means for Inaya Code |
|---|---|---|
| **App and hosting** | A Next.js app on Vercel: serverless functions plus Vercel crons. The database is MongoDB Atlas. Storage is Filebase (S3-compatible), via `src/lib/chunkedStorage.js` and `pinningProviders/`. | There is **no long-running server or persistent disk in today's stack**. A Git engine needs both, so it must run on a **separate host** (§7.4 already asks for isolation). Git traffic must **not** pass through Vercel functions, because of the request-size limit noted in `chunkedStorage.js` (~4.5 MB). Developers' Git clients talk to the Git host directly. |
| **Database limits** | Atlas is at its **collection limit** (noted in `chunkedStorage.js` and in standing rules). | **No new MongoDB collections.** The Git engine keeps its own database on its own host (PostgreSQL in production). The Inaya-side mapping lives as fields on existing documents: the org document and the membership document. |
| **Identity (dApp)** | Two identities. (1) **Wallets**: a signed 24-hour "read pass" (`walletReadAuth.js`) with no server session. (2) **Organisations**: email magic link, then a hashed session cookie `inaya_org_session` lasting 30 days (`orgs.js`). Roles are owner/admin/member (`orgs.js` ROLES; `orgGates.js`). MFA, passkeys and step-up exist (`mfa.js`, `passkeys.js`, `stepup.js`). Org SSO exists (`api/orgs/sso`, `workforceSso.js`). | The SOW needs organisations, teams and roles, so the **tenant is an Inaya organisation** (an `orgs` record). A wallet alone has no team model (see decision D1). Inaya is an OIDC **client** (Google, generic OIDC) but is **not an OIDC provider**, so the engine cannot "log in with Inaya" out of the box. See the auth plan in §3. |
| **Roles and permission enforcement** | `requireMembership(req, orgId, { requireManage })` in `orgs.js`, plus `orgGates.js` helpers (`canManageOrg`, …). Every route checks on the server. | The Inaya Code control API reuses `requireMembership` and adds Inaya Code roles: Owner, Admin, Write, Read, None. These live on the membership document. |
| **Scoped credentials** | `api-keys.js`: scopes `full`/`read`, expiry of 30, 90, 180 or 365 days, revocation, rate limiting. | This is the pattern for Git credentials: scoped, with an expiry, revocable, and listed in the UI. |
| **Audit** | `auditChain.js` (`appendAuditEntry`, a hash chain with `verifyChainIntegrity`) and `org-activity-log.js` (`logOrgActivity`). | Every Inaya Code event in SOW §3.13 goes into these. No new audit store is needed. |
| **Feature gating** | `planGates.js` (`PLAN_FEATURES`, `requirePlanFeature`), `addOns.js`, `moduleGate.js`, and feature flags. | Add one `inayaCode` capability with a feature flag that defaults to **off**. The package placement is a founder decision (D4); pricing is out of scope (§12). |
| **Inaya Storage Protocol** | `chunkedStorage.storeBytesChunked` / `readBytesChunked`. The key is derived with PBKDF2 and used for AES-256-GCM, piece by piece. Each encrypted piece is split into **alpha/beta halves**, so no single shard holds the file. The pieces go to the Filebase bucket or to the company's own routed storage. Also available: `backupEngine.js` (replica pinning, integrity sweeps, recovery) and `keys/service.js` (per-org key custody, with customer-managed key options). | This is a ready-made **encrypted backup destination**. The proof used exactly these functions (§4). Repository backups can use the org's existing key custody, including customer-managed keys. |
| **dApp navigation** | Sidebar groups in `src/app/page.js`: Start, Storage, Earn, **Apps & tools**, Learn, **For business**, Company. | The entry point is "Inaya Code" under **For business**, or under Apps & tools (D5). It is hidden unless the flag is on and the org is entitled. |
| **Request size limit** | Vercel function body limit (see above). | The web browser and control API run on Vercel. Git push and clone run on the Git host. |

### Integration map (SOW §7.3, adapted to the facts above)

```
Browser (dApp "Inaya Code")
   │  existing org session (inaya_org_session) + MFA/step-up policy
   ▼
Vercel: /api/orgs/[orgId]/code/*   ← NEW control API (requireMembership, planGates, auditChain)
   │  platform service token (narrow, server-only secret); "sudo" as the mapped engine user
   ▼
Git host (separate VM): Forgejo  ── its own PostgreSQL ── persistent repo volume (ext4/xfs on block disk)
   ▲
   │  HTTPS Smart HTTP, per-person Inaya Git credential (scoped, expiring, revocable)
Developer's git client  →  https://code.inayanetwork.com/<tenant-slug>/<repo>.git

Backup:  Forgejo dump (engine-supported, consistent) → storeBytesChunked (AES-256-GCM, alpha/beta halves)
         → Filebase / org-routed storage → read-back verification → signed manifest (on the org record)
```

---

## 2. Git engine evaluation (SOW §3.1)

Both engines were run here as unmodified upstream binaries, as a non-root user, and put through **the same 24 checks**. Results: Forgejo 24/24, Gitea 24/24 (see §4).

| Criterion | Forgejo 15.0.14 | Gitea 28.5.0 |
|---|---|---|
| Release status | Two maintained lines (17.x and 15.x) were both patched on 17 Dec 2026. 15.x was chosen for the proof. | Latest stable 28.5.0. |
| Licence and governance | GPL-3.0-or-later; community governed (Codeberg e.V.). Running it **unmodified as a separate service** creates no source-sharing duty for Inaya's own code. | MIT; governed by a company (Gitea Ltd). |
| Organisations, teams, repo permissions | Yes: teams with read/write per repo; private-only mode (`FORCE_PRIVATE`). | Same. |
| Git Smart HTTP | Yes (tested). | Yes (tested). |
| SSH | Built in; **switched off in the proof** (SOW: HTTPS first). | Same. |
| Git LFS | Built-in LFS server; storage can be local or S3 (`[lfs]`). | Same. |
| API for provisioning | Full REST: admin users, orgs, teams, repos, migrations, tokens, `sudo`. | Same. |
| Backup / restore | `forgejo dump` (repos, data, SQL). **Its SQL output needs SQLite ≥ 3.50 to import**; the proof found this and fixed it (limitations L4). | `gitea dump`; imported with the older SQLite too. |
| Auth integration | OAuth2/OIDC login sources, reverse-proxy header auth, personal access tokens with scopes. | Same. |
| Upgrade path | Version line documented; dump/restore and DB migrations on startup. | Same. |

**Selection: Forgejo**, run unmodified. The SOW names it first, the results matched Gitea exactly, and its community governance and copyleft licence match Inaya's positioning. **Gitea is a proven fallback**: the same scripts pass on it, so switching later would be cheap. No fork is needed (§3.1).

---

## 3. Authentication and authorisation plan (SOW §3.9, §3.10, §4.1)

1. **People never get a separate engine password.** The control API creates the engine user, organisation and teams when Inaya Code is turned on (exact mapping in D2). Members sign in to the dApp as they do today.
2. **Web screens** (repo list, file browser, commits, settings) are built **in the dApp**. They call the control API, which calls the engine API as the mapped user (the `sudo` header with a server-only platform token). Customers never see the engine's own admin pages.
3. **Git over HTTPS** uses an **Inaya Git credential**. It is minted by the control API as a scoped engine access token: `read:repository` or `write:repository`, with the user's own team grants. It is shown once, and listed and revocable in the dApp. The proof showed a revoked token is refused **at once** (S8). Engine tokens have **no built-in expiry**, so Inaya stores an expiry and a Vercel cron revokes expired tokens (limitations L2).
4. **Changes take effect immediately**:
   - removing a member takes them off the team (S9);
   - suspending a member sets `prohibit_login` (S9);
   - suspending an org suspends every mapped user and revokes their tokens.

   All of this is idempotent and safe to retry, with a reconciliation sweep in the existing cron pattern.
5. **MFA/passkey policy** is enforced on the dApp side when a Git credential is created. Creating a credential uses the existing `stepup.js`.
6. **Tenant isolation is enforced in two places**: the control API (`requireMembership` and a check that the repo belongs to this org) and the engine (team permissions). Negative tests S6/S7 passed. Engine org names will be **opaque tenant slugs**, not company names, because a private org's list call returns "200 with 0 repos" rather than 404 (limitations L3).

---

## 4. Phase 0 proof: what was run and what happened

**Environment:** this cloud sandbox. Linux, 4 vCPU, 15 GB RAM, local disk. Engine on SQLite and plain HTTP on 127.0.0.1 (**production uses PostgreSQL + TLS**). Git 2.43. Real `git` clients were used for every Git step; nothing was mocked.

**People in the test:**
- **Org A:** alice and bob (write), carol (read).
- **Org B:** dave.
- **Platform operator:** the control-plane identity.

| # | Check (SOW ref) | Forgejo | Gitea |
|---|---|---|---|
| S1 | Private repo created by the control plane (§8.2-1) | ✅ | ✅ |
| S2–S4 | Clone, commit and push; a second developer fetches/pulls (2–4) | ✅ | ✅ |
| S5 | Read-only member can clone but **push is refused** (5) | ✅ | ✅ |
| S6 | Unassigned user **cannot clone** (6) | ✅ | ✅ |
| S7 | Org B user: repo 404, search finds 0, org A repo list empty (7) | ✅ | ✅ |
| S8 | Revoked credential refused immediately (8) | ✅ | ✅ |
| S9 | Team removal **and** account suspension both block Git (9) | ✅ | ✅ |
| S10 | Import from an HTTPS remote keeps every branch and tag (8/8 refs); import token found 0 times in logs or DB (10) | ✅ | ✅ |
| S11 | Large repo (30 MB random blob + 2,000 files): push ~2.2 s, fresh clone ~0.45–0.56 s (11) | ✅ | ✅ |
| S12 | 3 parallel pushes to different branches all succeed. 3 to the same branch: 1 accepted, 2 rejected as non-fast-forward, no corruption (12) | ✅ | ✅ |
| S12b | 20 simultaneous clones of the large repo all complete and pass `git fsck` (7.8 s / 8.5 s total) | ✅ | ✅ |
| P1 | Push killed mid-transfer, then retried: server head matches. The first retry is briefly refused while the server finishes the cut-off push (`cannot lock ref`), and the second succeeds. | ✅ | ✅ |
| P2 | Graceful restart **and** `kill -9` restart, then `git fsck --full` is clean | ✅ | ✅ |
| S20 | Access tokens found in engine logs: 0 (20) | ✅ | ✅ |
| B1 | Engine dump (consistent, engine-supported; engine stopped) | ✅ 141 MB in 0.2 s | ✅ 135 MB in 0.4 s |
| B2 | Dump encrypted and stored through the Inaya Storage Protocol functions, then read back and the hash checked (13–14) | ✅ 9 pieces, 22 objects, 1.6 s | ✅ 1.4 s |
| B3 | Blocked: other tenant's restore, edited manifest, wrong key, **one altered byte in a piece**, altered stored manifest, missing piece. No single shard contains plaintext. | ✅ | ✅ |
| B4 | **Original live volume deleted**, then restored from storage into a clean location (15) | ✅ 0.9 s | ✅ 0.8 s |
| B4b | Engine database rebuilt from the dump (7 users) | ✅ | ✅ |
| B5 | `git fsck --full` clean on every repo; **all 16 branch/tag refs identical** to before the backup (16) | ✅ | ✅ |
| B6 | Restored engine serves the repo: clone works, permissions and credentials restored | ✅ | ✅ |

**What these numbers are:** a baseline on one small sandbox machine (§5.1 says not to invent targets). They are **not** production service levels. Real targets come after the Phase 1 host exists and is measured.

**Problems the proof found (now handled in the design):**
1. Forgejo's SQL dump uses `unistr()`, which older SQLite tools can't read. Restores must use SQLite ≥ 3.50, or PostgreSQL with `pg_dump`/`pg_restore` (the production plan). Before the fix, the restored server came up with **no users**. That is exactly the "backup exists but cannot be restored" risk in §11.
2. A retry straight after an interrupted push can be refused for a moment. The setup instructions and the error text in the dApp must say "wait a few seconds and push again". The engine's ref locking prevented any damage.
3. Engine errors can include server file paths (seen in the stand-in storage). The control API must turn them into plain messages (§4.3).

---

## 5. Storage and backup design (SOW §3.2, §3.3, §3.14–3.16)

- **Live repos:** a persistent block disk (ext4/xfs) attached to the Git host. Never Filebase/IPFS. This is the SOW's own boundary (§3.16); the proof confirmed it works with locking, restarts and concurrency.
- **Backup:**
  1. A nightly `forgejo dump` (plus `pg_dump`) taken with a consistent procedure.
  2. Encrypted through `storeBytesChunked` with the **org's data key from `keys/service.js`**. One backup per tenant, so one tenant's key can never open another's data.
  3. Stored in Filebase, or in the company's routed storage.
  4. Read back and hash-checked straight after upload.
  5. A signed manifest records: backup id, tenant, engine and version, time, plaintext SHA-256, the CIDs, and where the data is stored.
  6. The manifest is kept as a field on the org record (no new collection).
- **Validation (§3.15):** a backup counts as "validated" only after the read-back check. It counts as "recoverable" only after a scheduled **restore test into an isolated location**, with `git fsck --full` and a ref comparison. That is exactly what B4–B6 did.
- **Restore safety:**
  - A restore always goes to a new location first.
  - Promoting it over a live repo needs owner confirmation plus step-up.
  - It is refused if the live repo is newer than the backup.
  - Every step is audited.
- **Retention and alerts:** retention is configurable per org. A backup older than its schedule, or a failure, raises an admin alert and shows on the existing backup-health surfaces (`backupHealth.js`).
- **Per-tenant dumps:** `forgejo dump` covers the whole engine. For per-tenant backups, Phase 3 needs either per-repo bundles (`git bundle` plus metadata) or one engine per large tenant. This is decision D3; the proof used a whole-engine dump.

---

## 6. Recommendation

**Proceed to Phase 1 with Forgejo**, deployed as an isolated service on its own VM with PostgreSQL. It should sit behind `code.inayanetwork.com`, use HTTPS only, have SSH switched off, and be controlled entirely through a new Inaya Code control API in the dApp.

This is not a production approval. The §8.3 release gate still applies in full.

### Decisions needed from the founder before Phase 1

| # | Decision | Recommendation |
|---|---|---|
| **D0** | Approve the Phase 0 results and architecture (SOW gate) | Approve |
| **D1** | Tenant = Inaya organisation (email-session members). Wallet-only users get no Inaya Code at first. | Yes. Wallets have no team model; a wallet "personal workspace" can come later. |
| **D2** | One engine org per Inaya org, mapped by an opaque slug; Inaya roles map to engine teams | Yes |
| **D3** | Per-tenant backup method: per-repo `git bundle` + metadata (one engine) or an engine per large tenant | Per-repo bundles to start |
| **D4** | Which package gets Inaya Code, behind a default-off flag | Founder's call (pricing is out of scope) |
| **D5** | Sidebar placement: "For business" or "Apps & tools" | For business |
| **D6** | **Hosting spend**: one small VM (2–4 vCPU, 8 GB RAM, 100+ GB disk) for the Git host, plus a domain record. Today's stack (Vercel/Atlas/Filebase) cannot run it. | Approve one VM, size confirmed after quotes. Nothing is bought without your OK. |
| **D7** | Run the B2–B6 backup flow against the **real Filebase bucket** on the deployed host. The sandbox has no storage credentials, so it used a local stand-in through the format's documented test hook. | Yes, first task of Phase 1 |

### D6 server quotes (Hostinger catalog, 20 Dec 2026, USD; not ordered)

| Plan | vCPU / RAM / disk | Monthly billing | 1-year billing | 2-year billing |
|---|---|---|---|---|
| KVM 1 | 1 / 4 GB / 50 GB | $8.99 first month, then $19.49/mo | $83.88 first year, then $155.88/yr | $155.76 first term, then $287.76 |
| **KVM 2 (recommended)** | 2 / 8 GB / 100 GB | $11.99 first month, then $24.49/mo | **$119.88 first year (~$10/mo)**, then $203.88/yr | $215.76 first term, then $359.76 |
| KVM 4 | 4 / 16 GB / 200 GB | $19.99 first month, then $42.99/mo | $179.88 first year, then $371.88/yr | $311.76 first term, then $695.76 |

The account has no VPS today. The `code.inayanetwork.com` DNS record costs nothing extra. Backups go to the existing Filebase bucket.
