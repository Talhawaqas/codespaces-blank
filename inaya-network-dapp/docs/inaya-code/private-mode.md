# Inaya Code: Private mode (24 Dec 2026)

Status: built and tested on the development branch. **Not released.** Switched off (`FEATURE_INAYA_CODE`). Private mode is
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
| Someone leaves | Access stops at once. An admin changes the company key; everyone who stays gets it automatically |
| Lost key | A member asks for a new invite. An admin uses the company recovery file. **Without any backup or recovery file nobody can open the code, and that includes us** |

Cryptography (Web Crypto only): P-256 ECDH, HKDF-SHA256, AES-256-GCM, HMAC-SHA256, PBKDF2-SHA256 with 600,000 rounds
for backup files. Backup files use the same format as the dApp's `.inayakey` files.

Where things are: `src/lib/code/private/` (core, client, server, store, gitread, device), `src/app/api/orgs/code/private/`,
`src/components/business/InayaCodeView.js` and `InayaCodeProject.js`, and the app and command line in `inaya-code-app/`.

## Limits we say openly
- The website itself comes from us. In theory a changed website could misuse a key while someone uses it. The desktop app and the command line are installed copies and don't change by themselves; that is safer for very sensitive code. Every "encrypted in the browser" product has this limit.
- Sizes, times and the number of saves are visible to us.
- Someone who leaves keeps what they already had on their computer. The new company key protects what is saved afterwards.
- We can't run pull requests, branch rules, code scanning or automatic builds on our side, because we can't read the code.
- Projects over 250 MB open in the app, not in the browser.
- Big files (Git LFS) stay stored when the branch that used them is deleted. File locking is not supported.
- This is private cloud storage. Do not call it decentralized.

## Before release
1. A private Filebase bucket only for code (S3, never IPFS), its three settings, and CORS for GET and PUT from the site. Then run the tests against it.
2. Connect the storage plan a company buys to its limit (`vault.limitBytes`; default 20 GB).
3. The Mac installers built and opened once on a real Mac.
4. Publish the installers and set `released: true` for `inaya-code` on the download page.
5. The outside review, before wide advertising.
