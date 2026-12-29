// The public Inaya Code price list must show the prices that an order charges, and only when Inaya Code is switched on.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AI_PACK, PACKS } from "../src/lib/code/private/levels.js";
import { packPrice, priceOf, quote, STORAGE_PLANS } from "../src/lib/code/private/plans.js";

const page = readFileSync(new URL("../src/app/code/pricing/page.js", import.meta.url), "utf8");

test("no storage or package price is typed by hand", () => {
  const amounts = [...STORAGE_PLANS.flatMap((p) => [p.USD, p.USD * 10]), ...[...PACKS, AI_PACK].flatMap((p) => [p.USD, p.USD * 10])];
  for (const n of amounts) assert.ok(!page.includes(`$${n.toLocaleString("en-US")}`), `$${n} is typed into the page`);
});

test("the approved prices still match what an order charges", () => {
  assert.deepEqual(STORAGE_PLANS.map((p) => [p.name, p.USD, priceOf(p, "year").amount, p.fee]), [["100 GB", 9, 90, 12], ["500 GB", 29, 290, 12], ["1 TB", 59, 590, 12], ["5 TB", 279, 2790, 24], ["10 TB", 549, 5490, 48]]);
  assert.deepEqual(priceOf(STORAGE_PLANS[0], "month"), { months: 3, amount: 27 });
  assert.ok(STORAGE_PLANS.slice(1).every((p) => priceOf(p, "month").months === 1));
  assert.equal(quote(STORAGE_PLANS[0], "year", null).amount, 102); // maintenance is added to the first order
  assert.deepEqual([...PACKS, AI_PACK].map((p) => [p.USD, packPrice(p, 0, "year").amount, p.dev || 0]), [[79, 790, 8], [199, 1990, 20], [29, 290, 0]]);
});

test("the page follows the Inaya Code switch", () => assert.match(page, /NEXT_PUBLIC_INAYA_CODE_DAPP !== "on"\) notFound\(\)/));
