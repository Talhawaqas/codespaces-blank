// test/finish-later.test.mjs -- work started without waiting for it must go through finishLater(), or the host may
// pause the machine right after the reply and the notice, automation or webhook never goes out.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as acorn from "acorn";
import { finishLater } from "../src/lib/finishLater.js";

test("the host is asked to wait, a failure stays quiet, and other places work as before", async () => {
  const key = Symbol.for("@vercel/request-context"); const waited = []; const error = console.error; console.error = () => {};
  try {
    await finishLater(Promise.resolve(1)); await finishLater(Promise.reject(new Error("no"))); await finishLater(undefined);
    globalThis[key] = { get: () => ({ waitUntil: (p) => waited.push(p) }) };
    finishLater(Promise.reject(new Error("no"))); assert.equal(waited.length, 1); await waited[0];
    globalThis[key] = { get: () => { throw new Error("broken host"); } }; await finishLater(Promise.resolve(1));
  } finally { delete globalThis[key]; console.error = error; }
});

// Started on purpose without waiting, and awaited (or guarded) further on in the same function, or run by a server that stays up.
const FINE = /^(fetcher|handle|p|done|adapter\.getFinalityStatus|action\.execute)\b/;
const IN_THE_BROWSER = /offlineStore|customization\/client|walletPassClient|\/client\//;

test("no server file starts background work the host doesn't know about", () => {
  const root = path.resolve(import.meta.dirname, "../src"); const files = []; const bad = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".js") && !IN_THE_BROWSER.test(p)) files.push(p); } };
  walk(path.join(root, "lib")); walk(path.join(root, "app/api")); assert.ok(files.length > 1000);
  for (const f of files) {
    const s = fs.readFileSync(f, "utf8"); if (/^\s*["']use client/m.test(s) || !/\.(catch|then)\(/.test(s)) continue;
    const loose = (e) => { if (e?.type === "UnaryExpression" && e.operator === "void") e = e.argument; if (e?.type === "LogicalExpression") e = e.right; if (e?.type === "ConditionalExpression") return loose(e.consequent) || loose(e.alternate); return e?.type === "CallExpression" && e.callee.type === "MemberExpression" && ["catch", "then", "finally"].includes(e.callee.property.name) ? e : null; };
    const see = (x) => { if (!x || typeof x !== "object") return; if (Array.isArray(x)) return x.forEach(see); const e = x.type === "ExpressionStatement" && loose(x.expression); if (e && !FINE.test(s.slice(e.start, e.end))) bad.push(`${path.relative(root, f)}:${s.slice(0, e.start).split("\n").length} ${s.slice(e.start, e.start + 60)}`); for (const k in x) if (k !== "type") see(x[k]); };
    see(acorn.parse(s, { ecmaVersion: "latest", sourceType: "module" }).body);
  }
  assert.deepEqual(bad, [], "wrap these in finishLater(...) or await them");
});
