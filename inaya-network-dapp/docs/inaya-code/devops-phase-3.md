# Inaya Code DevOps, Phase 3: builds, tests, scans and deployments (25 Dec 2026)

Built and tested. Off until the founder says yes: `INAYA_CODE_RUNNERS=on` (needs `INAYA_CODE_REVIEWS=on` and `INAYA_CODE_SIGNING=on`).
Without it there is no Builds page, the commands say so, and a machine's access code is refused. No new collections (`_meta`).
Also for the dApp's Code spaces with the DevOps package (25 Dec 2026), see `private-mode.md`. ERX events stay in Business OS.

**Who does what.** The work runs on a Linux computer of the customer, with Docker. We run nothing, and we can't start anything: every job is
made and signed on a person's device. We keep encrypted jobs, logs and results, and hand them out.

## How a customer sets it up
1. Protect the main branch (Protected branches).
2. Put `inaya-pipeline.json` into the project and send it.
3. Builds: the owner or an admin reads the file and presses **Approve this file**. Every changed file has to be approved again.
4. Builds > Machines > **Add a machine**. On the computer: `inaya-code machine join`, paste the code, then `inaya-code machine start`
   (`inaya-code machine service` prints a service file, so it starts with the computer).
5. For deployments also: an environment, a second machine that **Deploys**, and the secrets it needs.

After that work starts by itself on a push from the command line or app, when a review is opened or updated, when it has enough approvals (only tasks
with `"approved"`), and after a merge. By hand: **Start** on the page or `inaya-code build <project> [task]`.

## The pipeline file
```json
{ "version": 1,
  "tasks": {
    "test":  { "image": "node:22-alpine", "steps": ["npm ci", "npm test"], "hosts": ["registry.npmjs.org"] },
    "build": { "needs": ["test"], "branches": ["main"], "image": "node:22-alpine", "steps": ["npm ci", "npm run build"],
               "hosts": ["registry.npmjs.org"], "artifacts": ["dist"], "minutes": 20 },
    "scan":  { "on": ["review", "manual"], "scan": { "secrets": true, "dependencies": { "fail": "high" }, "sbom": true,
               "ignore": [{ "id": "GHSA-xxxx-xxxx-xxxx", "reason": "not used here", "until": "2027-03-01" }] } } },
  "deploy": { "production": { "from": "build", "image": "alpine:3", "steps": ["./dist/release.sh"], "secrets": ["DEPLOY_KEY"], "hosts": ["shop.example.com"] } } }
```
| Word | Meaning |
|---|---|
| `on` | `push`, `review`, `approved`, `manual`. Left out: push, review and manual. An empty list: only when someone names the task |
| `branches` | only for these branches; `release-*` works |
| `needs` | these tasks must pass first |
| `hosts` | the only internet addresses it may reach (secure connections). Left out: no internet at all |
| `artifacts` | files to keep. A deployment gets **only these files**, never the rest of the project |
| `minutes`, `memory`, `cpus`, `retry` | limits. 15 minutes, 2 GB, 2 processors, 1 more try if the machine disappears |
| `script` (deployments) | instead of `image` and `steps`: a script of yours on that machine. Someone there has to allow it once: `inaya-code machine allow <name> <path>` |

Words we don't know, a wrong type or a dangerous value stop the whole file with a plain reason.

## What protects the customer
- **A machine believes signatures, not us.** Before anything runs it checks: who asked and whether their key is confirmed; that the file in that exact version is
  the approved one; the age (24 h, deployments 72 h); that it never ran this job before; that rules and branches aren't older than it has seen.
- **One project per machine.** It holds the key of one project, not the company key, and can only fetch that project, take work, and report.
  Removing it works at once. After a change of the company key, machines get their project's new key from a manager's device.
