# Inaya Code: Private mode (24 Dec 2026)

Status: live since 24 December 2026 (`FEATURE_INAYA_CODE` switches it off). Private mode is
the only mode: there is no "off" setting. It replaces the Forgejo server design for customers, so no code server is needed.

## The claim, and what must be true first
> Your code is encrypted on your own device before it reaches us. We don't have the key, so we can't read it.

| # | Condition | State |
|---|---|---|
| 1 | The key is made on the customer's device and never reaches us, also not in a backup or an error | Built and tested. The server refuses any request that contains key material |
| 2 | Members pass the key to each other encrypted | Built and tested. The invite code goes from person to person, never through us |
| 3 | Viewing, comparing and searching run on the device | Built and tested in the browser and in the app |
| 4 | No AI reads the code | True: nothing connects AI to Inaya Code. If that ever changes it must be off by default and explained |
| 5 | An outside security expert checks it before wide advertising | **Open.** Pack for the reviewer: `security-review-pack.md` |

Until 5 is done: do not advertise the claim widely, and do not write "zero-knowledge" or "end-to-end encrypted".

## What we can and can't see
| We can't see | We can see |
|---|---|
| Code, file names, project names and descriptions, branches, commit messages, authors inside git, commit ids, big files and their fingerprints | Company and user names and emails, number of projects, storage used, when something was saved, by whom, how big it was, who has been invited |

## How it works
| Step | What happens |
|---|---|
| Switch on (owner or admin) | The browser makes the person's key, the company key and a recovery key. Two password-protected files are downloaded (own backup, company recovery). Both must be opened again before Inaya Code can be switched on |
| Invite | An admin copies a code and sends it to the person themselves. It works once, for that person only, for 7 days |
| Join | The person's browser makes their own key, opens the company key with the code, and saves a checked backup file |
| Save | Git packs the changes on the device; they are encrypted in 8 MB parts and sent to storage. The list of parts is encrypted too |
| Open | The parts are fetched, checked and opened on the device. An older or changed version is refused |
| Delete a project | The owner or an admin types its name. First the project's own key part is destroyed, then all its files. If the storage doesn't answer, a daily clean-up tries again until nothing is left, and it looks once more after two hours for a late upload |
| Someone leaves | Access stops at once. An admin changes the company key; everyone who stays gets it automatically |
| Lost key | A member asks for a new invite. An admin uses the company recovery file. **Without any backup or recovery file nobody can open the code, and that includes us** |

Cryptography (Web Crypto only): P-256 ECDH, HKDF-SHA256, AES-256-GCM, HMAC-SHA256, PBKDF2-SHA256 with 600,000 rounds
for backup files. Backup files use the same format as the dApp's `.inayakey` files.

Where things are: `src/lib/code/private/` (core, client, server, store, gitread, device), `src/app/api/orgs/code/private/`,
`src/components/business/InayaCodeView.js` and `InayaCodeProject.js`, and the app and command line in `inaya-code-app/`.

**Each project has its own key part** (since 24 Dec 2026). The keys of a project are made from the company key and a random
part that only our server keeps, in the database and never next to the files. Neither half opens anything alone: we still
can't read code, and when a project is deleted its part is gone, so a copy of the files left anywhere can't be opened, not even
with the company key.

## Earlier versions
The server can't tell a good save from a harmful one, so nothing a save replaces is lost at once (`commit` in `server.js`).

| | |
|---|---|
| Kept for 30 days | Every version that holds something the next one doesn't, and the last one before another device or person saved. Of the rest, those in use for two minutes, and at least one an hour |
| When the room is used up | A project keeps up to 60 versions, 40 of them of the kind that lose something. Only versions over seven days old make room for those; otherwise the save is refused (`KEPT_FULL`). A save that only adds is never refused for this reason |
| Going back | Owner or admin, on the website, also when the newest version can't be opened. The device opens the old record and saves it as the newest, so going back can be undone |
| Storage | Not counted for the customer. At most the size of the plan, or 5 GB if that is more |
| What to tell customers | Something removed from a project's history can stay in an earlier version for up to 30 days. Deleting the project removes all versions at once |

The daily clean-up removes versions older than 30 days and counts the used storage again.

## Deletion: what we may say
> Delete a project and it's removed from our storage straight away. Its key disappears from our backups within 14 days, and after that nobody can open any copy that was left behind.

The 14 days are our own database backups. Copies people have on their own computers stay there. Someone who used the project
and deliberately saved its key part could still open a copy they also saved.

