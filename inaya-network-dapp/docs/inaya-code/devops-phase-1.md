# Inaya Code DevOps, Phase 1: trust, recovery and releases (25 Dec 2026)

Everything here is built and tested. What needs a switch is off until the founder says yes.

| Part | Switch | State without it |
|---|---|---|
| Earlier versions protected, broken uploads continue, unused big files, backup test, key store, health counts | none | on with the next release |
| Signed saves and the check code | `INAYA_CODE_SIGNING=on` | nothing is asked, shown or refused |
| Own web address | `NEXT_PUBLIC_INAYA_CODE_HOST=code.inayanetwork.com` (new build), the DNS record, then "Set up and test" once in Admin > Billing so the storage accepts the new address | everything stays at the main address |
| Apps look for updates | a public key in `UPDATE_KEYS` (`inaya-code-app/src/updates.js`) and its private half as the secret `INAYA_CODE_UPDATE_KEY` in the GitHub environment `inaya-code-release` | the app never asks |

## Who saved this? (signing)
Each person has an ECDSA P-256 signing key, made on their own device and sealed to them. Managers keep a signed list of whose
key is whose; every change to it is signed by a manager already on it, and each device remembers the list it saw last. A save
names its key and carries a signature over the project, its place in the history and its fingerprint.

- **Checked:** the key belongs to that person. **Not signed:** an older app. **Unknown key:** a manager hasn't confirmed the key yet. A wrong signature, or another person's key under a name, is an error and nothing is opened.
- People who set up a new device get a new key. A manager sees "Please check" and confirms it with that person by phone or in person. We can't do it for them.
- The 16-character **check code** (`inaya-code check <project>`, and under "Saved by" on the page) is the same for everybody who looks at the same version. Two people who compare it know that we showed them the same thing.
- After recovery with the company file the manager starts a new list; devices accept it only when it is signed with the recovery key they already know.

## Uploads that continue
A push that breaks off leaves its encrypted file in `.git/inaya`. The next push asks which parts arrived and sends the rest. Big
files (Git LFS) do the same. The parts are checked against the same key and numbering, so a half-sent file can't be mixed with another.

## Big files nobody uses
In a project, a manager presses **Look for unused big files**. The browser opens every kept version and lists files that none
of them needs. They are marked, stay 30 days, and can be removed only after that. A file that is used again meanwhile is
taken off the list. If anything changed since the look, the removal is refused.

## Testing a backup file
Under **Your key**, **Test a backup file** opens a backup or the company recovery file and with it the newest version of every
project. It changes nothing. The page shows when each was tested last and reminds after six months.

## Keys on a computer
The app locks its secrets with a key from the system: Keychain on a Mac, DPAPI on Windows, the secret service on Linux. Where there is
none (many servers) set `INAYA_CODE_KEY_PASSPHRASE`, or it falls back to a file only that user can read, and says so.

## Own web address
Browsers keep keys per address. At `code.inayanetwork.com` only the Inaya Code page and its requests exist. Its policy starts from
"nothing", allows our own scripts marked for that one view, and connections to us and the file storage. No visitor statistics.
People come from the main site with a ticket that works once, for a minute. The session there opens only Inaya Code, lasts 12
hours and ends when the main one ends. The page asks "Is this you?" the first time. Keys saved at the old address are taken along with a backup file.

## Releases
Build steps are pinned by exact commit. Building can only read the repository. Only the release job can write. It publishes
`SHA256SUMS.txt`, a parts list (`inaya-code-parts.cdx.json`), a proof of where the files were built (`gh attestation verify <file> --repo
Talhawaqas/codespaces-blank`), and with the key also `updates.json`. The app checks that list's signature, refuses an older list than it has seen, and
deletes a download that doesn't match. It never installs by itself.
Not done: Windows and Apple signing (they need a registered company or a yearly fee), so both systems still warn on first start.

## Health counts
`codeHealth:<day>` in `_meta`: per action how many worked, were refused (with our own code), failed, and rough times. No company,
person, project, size or address. Kept 60 days. Shown in Admin > Billing.

## Recovery by several people (design, not built)
Today one recovery file and its password open everything. Better for larger companies: split the file's key into 3 parts of which any 2
are needed (Shamir over GF(256), done in the browser, each part sealed to a manager's identity). A recovery then needs two managers to
press **Approve** on their own devices; each sends their part sealed to the person recovering, bound to the recovery's id and 24 hours. We would see that a
recovery was asked and approved, never a part. The single file stays available as a paper copy in a safe. To build after an outside
reviewer has read this paragraph, because a mistake here locks people out or lets one person in.

## Tests
`inaya-code-app/test`: `trust` 14, `resume` 5, `bigfiles` 6, `keystore` 5, `updates` 4, `upgrade` 1 (an app from 0.1.0 and the new one on one
project), and the earlier `e2e` 17, `versions` 8, `ops` 4. Website: `inaya-code-address` 3 and the four `inaya-code*` files. In a browser: both full
journeys, on a phone too, with the checks "nothing readable left the browser" and "added scripts and other sites are refused".
