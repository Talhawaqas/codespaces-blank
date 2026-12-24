#!/usr/bin/env node
// inaya-code -- the command line for Inaya Code. The desktop app does the same with buttons.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import readline from "node:readline";
import { createProject, readHead } from "../src/client.js";
import { checkCode } from "../src/trust.js";
import { companies, connect, disconnect, findProject, remember, seen, session, SERVER } from "../src/store.js";

const [cmd, ...rest] = process.argv.slice(2); const flag = (n) => { const i = rest.indexOf(`--${n}`); return i < 0 ? undefined : rest.splice(i, 2)[1]; };
const keptText = (k) => ({ system: "Your keys are locked with this computer's key store.", passphrase: "Your keys are locked with INAYA_CODE_KEY_PASSPHRASE.", file: "Your keys are in a file that only your user on this computer can read." })[k];
const HELP = `Inaya Code: your code is encrypted on this computer before it is sent.

  inaya-code connect --backup my-key.inayakey     connect this computer (asks for your access code and backup password)
  inaya-code projects                             list your projects
  inaya-code create <name>                        create a project (owner or admin)
  inaya-code clone <project> [folder]             get a project
  inaya-code check <project>                      show who saved the newest version, and its check code
  inaya-code disconnect <company>                 forget the keys on this computer

After that use git as usual: git pull, git commit, git push.
Add --company <name> if this computer is connected to more than one company.
`;
function ask(q, hide) {
  if (!process.stdin.isTTY) { ask.lines ||= readFileSync(0, "utf8").split("\n"); return Promise.resolve((ask.lines.shift() || "").trim()); }
  return new Promise((res) => { const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true }); process.stderr.write(q); if (hide) rl._writeToOutput = () => {}; rl.question("", (a) => { rl.close(); process.stderr.write("\n"); res(a.trim()); }); });
}
function which() { const name = flag("company"); const all = companies(); if (name) return name; if (!all.length) throw new Error("Connect this computer first: inaya-code connect --backup <file>"); if (all.length > 1) throw new Error(`Add --company with one of: ${all.map((c) => c.slug).join(", ")}`); return all[0].slug; }
try {
  if (cmd === "connect") {
    const file = flag("backup"); if (!file) throw new Error("Add --backup and your backup file, for example: inaya-code connect --backup my-key.inayakey"); const server = flag("server") || SERVER; const backupText = readFileSync(file, "utf8");
    const c = await connect({ server, backupText, token: await ask("Access code (from Inaya Code on the website): ", true), password: await ask("Backup password: ", true) }); console.log(`Connected to ${c.name}. ${keptText(companies().find((x) => x.slug === c.slug).kept)} Your projects: inaya-code projects`);
  } else if (cmd === "projects") { const s = await session(which()); if (!s.projects.length) console.log("No projects yet."); for (const p of s.projects) console.log(`${p.name}${p.archived ? " (archived)" : ""}\tinaya://${s.slug}/${encodeURIComponent(p.name)}`); }
  else if (cmd === "create") { const s = await session(which()); if (!rest[0]) throw new Error("Give the project a name."); await createProject(s.call, s.ring, s.projects, { name: rest[0], description: rest[1] || "" }); console.log(`Created. Get it with: inaya-code clone ${rest[0]}`); }
  else if (cmd === "clone") { const slug = which(); if (!rest[0]) throw new Error("Which project?"); process.exitCode = spawnSync("git", ["clone", `inaya://${slug}/${encodeURIComponent(rest[0])}`, ...(rest[1] ? [rest[1]] : [rest[0]])], { stdio: "inherit" }).status ?? 1; }
  else if (cmd === "check") {
    const s = await session(which()); if (!rest[0]) throw new Error("Which project?"); const p = findProject(s, rest[0]); const h = await readHead(s.call, p.ring, p.id, seen(s.status.vaultId, p.id), s.trust); if (!h.gen) { console.log("Nothing saved yet."); } else {
      remember(s.status.vaultId, p.id, h); const who = s.trust && h.saved.by ? (await s.call("trust.get")).signers.find((x) => x.memberId === h.saved.by)?.name || "someone who left" : "";
      console.log({ signed: `Saved by ${who}, signature checked, ${new Date(h.saved.at).toLocaleString()}`, unknown: "Saved with a signing key that your admin hasn't confirmed", unsigned: "The newest version is not signed (saved with an older app)" }[h.saved.state]);
      console.log(`Check code: ${await checkCode(p.id, h.gen, h.hash)}\nIf a colleague sees the same code, you both have the same version.`);
    }
  }
  else if (cmd === "disconnect") { disconnect(rest[0] || which()); console.log("The keys on this computer were removed. Your backup file still works."); }
  else console.log(HELP);
} catch (e) { console.error(e.message); process.exitCode = 1; }