## The dApp version (`/code`)
For one person or a small team (up to 10). Same encryption, same app and command line, same screens. Switched off
(`NEXT_PUBLIC_INAYA_CODE_DAPP`). Technical details: the top of `src/lib/code/private/spaces.js`.

| | Business OS | dApp |
|---|---|---|
| Sign in | Company account | Wallet signature, or an email link that opens Inaya Code only |
| Encrypted files | Private bucket | IPFS (a Filebase IPFS bucket). Anyone with an address can fetch the encrypted copy, nobody can open it |
| Free storage | Default 20 GB (`INAYA_CODE_DEFAULT_LIMIT_GB`) | 1 GB. At most 200 free spaces (`INAYA_CODE_FREE_SPACES`) |
| People | Company members | Added by the owner, by email or wallet address |

**Team and DevOps on the dApp** (founder decision 25 Dec 2026: the same dollar prices as the Business add-ons). A space buys a pack for a month or a year
through the same orders as storage (`plans.js`, `pack.order`), confirmed in Admin > Billing. It is kept in the space as `code.pack` and read by `levels.js`.
A change turns the rest of the old pack into days by its price. Seven days of grace, then only starting new things is refused. Reviews, issues, build machines
and jobs use the same rows in `_meta` as companies do, with the space as `orgId`; `machineAuth` accepts a machine only on the side its owner exists on.
ERX, invoices and the company's notification list stay in Business OS (`tellSpace` in `tell.js` writes to the wallet's list or sends a short email).
Tests: `inaya-code-app/test/spaces.test.mjs`, and the usual suites with `INAYA_TEST_SPACE=1`.

Say "encrypted and stored on IPFS". Don't say "fully decentralized": our copy depends on Filebase. Some IPFS nodes may keep
the encrypted copy after we remove ours, which is why the key part is destroyed.

## Paid storage (both versions)
On with `INAYA_CODE_SALES=on`. Prices are in `src/lib/code/private/plans.js`. The buyer gets an invoice number and the permanent
Payoneer link saved in Admin > Billing, and types the number there. The founder presses **Payment received** on that page,
which opens the storage. The 100 GB plan by the month is paid three months at a time, because cards start at $20. Nothing is
charged automatically. When a plan ends there are 7 days of grace, then new uploads stop above the free size. Nothing is deleted.

## Limits we say openly
- The website itself comes from us. In theory a changed website could misuse a key while someone uses it. The desktop app and the command line are installed copies and don't change by themselves; that is safer for very sensitive code. Every "encrypted in the browser" product has this limit.
- Sizes, times and the number of saves are visible to us.
- Someone who leaves keeps what they already had on their computer. The new company key protects what is saved afterwards.
- We can't run pull requests, branch rules, code scanning or automatic builds on our side, because we can't read the code.
- Projects over 250 MB open in the app, not in the browser.
- Big files (Git LFS) stay stored when the branch that used them is deleted, until a manager removes them (`devops-phase-1.md`). File locking is not supported.
- The Business version is private cloud storage. Do not call it decentralized.

## Live since 24 December 2026
1. Two storage spaces, each only for code: `INAYA_CODE_S3_BUCKET` (private) and `INAYA_CODE_IPFS_BUCKET` (IPFS, for the dApp version). The saved Filebase keys are used unless `INAYA_CODE_S3_ACCESS_KEY` and `INAYA_CODE_S3_SECRET_KEY` are set. Once the names are set, the website does the rest within five minutes (`storageCheck.js`, from the identity worker): it makes a missing space, lets the website use it, and tests saving, size limits, reading, privacy and deleting with a throwaway file. It retries until everything is right, then tests every week and emails the founder when the result changes. Admin > Billing shows the last result and has a **Set up and test** button. Filebase makes every space an IPFS one when it is created over the API, so the private Business space has to be made by hand in the Filebase console (type S3). The check refuses an IPFS space for Business.
2. Switches on in production: `FEATURE_INAYA_CODE`, `NEXT_PUBLIC_INAYA_CODE_DAPP` (needs a new build), `INAYA_CODE_SALES`. The payment link is in Admin > Billing.
3. The apps (0.1.0 for Windows, Mac and Linux) are on the download page.
4. Tested on the live website with the real storage, one full customer journey per version: sign in, backup files, project, access code, sending and downloading code with a large file, order with the payment link, cancelling, deleting. dApp: also a second person on a phone, removing that person, and the email sign-in link.
5. Still planned: the outside review, before wide advertising.
