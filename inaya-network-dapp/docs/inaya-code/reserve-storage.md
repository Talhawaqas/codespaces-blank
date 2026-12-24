# Inaya Code: reserve storage and big files (24 Dec 2026)

> **24 December 2026: parked.** Private mode (`private-mode.md`) replaced this design for customers: code is encrypted on their
> devices, so no code server or working copy is needed. Kept for the case that a server is added later.

Status: built and tested in the sandbox with a real Forgejo 15, real git and real git-lfs. **Not deployed.** Still to do on the
real server: the real Filebase bucket (D7), HTTPS, PostgreSQL, load.

## The idea (founder, 24 Dec 2026)
The original code lives encrypted in reserve storage. The server's disk holds only a working copy while people use it, so a
small server can serve many companies, and code storage can be sold as part of a Corporate Reserve plan.

## How it works
| Moment | What happens |
|---|---|
| Someone pushes | The push goes to the working copy on the server's disk. About 5 seconds later the whole repository is packed, checked by git, encrypted, stored, and read back |
| Nobody uses it for 24 hours (`INAYA_CODE_IDLE_HOURS`) | The working copy is removed, only if the stored copy has exactly the same branches and tags and still opens |
| Someone opens it again | Access is checked, the stored copy is fetched, checked by git and put back. Everyone else waiting shares that one fetch |
| Big files (Git LFS) | Go straight to the reserve, encrypted, and are never kept on the server's disk |
| The server is lost | `recover` marks every stored repository as resting; each returns when first opened |

Each company has its own encryption key and storage limit. At the limit, pushes and big files stop; reading always works.

## Limits to know
- This does not change ADR-IC-001: **live git still runs on a normal disk**. The reserve holds packed copies, never the live files.
- Between a push and the end of its save, the newest commits are only on the server's disk (seconds for small
  repositories, longer for large ones). If the server dies in that time, they are lost there; the developer still has them.
- Every save stores the whole repository again, and the last 2 copies are kept (founder, 24 December 2026). The storage shown to a company counts one copy.
- It saves **disk**, not much memory. The server still needs memory for people working at the same moment.
- Opening a resting repository takes as long as its download. The sandbox took under 0.1 s for a tiny one on a local disk;
  real numbers must come from the real server.
- The code server can read code while it works on it (git needs that). Do not call Inaya Code "zero-knowledge" or "end-to-end encrypted".
- Big files are not deleted when a branch that used them is deleted. File locking (`git lfs lock`) is not supported.
- Release attachments made in the engine's own web pages stay on the server's disk.
- A Corporate Reserve purchase does not set the code storage limit by itself yet: `setStorageLimit` exists, the link to a purchase does not.

## Server settings
Engine (`app.ini`): listen on `127.0.0.1` only; `LFS_START_SERVER = false`; `LOCAL_ROOT_URL` = its own local address; never
run the admin task that deletes records of missing repositories (resting ones look missing to it).

Gateway: `node scripts/inaya-code-gateway.mjs`, same system user as the engine, behind HTTPS (Caddy or nginx).

| Variable | Meaning |
|---|---|
| `INAYA_CODE_ENGINE_URL`, `INAYA_CODE_PUBLIC_URL` | the engine's local address; the public HTTPS address |
| `INAYA_CODE_REPO_ROOT`, `INAYA_CODE_STATE_DIR` | the engine's repository folder; the gateway's own folder. **Both on the same disk** |
| `INAYA_CODE_STORAGE_KEY` (secret) | 64 hex characters. **Keep a copy away from the server: without it, stored code cannot be opened** |
| `INAYA_CODE_SIGNING_KEY`, `INAYA_CODE_GATEWAY_KEY` (secrets) | sign big-file links; let the Business OS read storage use |
| `INAYA_CODE_S3_BUCKET`, `INAYA_CODE_S3_ACCESS_KEY`, `INAYA_CODE_S3_SECRET_KEY`, `INAYA_CODE_S3_ENDPOINT` | the storage bucket (its own bucket, not the documents one). Default endpoint: Filebase |
| `INAYA_CODE_IDLE_HOURS` (24), `INAYA_CODE_MAX_FILE_GB` (5), `INAYA_CODE_DEFAULT_LIMIT_GB` (20) | optional; the 20 GB default is a placeholder until the founder sets plan sizes |

Nightly: `pg_dump` the engine's database, then `save-engine <file>`. The reserve holds the code; people, permissions and
repository records are in that database, so a full recovery needs both: `load-engine`, restore the database, then `recover`.

In Vercel: `INAYA_CODE_URL` becomes the gateway's public address, plus `INAYA_CODE_GATEWAY_KEY`.

## Tests
`test/inaya-code-gateway.test.mjs` (set `INAYA_CODE_FORGEJO_BIN`; the engine refuses to run as root).
