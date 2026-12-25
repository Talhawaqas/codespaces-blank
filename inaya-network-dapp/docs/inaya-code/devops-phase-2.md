# Inaya Code DevOps, Phase 2: working together (25 Dec 2026)

Built and tested. Off until the founder says yes.

| Part | Switch | State without it |
|---|---|---|
| Project access, protected branches, reviews, issues | `INAYA_CODE_REVIEWS=on` (needs `INAYA_CODE_SIGNING=on`) | no screens; a branch that was protected stays protected |
| Import from other Git services | comes with the next app version | the published app doesn't have it |
| VS Code extension (`inaya-code-vscode/`) | not published | only in this repository |

No new collections: everything is in `_meta`. No new running costs.

## Protected branches
A protected branch is a record of its own, not part of the normal save. Its rules, every approval and every move are signed on the
person's device and tied to the company, the project, the branch, the review and the exact versions before and after. Merging
moves the branch to exactly the version that was approved. If someone changes the work, or the branch moves on, older approvals stop counting. They also end after 14 days.

Our server checks this, and so does **every device by itself**: the browser, the app and the command line refuse a branch whose
rules aren't signed by a manager, whose approvals are missing, or that went back to something older than the device has seen.

- A merge must contain the newest version of the protected branch. Conflicts are solved on a computer with git, never on our side: we can't read the code.
- The owner can merge without approval if the rules allow it. It needs a reason, every manager is told, and the branch says so.
- A direct push gets: "this branch is protected. Push to another branch and open a review on the website". In the app, **Save and send** puts the work on a branch of its own, and **Get latest** goes back to the main branch after the merge.

## Reviews and issues
Titles, texts, comments, file names and labels are encrypted with the project's key. We see: that a review or issue exists, its number,
who opened it, who it is for, open or closed, times, sizes, and scrambled names of versions. Notices say only "there is news in Inaya Code". Searching happens on the device. 50 MB of text per company.

## Import
`inaya-code import <address or folder>`, or "Bring a project from GitHub, GitLab or Bitbucket" in the app. It looks first and says what would
come along and whether there is room. After a yes it encrypts and sends, then **gets everything back and compares** it with the
original (big files too, up to 2 GB in all; above that it says so). Broken off? The same command continues.
The source is only read. An access key is used in memory: not in a file, not in the list of running programs, not sent to us.
Issues, pull requests, wikis and automatic jobs don't come along.

## VS Code
Shows what is waiting, gets, sends, and lists open reviews and issues; a click opens them on the website. No encryption of its own,
no statistics, and it doesn't run in folders the person hasn't trusted. Test in the real program: `VSCODE_BIN=<code> xvfb-run -a node test/run.mjs`.

## What to know
- "Nobody approves their own change" and "who may open this project" are kept by our server. Devices check the number of approvals, that they come from different people, and their role. A dishonest server working with an approver could hide who wrote a change.
- Everyone in the company holds the company key. Project access stops our server from handing out a project; it isn't a separate key per project. Someone who loses access keeps what is already on their computer.
- Reviews, issues and merges are written on the website. An access code can read them, not write them.
- Dapp Code spaces: Team and DevOps are sold there since 25 Dec 2026, see `private-mode.md`.

## Tests
| SOW acceptance | Test |
|---|---|
| Two people finish an encrypted review and merge | `together.test.mjs`, and a two-person browser run on computer and phone size |
| A push to a protected branch without the right fails | `protected-git.test.mjs` with real git: normal, forced and delete |
| A changed version ends the approval | `together.test.mjs` |
| Another company gets nothing | `together.test.mjs` |
| Import keeps history, authors, tags and big files | `importer.test.mjs` |
| Nothing readable reaches the server | checked in all of them, and on everything the browsers sent |
