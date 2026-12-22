// test/erx-links.test.mjs -- every link of an Action Inbox rule opens a real screen, on a tab that screen has. Reads the source files.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { NAV_ITEMS } from "../src/lib/navigation/navItems.js";
import { nameOnScreen } from "../src/lib/erx/workflows/build.js";
const root = new URL("..", import.meta.url).pathname; const read = (f) => readFileSync(root + f, "utf8"); const client = read("src/app/business/BusinessClient.js");
const files = Object.fromEntries([...client.matchAll(/(?:const|import) (\w+) (?:= dynamic\(\(\) => import\(|from )"\.\.\/\.\.\/([^"]+)"/g)].map((m) => [m[1], `src/${m[2]}${m[2].endsWith(".js") ? "" : ".js"}`]));
const BROWSE = new Set(["documents", "projects", "departments"]); // opened by BusinessClient's own applyView

test("each rule links to a module of the menu, and to a tab that module really has", () => {
  const src = ["shortage.js", "actions.js", ...readdirSync(`${root}src/lib/erx/workflows`).map((f) => `workflows/${f}`)].map((f) => read(`src/lib/erx/${f}`)).join("\n"); const links = new Map([...src.matchAll(/view: "(\w+)"(?:, section: "([^"]+)")?/g)].map((m) => [`${m[1]}/${m[2] || ""}`, m])); for (const s of ["availability", "movements", "products", "transfers", "suppliers"]) links.set(`inventory/${s}`, [null, "inventory", s]); for (const s of ["rota", "clock"]) links.set(`workforce/${s}`, [null, "workforce", s]);
  assert.ok(links.size > 80, String(links.size)); const wrong = [];
  for (const [name, [, view, section]] of links) {
    if (view === "inayaCode" && !NAV_ITEMS.some((n) => n.key === view)) continue; // built, not in every version yet: its rule is left out with it
    if (!NAV_ITEMS.some((n) => n.key === view)) { wrong.push(`${name}: not in the menu`); continue; } if (!section) continue;
    const comp = client.match(new RegExp(`activeView === "${view}"[^<]{0,200}<(\\w+)`))?.[1]; const f = files[comp]; const t = f && existsSync(root + f) ? read(f) : BROWSE.has(view) ? client : "";
    if (!t) wrong.push(`${name}: no screen found`); else if (!t.includes("useErpSection(")) wrong.push(`${name}: the screen doesn't follow links to a tab`); else if (!t.includes(`"${section}"`)) wrong.push(`${name}: no such tab`);
  }
  assert.deepEqual(wrong, []);
});
test("the text used to find a record's line is its number first, then its name, and nothing too short", () => {
  assert.equal(nameOnScreen({ name: "Bayview", orderNumber: "SO-7" }), "SO-7"); assert.equal(nameOnScreen({ name: "Bayview" }), "Bayview"); assert.equal(nameOnScreen({ title: "ab" }), null); assert.equal(nameOnScreen({}), null);
});
