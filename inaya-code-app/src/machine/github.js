// src/machine/github.js -- a build machine without a computer of your own: the customer's own GitHub account.
//
// GitHub starts the workflow, this program asks our server for work like any other build machine, builds in the same locked-down
// container, sends back the encrypted log and the signed result, and stops. The project itself never becomes a GitHub repository.
// The honest limit: while a build runs, the code of this one project is readable on GitHub's machine. So a project uses this only
// if an admin added it as a machine, the key opens only that project, and it can never deploy: deployment secrets stay on
// the customer's own machine.
import { execFile, spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PrivateError } from "../core.js";
import { SERVER } from "../store.js";
import { join, leave, load, machine, take } from "./machine.js";

const SOURCE = "https://github.com/talhawaqas/codespaces-blank"; const SECRET = "INAYA_BUILD_KEY"; const FILE = "inaya-builds.yml";
export const pack = (m) => { const { id, kind, repoId, vaultId, server, token, identity, signer, ring, root } = m; return Buffer.from(JSON.stringify({ v: 1, id, kind, repoId, vaultId, server, token, identity, signer, ring, root })).toString("base64"); };
export function unpackKey(text) { let m; try { m = JSON.parse(Buffer.from(String(text || "").trim(), "base64").toString("utf8")); } catch { m = null; } if (m?.v !== 1 || !/^[0-9a-f]{32}$/.test(m.id || "") || !m.token || !m.ring) throw new PrivateError(`The secret ${SECRET} is missing or incomplete. Make a new one with: inaya-code machine github`); if (m.kind !== "build") throw new PrivateError("GitHub can only build and test. Deployments need a machine of your own."); const { v, ...rest } = m; return rest; }
export const workflow = (commit) => `# Inaya Code builds on your own GitHub account. Made by: inaya-code machine github
# Keep this repository private. It holds only this file: your project stays encrypted in Inaya Code.
# While a build runs, the code of this one project is readable on GitHub's machine.
name: Inaya builds
on:
  workflow_dispatch:
  schedule:
    - cron: "17 * * * *" # once an hour. Each look costs about one minute of your GitHub plan. Remove these lines to start builds only by hand.
permissions: {}
concurrency:
  group: inaya-builds
  cancel-in-progress: false
jobs:
  work:
    runs-on: ubuntu-latest
    timeout-minutes: 330
    steps:
      - uses: actions/cache@v4 # only fingerprints of what this machine saw last, so nobody can show it something older. No code, no keys.
        with:
          path: |
            ~/inaya/machines/*/seen.json
            ~/inaya/machines/*/done.json
          key: inaya-seen-\${{ github.run_id }}-\${{ github.run_attempt }}
          restore-keys: inaya-seen-
      - name: Get the Inaya Code program (a fixed version)
        run: |
          git init -q app && cd app && git sparse-checkout set inaya-code-app
          git fetch -q --depth 1 --filter=blob:none ${SOURCE} ${commit} && git checkout -q FETCH_HEAD
      - name: Do the waiting builds
        env:
          ${SECRET}: \${{ secrets.${SECRET} }}
        run: INAYA_CODE_HOME="$HOME/inaya" node app/inaya-code-app/bin/inaya-code.mjs machine work
`;
const sh = (cmd, args, input) => new Promise((res) => { const p = (input === undefined ? execFile : spawn)(cmd, args, { windowsHide: true }); let out = ""; p.stdout.on("data", (b) => { out += b; }); p.stderr.on("data", (b) => { out += b; }); p.on("error", () => res({ code: 127, out })); p.on("close", (code) => res({ code, out })); if (input !== undefined) { p.stdin.on("error", () => {}); p.stdin.end(input); } });
/** The newest released version of this program, as an exact commit: a later change there can't reach the customer's key. */
export async function release() { const r = await sh("git", ["ls-remote", SOURCE, "refs/heads/main"]); const c = /^[0-9a-f]{40}/.exec(r.out)?.[0]; if (!c) throw new PrivateError("GitHub can't be reached right now. Try again."); return c; }

/** Uses up a join code here and hands its key to GitHub. Nothing of it stays on this computer, except the key file if there is no gh. */
export async function setup({ ask, server = SERVER, repo, dir = process.cwd(), say = console.log, commit }) {
  if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new PrivateError("Write the repository as owner/name."); const file = path.join(dir, FILE), keyFile = path.join(dir, "inaya-build-key.txt"); for (const f of [file, keyFile]) if (existsSync(f)) throw new PrivateError(`${path.basename(f)} is already in this folder. Move it away first.`);
  say("While a build runs, the code of this project is readable on GitHub's machine. Everywhere else it stays encrypted.\nUse this only if that is fine for this project. GitHub counts the minutes on your GitHub plan."); if ((await ask("Type yes to go on: ")).trim().toLowerCase() !== "yes") return say("Nothing was changed.");
  if (repo) { const v = await sh("gh", ["api", `repos/${repo}`, "--jq", ".private"]); if (v.code) throw new PrivateError(v.code === 127 ? "The GitHub command line (gh) isn't installed here. Leave out --repo, then you paste the key yourself." : "GitHub doesn't show you this repository. Create it first, as a private one, and sign in with: gh auth login"); if (v.out.trim() !== "true") throw new PrivateError("This repository is public. Use a private one."); }
  const at = commit || (await release()); const r = await join({ code: await ask("Join code (from Builds on the website, for a machine that builds and tests): ", true), server }); let key; try { if (r.kind !== "build") throw new PrivateError("This code is for a deployment machine. GitHub can only build and test: remove it on the website and add a machine that builds and tests."); key = pack(load(r.id)); } finally { leave(r.id); }
  writeFileSync(file, workflow(at)); let sent = false; if (repo) sent = !(await sh("gh", ["secret", "set", SECRET, "--repo", repo], key)).code; if (!sent) writeFileSync(keyFile, `${key}\n`, { mode: 0o600 });
  say(`\nDone. Now on GitHub, in a private repository that you use only for this:\n${sent ? `  1. The key is stored there as the secret ${SECRET}.` : `  1. Settings, Secrets and variables, Actions, New repository secret. Name: ${SECRET}\n     Paste the content of ${keyFile} and then delete that file.`}\n  2. Add the file ${file}\n     to the repository as .github/workflows/${FILE}\n  3. Actions, Inaya builds, Run workflow. After that it looks for work once an hour, and you can press Run workflow any time.\nTo stop it, remove the machine on the website.`);
}

/** What GitHub runs: does everything that waits and stops. */
export async function workOnce({ app, say, env = process.env, wait = 5000, calm = Number(process.env.INAYA_CODE_CALM_MS) || 60_000, limit = 5 * 3600_000 }) {
  const m = unpackKey(env[SECRET]); delete env[SECRET]; // so nothing started from here can inherit it
  if (env.GITHUB_ACTIONS && env.GITHUB_REPOSITORY) { const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}`, { signal: AbortSignal.timeout(15_000) }).catch(() => null); if (r?.ok) throw new PrivateError("This GitHub repository is public, so anyone could read when and what you build. Make it private, then run it again."); }
  take(m); const x = machine(m.id, { app, say }); for (const s of ["SIGINT", "SIGTERM"]) process.once(s, () => { x.stop(); }); try { return await x.drain({ wait, calm, limit }); } finally { leave(m.id, { keep: true }); }
}
