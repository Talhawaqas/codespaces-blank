// Light, Dark and Neon on the home page: Dark must stay as built, and Light must not lose the shared rules.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (f) => readFileSync(new URL(`../src/app/${f}`, import.meta.url), "utf8");
const css = read("site-themes.css").replace(/\/\*[\s\S]*?\*\//g, "");

test("every rule of the home page themes belongs to Light or Neon", () => {
  const outer = [...css.matchAll(/^(\S.*)\{$/gm)].map((m) => m[1].trim());
  assert.deepEqual(outer, ['html[data-theme="white"] .site', 'html[data-theme="neon"] .site']);
});
test("the home page is marked, loads its themes, and shares the Light rules of the workspace", () => {
  assert.match(read("page.js"), /className="site min-h-screen/);
  assert.match(read("layout.js"), /globals\.css";\nimport "\.\/site-themes\.css"/);
  assert.match(read("globals.css"), /html\[data-theme="white"\]:has\(:is\(\.bw,\.site\)\)/);
});
