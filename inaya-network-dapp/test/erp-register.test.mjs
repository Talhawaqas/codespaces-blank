// test/erp-register.test.mjs -- all 70 items of docs/erp-completion/SOW.md have code, a screen and a test. Fails when one is missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { NAV_ITEMS } from "../src/lib/navigation/navItems.js";
const root = new URL("..", import.meta.url); const read = (p) => readFileSync(new URL(p, root), "utf8"); const list = JSON.parse(read("docs/erp-completion/register.json")); const sow = read("docs/erp-completion/SOW.md");

test("the register has every item from 1 to 70 once, and the SOW names each of them", () => {
  assert.deepEqual(list.map((x) => x.item), Array.from({ length: 70 }, (_, i) => i + 1)); const named = new Set([...sow.matchAll(/^\| ([\d, ]+) \|/gm)].flatMap((m) => m[1].split(",").map(Number))); assert.deepEqual(list.filter((x) => !named.has(x.item)).map((x) => x.item), []);
});
test("each item: the code is there, the screen is in the menu, and a test covers it", () => {
  const nav = new Set(NAV_ITEMS.map((n) => n.key)); const screens = read("src/components/business/suite/screens.js"); const tabs = {}; let view = null; for (const line of screens.split("\n")) { const m = line.match(/^ {2}(\w+): \{ area:/); if (m) view = m[1]; if (view) for (const t of line.matchAll(/\b[VR]\("(\w+)"/g)) (tabs[view] ||= new Set()).add(t[1]); }
  for (const x of list) {
    assert.ok(x.code.length, `${x.item} has no code`); for (const c of x.code) { const [file, mark] = c.split(/#(.*)/s); assert.ok(existsSync(new URL(file, root)), `${x.item}: ${file} is missing`); assert.ok(read(file).includes(mark), `${x.item}: "${mark}" isn't in ${file}`); }
    assert.ok(nav.has(x.screen), `${x.item}: no screen ${x.screen}`); if (x.tab) assert.ok(tabs[x.screen]?.has(x.tab), `${x.item}: no tab ${x.tab} on ${x.screen}`);
    const body = read(x.test); assert.ok([...body.matchAll(/\btest\("([^"]+)"/g)].some((m) => m[1].toLowerCase().startsWith(x.title.toLowerCase())), `${x.item}: no test "${x.title}" in ${x.test}`);
  }
});
test("what needs an account outside Inaya is written down, and nothing else is left open", () => { assert.deepEqual(list.filter((x) => x.needs).map((x) => x.item), [4, 11, 37, 47, 66, 68]); });
