#!/usr/bin/env node
// inaya-code -- the command line for Inaya Code. The desktop app does the same with buttons.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import readline from "node:readline";
import { createProject, readHead } from "../src/client.js";
import { listItems } from "../src/together.js";
import { checkCode } from "../src/trust.js";
import { doneText, importText, importer } from "../src/importer.js";
import { companies, connect, disconnect, findProject, remember, seen, session, SERVER } from "../src/store.js";

const [cmd, ...rest] = process.argv.slice(2); const flag = (n) => { const i = rest.indexOf(`--${n}`); return i < 0 ? undefined : rest.splice(i, 2)[1]; };
const keptText = (k) => ({ system: "Your keys are locked with this computer's key store.", passphrase: "Your keys are locked with INAYA_CODE_KEY_PASSPHRASE.", file: "Your keys are in a file that only your user on this computer can read." })[k];
const HELP = `Inaya Code: your code is encrypted on this computer before it is sent.

  inaya-code connect --backup my-key.inayakey     connect this computer (asks for your access code and backup password)
  inaya-code projects                             list your projects
  inaya-code create <name>                        create a project (owner or admin)
  inaya-code clone <project> [folder]             get a project
  inaya-code check <project>                      show who saved the newest version, and its check code
  inaya-code import <address or folder>           bring a project from GitHub, GitLab, Bitbucket or a folder
                                                  (private project: put an access key in INAYA_IMPORT_TOKEN,
                                                  or sign in when git asks; --name <new name>, --user <name>)
  inaya-code reviews <project>                    open reviews (or: inaya-code issues <project>)
  inaya-code builds <project>                     what was built and deployed (add a number to see its log)
  inaya-code build <project> [task] [--branch b]  start the tasks of a version now
  inaya-code cancel <project> <number>            stop one
  inaya-code machine join|start|status|...        make this computer a build machine (inaya-code machine help)
  inaya-code ai "question" --files a.js,b.js      ask an AI about files you pick (inaya-code ai for all of it)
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
  else if (cmd === "reviews" || cmd === "issues") {
    const json = rest.includes("--json"); const s = await session(which()); const p = findProject(s, rest.find((x) => !x.startsWith("--")) || ""); if (!s.status.reviews) throw new Error("Reviews and issues aren't switched on for your company yet."); const { items, more } = await listItems(s.call, p.ring, p.id, s.trust, { type: cmd === "reviews" ? "review" : "issue", open: true });
    const list = items.map((x) => ({ id: x.id, n: x.n, title: x.said.title || "(no title)", state: x.state, mine: x.assignees.includes(s.status.memberId), into: String(x.said.into || "").slice(11) })); if (json) console.log(JSON.stringify({ project: p.id, items: list, more })); else if (!list.length) console.log("Nothing open."); else for (const x of list) console.log(`#${x.n}  ${x.title}${x.state === "draft" ? " (draft)" : ""}${x.mine ? " (for you)" : ""}`);
  }
  else if (cmd === "import") {
    const slug = which(); const name = flag("name"); const user = flag("user"); const yes = rest.includes("--yes"); let was = ""; const i = importer({ slug, from: rest.find((x) => !x.startsWith("--")), user, token: process.env.INAYA_IMPORT_TOKEN, ask: true, tell: (t) => { if (t !== was) process.stderr.write(`${was = t}\n`); } }); process.on("SIGINT", () => { i.stop(); });
    const p = await i.check(); console.log(importText(p)); if (!p.started && !p.canCreate) throw new Error("Only the owner or an admin can create a project."); if (!p.fits) throw new Error("There isn't enough room. Get more storage on the website, then start the import again.");
    if (!yes && (await ask(`Bring it in as "${name || p.name}"? Type yes: `)).toLowerCase() !== "yes") console.log("Nothing was sent. Start it again whenever you like."); else { const r = await i.run({ name }); await i.clean(); console.log(`${doneText(r)}\nGet it with: inaya-code clone ${r.project}`); }
  }
  else if (["builds", "build", "cancel"].includes(cmd)) await (await import("../src/machine/builds.js")).builds(cmd, rest, { flag, which });
  else if (cmd === "machine") await (await import("../src/machine/cli.js")).machineCli(rest, { flag, ask });
  else if (cmd === "ai") await (await import("../src/aiCli.js")).aiCli(rest, { flag, ask });
  else if (cmd === "ai-tools") await (await import("../src/aiTools.js")).serveTools({ version: JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version || "" });
  else if (cmd === "disconnect") { disconnect(rest[0] || which()); console.log("The keys on this computer were removed. Your backup file still works."); }
  else console.log(HELP);
} catch (e) { console.error(e.message); process.exitCode = 1; }