- **Builds are treated as hostile.** Throwaway container: not root, no extra rights, no Docker inside, read-only system, own folder only, limits on time, memory,
  processes and disk (10 GB), no network. With `hosts` it can only talk to a small door next to it that knows the list. The door refuses
  addresses in the customer's own network (`inaya-code machine lan on` allows them) and cloud metadata addresses. Files a build keeps are collected inside a container, so a link can't point at the computer's own files.
- **Builds never get secrets.** They go only to machines that deploy, only for their environment, only while deploying. They are locked in
  the browser for exactly those machines. Nobody can read them back, not even who typed them. In logs they are replaced, also in the usual encoded forms.
- **A deployment is one exact thing**: these files (fingerprint), this version, this environment, this machine, once. The version must be in the environment's protected
  branch. Approvals are signed for exactly that. Changed rules make open questions void. It is never tried twice.
- **Results are proven.** A required check only counts if a machine that a manager admitted signed it for exactly this version. Every browser and app checks that again.

## Scans
Gitleaks 8.30.1 (MIT) for forgotten passwords, OSV-Scanner 2.8.1 (Apache 2.0) for packages with known weaknesses and for the list of packages (SPDX 2.3). Both are pinned
to their exact content and run without network. The public lists are downloaded whole, checked, renewed daily, and not used when older than a week, so nobody
learns which packages a customer has. `"lookup": "online"` asks api.osv.dev instead and says so in the log and on the page. Settings files inside the project can't switch the checks off. Exceptions need a
reason and an end date and are part of the approved file. A list of packages that can't be read stops the scan; it never counts as "nothing found". A scan finds many known problems, not every problem.

## When something goes wrong
| What | What happens |
|---|---|
| Machine crashes or loses its connection during a build | after 90 s another machine takes it (once more by default) |
| ... during a deployment | marked as failed, **not repeated**. If the machine comes back and had finished, its real result is accepted |
| Someone presses Stop | the container ends within about 30 seconds |
| A deployment was a mistake | Deployments: choose an earlier build and deploy it again. Files are kept for 30 days |
| A machine was stolen | Remove it, change the company key, and change the secrets at the places they open |
| Machine says "An admin has to open Builds" | the company key was changed: an admin opens Builds once |

## What we can see
That a job exists, its kind and state, times, sizes, which member asked, which machine did it, and scrambled names. Not: code, names of projects, branches, tasks, machines, environments or secrets, commands, logs, findings, commit messages.
While waiting a machine asks for work every 20 seconds (5 when something is expected): about 130,000 small requests a month, about $0.11 per machine. Logs and files count as the customer's storage; removed after 30 days, the list after 90 days.

## Limits, on purpose
- Linux only for now. `hosts` needs Docker 27 or newer. Containers share the computer's core system: use separate computers for building and deploying, and none that holds other valuable things.
- The person who may approve pipeline files decides what runs on the machines. Read the file first.
- A build can write its own source code into its log or files; those are encrypted like the code.
- Only connections to `hosts` are controlled, not what is sent there. A deployment with `"network": "open"` may reach everything.
- The customer's own `script` runs outside a container, as the machine's user.
- A project's text for a deployment comes from the approved files only; a customer's server is never contacted by us.

## Proof
| Test (SOW) | Where |
|---|---|
| T13 encrypted project built and tested, nothing readable at our side | `inaya-code-app/test/pipeline.test.mjs`, `machine.test.mjs`, browser journey |
| T14 changed, copied, old or foreign jobs refused by the machine and by the server | `pipeline.test.mjs` |
| T15 removed machine gets nothing and stops | `pipeline.test.mjs`, `machine.test.mjs` |
| T16 no secrets for reviews and builds; production needs approval; files, version, environment, machine bound | same |
| T17 stop, crash, late answer | same |
| Escape attempts (12 kinds), listed hosts only, limits | `machine.test.mjs` with real containers |
| A push starts work, commands | `builds-cli.test.mjs` |

Run: `node --test test/pipeline.test.mjs` (add `TEST_MONGODB_URI` for a real database), `NEED_DOCKER=1 node --test test/machine.test.mjs` (Docker, about a minute).
