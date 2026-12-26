# Inaya Code for your computer

A desktop app (Windows, macOS, Linux) and a command line for Inaya Code. Your code is encrypted on your computer before
it is sent. Inaya stores the encrypted parts and has no key to open them.

Companies: open Inaya Code in your Business workspace (Business and Enterprise packages). Everyone else: https://www.inayanetwork.com/code

- **App:** connect with an access code and your backup file, then use the buttons: Get on this computer, Get latest, Save and send.
- **Command line:** `inaya-code connect --backup my-key.inayakey`, `inaya-code clone <project>`, then git as usual (`git pull`, `git push`). Needs Node.js 20+ and git.
- **Big files:** Git LFS works with no extra set-up.

## New in 0.3.0

- Inaya Code AI: ask about the files you pick, look at the suggested changes and apply the ones you want. Off until the owner turns it on.
- Use your own AI account, or let AI tools on your computer read the files you pick (`inaya-code ai`).
- Builds and tests on your own GitHub account, for projects where you choose that (`inaya-code machine github`).
- Hybrid post-quantum keys (P-256 together with ML-KEM-768). Projects saved before still open. Older apps can't open keys made from now on, so please update.

## New in 0.2.0

- Every save is signed on your device, and other devices check the signature.
- Protected branches: Save and send puts your work on a branch of its own when the main branch needs a review.
- Bring a project from GitHub, GitLab or Bitbucket.
- Your own Linux computer can test, build and deploy (`inaya-code machine join`, `inaya-code machine start`).
- Big uploads that break off continue where they stopped.

## For reviewers

`src/core.js` holds every cryptographic step and makes no network calls. It is the same file the website uses (a test
fails if they differ). `src/client.js` is what a device says to the server; `src/git.js` connects git; `src/store.js` is
what stays on this computer (`~/.inaya-code`, locked with a key from the system key store).

`npm test` runs real git and Git LFS against the real server code with several people and computers, checks that nothing
readable reaches the server, and has the server try to cheat. `npm run test:desktop` drives the window.
