// The live database holds 500 collections, which is the most our MongoDB plan allows. A new name in the code makes the live site
// fail ("cannot create a new collection", 27 Dec 2026) while every test database accepts it. Keep new records in an existing
// collection such as calendar_records, with their own `kind`.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : /\.(js|mjs)$/.test(e.name) ? [`${dir}/${e.name}`] : []));

test("the code names no collection the live database doesn't have", () => {
  const known = new Set(JSON.parse(readFileSync(new URL("./_collections.json", import.meta.url), "utf8"))); const extra = [];
  for (const f of files(new URL("../src", import.meta.url).pathname)) for (const m of readFileSync(f, "utf8").matchAll(/collection\(\s*["'`]([A-Za-z0-9_]+)["'`]/g)) if (!known.has(m[1])) extra.push(`${m[1]} in ${f.split("/src/")[1]}`);
  assert.deepEqual([...new Set(extra)], [], "Use an existing collection with its own `kind`; the live database is full.");
});
