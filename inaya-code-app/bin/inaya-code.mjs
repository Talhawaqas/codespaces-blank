#!/usr/bin/env node
// inaya-code -- the command line for Inaya Code. The desktop app does the same with buttons.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import readline from "node:readline";
import { createProject } from "../src/client.js";
import { companies, connect, disconnect, session, SERVER } from "../src/store.js";

const [cmd, ...rest] = process.argv.slice(2); const flag = (n) => { const i = rest.indexOf(`--${n}`); return i < 0 ? undefined : rest.splice(i, 2)[1]; };
const HELP = `Inaya Code: your code is encrypted on this computer before it is sent.

  inaya-code connect --backup my-key.inayakey     connect this computer (asks for your access code and backup password)
  inaya-code projects                             list your projects
  inaya-code create <name>                        create a project (owner or admin)
  inaya-code clone <project> [folder]             get a project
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
    const c = await connect({ server, backupText, token: await ask("Access code (from Inaya Code on the website): ", true), password: await ask("Backup password: ", true) }); console.log(`Connected to ${c.name}. Your projects: inaya-code projects`);
  } else if (cmd === "projects") { const s = await session(which()); if (!s.projects.length) console.log("No projects yet."); for (const p of s.projects) console.log(`${p.name}${p.archived ? " (archived)" : ""}\tinaya://${s.slug}/${encodeURIComponent(p.name)}`); }
  else if (cmd === "create") { const s = await session(which()); if (!rest[0]) throw new Error("Give the project a name."); await createProject(s.call, s.ring, s.projects, { name: rest[0], description: rest[1] || "" }); console.log(`Created. Get it with: inaya-code clone ${rest[0]}`); }
  else if (cmd === "clone") { const slug = which(); if (!rest[0]) throw new Error("Which project?"); process.exitCode = spawnSync("git", ["clone", `inaya://${slug}/${encodeURIComponent(rest[0])}`, ...(rest[1] ? [rest[1]] : [rest[0]])], { stdio: "inherit" }).status ?? 1; }
  else if (cmd === "disconnect") { disconnect(rest[0] || which()); console.log("The keys on this computer were removed. Your backup file still works."); }
  else console.log(HELP);
} catch (e) { console.error(e.message); process.exitCode = 1; }
