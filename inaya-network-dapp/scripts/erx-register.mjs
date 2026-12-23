// scripts/erx-register.mjs -- writes docs/erx/module-register.md from the product itself. Run it after adding a module or a rule:
//   node --import ./test/_next-loader.mjs scripts/erx-register.mjs        (add --check to only compare)
// test/erx-register.test.mjs fails when the file is out of date.
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { WORKFLOWS, getWorkflow } from "../src/lib/erx/registry.js";
import { buildRegister, EXTERNAL, STATUS, ROUTE_MODULE, JOB_MODULE, FLAG_MODULE, BASE, NETWORK } from "../src/lib/erx/register.js";
const ROOT = new URL("..", import.meta.url); export const FILE = fileURLToPath(new URL("docs/erx/module-register.md", ROOT));

/** Which test files really run a rule: the key stands in the file as a case or a call. */
export function testsByRule() {
  const dir = fileURLToPath(new URL("test/", ROOT)); const files = readdirSync(dir).filter((f) => /^erx-.*\.test\.mjs$/.test(f) && f !== "erx-register.test.mjs").map((f) => [f, readFileSync(dir + f, "utf8")]);
  return Object.fromEntries(WORKFLOWS.map((w) => [w.key, files.filter(([f, t]) => (w.own ? f === "erx-own.test.mjs" && t.includes("assert.equal(seen, SOURCES.length)") : t.includes(`"${w.key}"`))).map(([f]) => f)]));
}
const cell = (v) => String(v ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim() || "-";
export function markdown() {
  const { modules, totals } = buildRegister({ tests: testsByRule() }); const L = []; const groups = [...new Set(modules.map((m) => m.group))];
  L.push("# Module coverage register", "", "Made by `scripts/erx-register.mjs` from the navigation, the rules, the API folders, the scheduled jobs and the feature switches. Don't edit it by hand: a test fails when it is out of date.", "",
    `**Covered: ${totals.covered} of ${totals.modules} modules (${totals.percent}%).** ${totals.blocked} blocked. ${totals.rules} rules, ${totals.demo} of them shown end to end in the demo company.`, "",
    "- *Covered* means: a rule finds something real in the module's own records, a person (or a limited rule the owner made) approves, one record is made, and the result is checked in the module again. All of it runs in an automated test against a real database.",
    "- A blocked module stays in the total.", "- **Every rule is off for every company until an owner turns it on.** ERX is in open beta for the Professional, Business and Enterprise packages.", "- *Same for every rule:* a failed action stays in the inbox with its reason; an uncertain one is looked up by its operation number before anything is tried again; a dismissed one stays quiet for a day unless the facts change.", "");
  L.push("## Modules", "", "| Module | Area | Status | Rules | Belongs to it (APIs, jobs, switches) |", "|---|---|---|---|---|");
  for (const m of modules) L.push(`| ${cell(m.label)} | ${cell(m.group)} | ${m.blocked ? "Blocked" : STATUS[m.status]} | ${m.rules.length || (m.special ? "shows results" : "0")} | ${cell([m.apis.length && `API: ${m.apis.join(", ")}`, m.jobs.length && `jobs: ${m.jobs.map((j) => j.split("/").pop()).join(", ")}`, m.flags.length && `switch: ${m.flags.join(", ")}`, m.industry.length && `industry: ${m.industry.join(", ")}`].filter(Boolean).join("; "))} |`);
  const own = modules.filter((m) => m.own.length); L.push("", "## Rules a company makes itself", "", `For ${totals.own} kinds of records in ${own.length} modules: up to four conditions on the record's fields (the company's own Studio fields included), then a task, a message, an email to the address on the record, a What-If check or one of the company's automations. Every kind of record is run through in erx-own.test.mjs. They aren't counted in the coverage above.`, "", "| Module | Records |", "|---|---|"); for (const m of own) L.push(`| ${m.label} | ${m.own.map((k) => getWorkflow(k).label.replace("Your rules: ", "")).join(", ")} |`);
  L.push("", "## Blocked", "", "| Module | What is missing | Next step |", "|---|---|---|"); for (const m of modules.filter((x) => x.blocked)) L.push(`| ${m.label} | ${cell(m.blocked.dependency)} | ${cell(m.blocked.next)} |`);
  L.push("", "## Outside services", "", "Tracked apart from module coverage. The rules read results these services leave in Inaya.", "", "| Service | Modules | Used for | How far it was tested |", "|---|---|---|---|"); for (const e of EXTERNAL) L.push(`| ${e.name} | ${e.modules.map((k) => modules.find((m) => m.key === k).label).join(", ")} | ${e.use} | ${e.tested} |`);
  L.push("", "## Shared parts", "", `Used by every module, with no screen of their own: ${Object.keys(ROUTE_MODULE).filter((k) => ROUTE_MODULE[k] === BASE).join(", ")}. They take part through the module that calls them.`, "", `Scheduled jobs of the storage network and wallet app, outside Inaya Business OS: ${Object.keys(JOB_MODULE).filter((k) => JOB_MODULE[k] === NETWORK).join(", ")}.`, "");
  for (const g of groups) { L.push(`## ${g}`, "");
    for (const m of modules.filter((x) => x.group === g)) { L.push(`### ${m.label}`, "");
      if (m.special) L.push(`- **When:** ${m.special.trigger}`, `- **What it shows:** ${m.special.finding}`, `- **Does:** ${m.special.action}`, `- **Checked by:** ${m.special.done}`, `- **If it fails:** ${m.special.failure}`, `- **Tests:** erx-register.test.mjs, erx-engine.test.mjs`, "");
      if (m.external.length) L.push(`Outside services: ${m.external.join("; ")}.`, "");
      for (const r of m.rules) { if (r.home !== m.key) { L.push(`- **${r.label}** (\`${r.key}\`): see ${modules.find((x) => x.key === r.home).label}.`, ""); continue; }
        L.push(`**${r.label}** (\`${r.key}\`) - ${STATUS[r.status]}`, "", `- ${r.about}`, `- **When:** ${r.trigger}. **Does:** ${r.action} (makes one ${r.record}${r.private ? ", private" : ""}).${r.nothing ? ` ${r.nothing}` : ""}`, `- **Owner:** ${r.owner}. **Seen by:** ${r.people.join(", ")}. **Approved by:** ${r.approvers.join(", ")}${r.delegable ? "; or by a limited rule the company owner made" : ""}.`, `- **Solved when:** ${r.done}.${r.confirmBy === "person" ? " A person confirms it." : r.confirmBy === "either" ? " The record shows it, or a person confirms it." : ""}${r.recheckHours ? ` Checked again after ${r.recheckHours} hours if it isn't.` : ""}`, ...(r.needs.length ? [`- **Needs:** ${r.needs.join(", ")}.`] : []), `- **Tests:** ${r.tests.join(", ") || "none"}`, ""); } } }
  return `${L.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) { const text = markdown(); const same = existsSync(FILE) && readFileSync(FILE, "utf8") === text; if (process.argv.includes("--check")) { console.log(same ? "up to date" : "out of date"); process.exit(same ? 0 : 1); } writeFileSync(FILE, text); console.log(`written: ${FILE}`); process.exit(0); }
