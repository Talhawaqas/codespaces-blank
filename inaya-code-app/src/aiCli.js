// src/aiCli.js -- "inaya-code ai ..." in a terminal. The window does the same with buttons.
import { AiError } from "./ai.js";
import * as D from "./aiDesk.js";
const HELP = `Inaya Code AI. It sees only what you pick, and you see the exact text before it goes. Run it inside a project folder.

  inaya-code ai "your question" --files src/a.js,src/b.js    ask about these files
  inaya-code ai "check my work" --changes                    ask about your unsaved changes
       --with own        use your own AI account instead of Inaya's AI
       --yes             send without asking again (only after you know what goes)
  inaya-code ai key google|anthropic|openai|other            connect your own AI account (asks for the key)
  inaya-code ai key off                                      forget it
  inaya-code ai share --files src/a.js,src/b.js --hours 8    let your own AI tools read these files
  inaya-code ai unshare                                      stop that
  inaya-code ai setup                                        what to paste into Claude Desktop, Claude Code, Cursor and others
  inaya-code ai review                                       look at what your AI tools suggested
  inaya-code ai log                                          what was sent from this computer, and to whom
`;
const print = (s) => process.stdout.write(`${s}\n`); const list = (v) => String(v || "").split(",").map((x) => x.trim().replaceAll("\\", "/")).filter(Boolean);
function show(changes) { for (const c of changes) { if (!c.ok) { print(`\n${c.path}: not possible. ${c.why}`); continue; } print(`\n[${c.n + 1}] ${c.path}${c.isNew ? " (new file)" : ""}`); for (const p of c.parts) { print(`  line ${p.line}`); for (const l of p.minus) print(`  - ${l}`); for (const l of p.plus) print(`  + ${l}`); } } }
async function decide(r, ask, yes) {
  const good = r.changes.filter((c) => c.ok); if (!good.length) return; show(r.changes); if (yes) return print("\nNothing was changed. Run it without --yes to apply suggestions."); // applying is always a person's own decision
  const a = (await ask("\nApply which ones? Type the numbers (1,2), all, or press Enter for none: ")).toLowerCase(); const pick = a === "all" ? good.map((c) => c.n) : list(a).map((n) => Number(n) - 1).filter((n) => good.some((c) => c.n === n)); if (!pick.length) return print("Nothing was changed.");
  const d = D.applyChanges({ id: r.id, pick }); for (const f of d.failed) print(f); if (d.applied.length) print(`Changed: ${d.applied.join(", ")}\nCheck and test it, then save it under your own name:\n  git add -A && git commit -m "${d.message.replace(/["\\$`]/g, "'")}" && git push`);
}
export async function aiCli(rest, { flag, ask }) {
  const files = list(flag("files")), way = flag("with"), hours = flag("hours"), url = flag("url"), folder = flag("folder") || process.cwd(); const changes = rest.includes("--changes"), yes = rest.includes("--yes"); const [what, ...more] = rest.filter((x) => !x.startsWith("--"));
  if (!what) return print(HELP);
  if (what === "log") { const l = D.aiLog(); if (!l.length) print("Nothing was sent from this computer yet."); for (const x of l.slice(-50)) print(`${x.at.slice(0, 16).replace("T", " ")}  ${x.project}  to ${x.to}  ${x.files.join(", ") || "changes only"}${x.hidden ? `  (${x.hidden} hidden)` : ""}`); return; }
  if (what === "setup") { print("Add this to your AI tool's list of MCP servers:\n"); return print(JSON.stringify(D.gatewayConfig(), null, 2)); }
  if (what === "key") {
    const kind = more[0]; if (kind === "off") { D.forgetOwnAi(); return print("Your AI key was removed from this computer."); } if (!D.services().some((s) => s.id === kind)) throw new AiError("Say which one: google, anthropic, openai or other (with --url)."); const key = await ask("Your key (it stays on this computer): ", true); const models = await D.modelsOf({ kind, key, url }); models.forEach((m, i) => print(`${i + 1}. ${m}`));
    const model = models[Number(await ask("Which model? Type its number: ")) - 1]; if (!model) throw new AiError("Nothing was saved."); const o = await D.saveOwnAi({ kind, key, url, model }); return print(`Connected: ${o.name}, ${o.model}`);
  }
  if (what === "share") { const s = await D.share({ folder, files, hours }); return print(`Your AI tools may read ${s.files.length} file${s.files.length === 1 ? "" : "s"} of ${s.name} until ${new Date(s.until).toLocaleString()}. Stop sooner with: inaya-code ai unshare`); }
  if (what === "unshare") { return print(D.stopSharing({ folder }) ? "Your AI tools can't read this project any more." : "Nothing from this project was shared."); }
  if (what === "review") { const p = await D.whichProject(folder); const l = D.suggestions(p.folder); if (!l.length) return print("No suggestions are waiting."); for (const s of l) { print(`\n${s.title}\nfrom ${s.tool}, ${new Date(s.at).toLocaleString()}`); await decide(await D.openSuggestion({ folder: p.folder, id: s.id }), ask); if ((await D.suggestions(p.folder)).some((x) => x.id === s.id) && (await ask("Throw this suggestion away? Type yes: ")).toLowerCase() === "yes") await D.dropSuggestion({ folder: p.folder, id: s.id }); } return; }
  const q = await D.prepare({ folder, question: [what, ...more].join(" "), files, changes }); const own = way === "own"; const to = own ? D.ownAiInfo() : null; if (own && !to) throw new AiError("Connect your own AI first: inaya-code ai key google"); process.stderr.write(`----- this will be sent -----\n${q.text}\n----- end -----\n`);
  print(`${q.files.length} file${q.files.length === 1 ? "" : "s"}, ${Math.ceil(q.size / 1000)} KB${q.hidden ? `, ${q.hidden} password${q.hidden === 1 ? "" : "s"} or keys hidden` : ""}${q.left.length ? `, left out: ${q.left.join(", ")}` : ""}. It goes to ${own ? `${to.name} (${to.model})` : "Inaya's AI (Google), through our server. We don't keep it."}`);
  if (!yes && (await ask("Send it? Type yes: ")).toLowerCase() !== "yes") return print("Nothing was sent."); const r = await D.sendQuestion({ id: q.id, way: own ? "own" : "inaya" }); print(`\n${r.words}`); if (r.cut) print("\n(The answer was cut off, so a suggestion may be missing.)"); if (r.left !== undefined) print(`\n${r.left} questions left this month.`); await decide(r, ask, yes);
}
