# Inaya Code for your computer

A desktop app (Windows, macOS, Linux) and a command line for Inaya Code. Your code is encrypted on your computer before
it is sent. Inaya stores the encrypted parts and has no key to open them.

Companies: open Inaya Code in your Business workspace (Business and Enterprise packages). Everyone else: https://www.inayanetwork.com/code

- **App:** connect with an access code and your backup file, then use the buttons: Get on this computer, Get latest, Save and send.
- **Command line:** `inaya-code connect --backup my-key.inayakey`, `inaya-code clone <project>`, then git as usual (`git pull`, `git push`). Needs Node.js 20+ and git.
- **Big files:** Git LFS works with no extra set-up.

## For reviewers

`src/core.js` holds every cryptographic step and makes no network calls. It is the same file the website uses (a test
fails if they differ). `src/client.js` is what a device says to the server; `src/git.js` connects git; `src/store.js` is
what stays on this computer (`~/.inaya-code`, locked with a key from the system key store).

`npm test` runs real git and Git LFS against the real server code with several people and computers, checks that nothing
readable reaches the server, and has the server try to cheat. `npm run test:desktop` drives the window.
