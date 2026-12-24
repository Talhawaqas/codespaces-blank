# Inaya Code Private mode: pack for an outside security reviewer

Prepared 24 Dec 2026. This is our own description and our own tests. It is **not** an independent review.

## The question for the reviewer
Can Inaya, or someone who controls Inaya's servers, database and storage, read a customer's code, file names, project
names, branches or commit messages, without the customer's device, backup file or invite code?

## Who we defend against
| Attacker | Expected result |
|---|---|
| Reads all of our database, storage and logs | Learns names of companies and users, sizes, times. No content |
| Runs a dishonest server that answers wrongly | Old versions, swapped, cut or changed data, and keys made by the server are noticed and refused |
| Steals an access code (`inc_...`) | Can fetch encrypted data and, with a write code, save a damaged version over the project. Can't open anything without the backup file. Earlier versions are kept for 30 days (at least 7) and can't be pushed out by saving often, so the owner or an admin can go back |
| Steals a backup file | Must guess the password (PBKDF2, 600,000 rounds, at least 10 characters) |
| Former member | No access to anything new after the company key is changed |
Not covered: a hacked customer device; a member who shares code on purpose; a website changed by us or by an attacker of our site (see the first limit in `private-mode.md`).

## Files to read, in this order
1. `src/lib/code/private/core.js`: all encryption
2. `src/lib/code/private/client.js`: what a device sends and what it accepts
3. `src/lib/code/private/server.js` and `store.js`: what the server stores and refuses
4. `src/lib/code/private/spaces.js`, `src/app/api/code/`: the dApp version (sign-in, spaces, the wall between it and Business OS)
5. `src/lib/code/private/device.js`: the key in the browser (IndexedDB, wrapped by a non-extractable key)
6. `inaya-code-app/src/store.js`, `src/git.js`, `desktop/main.mjs`, `preload.cjs`: the key on a computer (file mode 0600), git, and the window

## Questions we would like answered
- Are the sealed boxes (ephemeral P-256, HKDF, AES-GCM) and their labels sound? Can a box made for one purpose be used for another?
- Nonces: a random start per object plus a part number and a "last part" mark. Is that safe for the sizes allowed (5 GB per object)?
- Can the server add its own member key? (Members' public keys carry an HMAC with the company key.)
- A new member trusts the invite code. Is what the code protects enough against a dishonest server?
- Rollback: each device remembers the newest version it has seen. A brand new device can't know that it got an older one. Is telling customers this enough?
- Is keeping the key file readable only by the user (0600) enough on desktop, or should it use the system keychain?
- Project keys come from the company key plus a part our server keeps and destroys on deletion (`projectRing` in core.js). Does that give what we say about deleted projects, with files on IPFS?
- Could sizes and times reveal more than we say?

## Run our tests
```
cd inaya-code-app && npm ci && npm test
```
They use real git and Git LFS with three people on several computers. One test collects everything the server ever received
or stored and searches it for the code, names, messages, commit ids, keys, passwords and invite codes, as text, base64 and hex.
Another plays a dishonest server.
