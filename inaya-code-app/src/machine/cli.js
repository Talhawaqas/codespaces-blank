// src/machine/cli.js -- "inaya-code machine ...": the commands for a build machine.
import { readFileSync } from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { setup, workOnce } from "./github.js";
import { join, leave, load, machine, machines, settings, UNIT } from "./machine.js";
const HELP = `A build machine is a Linux computer of yours that builds, tests and deploys your projects. It needs Docker 27 or newer.
Nothing has to be opened in your firewall. Get the join code on the website: your project, Builds, Machines, Add a machine.

  inaya-code machine join                    asks for the join code
  inaya-code machine start                   waits for work until you stop it
  inaya-code machine status                  shows whether everything is in order
  inaya-code machine service                 prints a service file, so it starts with the computer
  inaya-code machine allow <name> <script>   lets deployments start a script of yours on this computer
  inaya-code machine lan on|off              lets approved builds reach addresses in your own network
  inaya-code machine github [--repo owner/name]
                                             builds on your own GitHub account instead of a computer of yours
  inaya-code machine leave                   forgets the keys here (also remove the machine on the website)

Add --machine <first characters> if this computer is more than one machine.`;
export async function machineCli([what, ...rest], { flag, ask }) {
  const app = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version; const at = rest.indexOf("--machine"); const want = at >= 0 ? rest.splice(at, 2)[1] : flag("machine"); const one = () => { const l = machines().filter((m) => !want || m.startsWith(want)); if (!l.length) throw new Error("This computer isn't a build machine yet. Run: inaya-code machine join"); if (l.length > 1) throw new Error(`Add --machine with one of: ${l.map((x) => x.slice(0, 8)).join(", ")}`); return l[0]; };
  if (what === "join") { if (process.platform !== "linux") throw new Error("For now a build machine has to run Linux."); const server = flag("server"); const r = await join({ code: await ask("Join code (from Builds on the website): ", true), ...(server ? { server } : {}) }); console.log(`This computer is now a ${r.kind === "deploy" ? "deployment" : "build"} machine. ${r.kept === "file" ? "Its keys are in a file that only this user can read. To lock them, set INAYA_CODE_KEY_PASSPHRASE and join again." : "Its keys are locked."}\nStart it with: inaya-code machine start`); }
  else if (what === "github") await setup({ ask, repo: flag("repo"), ...(flag("server") ? { server: flag("server") } : {}), ...(flag("commit") ? { commit: flag("commit") } : {}) });
  else if (what === "work") await workOnce({ app, say: (t) => console.log(`${new Date().toISOString().slice(0, 19).replace("T", " ")}  ${t}`) });
  else if (what === "start") { const m = machine(one(), { app, say: (t) => console.log(`${new Date().toISOString().slice(0, 19).replace("T", " ")}  ${t}`) }); for (const s of ["SIGINT", "SIGTERM"]) process.once(s, () => { console.log("stopping"); m.stop(); }); await m.start(); }
  else if (what === "status") { const id = one(); const m = load(id); const l = await machine(id).look(); console.log(l.wait || `In order. ${m.kind === "deploy" ? "Deployment" : "Build"} machine ${id.slice(0, 8)}, ${l.rules.defs.length} approved pipeline file${l.rules.defs.length === 1 ? "" : "s"}.`); for (const [n, p] of Object.entries(m.scripts)) console.log(`Script ${n}: ${p}`); if (m.lan) console.log("Approved builds can reach your own network."); }
  else if (what === "service") console.log(UNIT(`${process.execPath} ${fileURLToPath(new URL("../../bin/inaya-code.mjs", import.meta.url))}`, os.userInfo().username));
  else if (what === "allow") { const [n, p] = rest; if (!n || !p) throw new Error("Give a name and the full path of the script."); settings(one(), { script: n, path: p }); console.log(`Deployments may now start ${p} as "${n}". It runs as your user, outside any container.`); }
  else if (what === "lan") { if (!["on", "off"].includes(rest[0])) throw new Error("on or off?"); settings(one(), { lan: rest[0] === "on" }); console.log(rest[0] === "on" ? "Approved builds can now reach the hosts they list in your own network." : "Builds can't reach your own network."); }
  else if (what === "leave") { leave(one()); console.log("The keys on this computer were removed. Also remove the machine on the website."); }
  else console.log(HELP);
}
