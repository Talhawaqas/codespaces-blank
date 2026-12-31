// The affiliate section on /business and /business/pricing: its numbers are the program's real rates, and it is linked.
import { test } from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
import { AFFILIATE_RATES, AFFILIATE_MONTHLY_RATES, AFFILIATE_MONTHS } from "../src/lib/salesPortal/affiliate.js";
const read = (p) => fs.readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
test("the percentages shown are the program's own rates", () => {
  const top = (r) => Math.round(Math.max(...Object.values(r).filter((v) => typeof v === "number")) * 100); const s = read("components/business/AffiliateSection.js");
  assert.ok(s.includes(`up to ${top(AFFILIATE_RATES)}% of their first annual subscription`)); assert.ok(s.includes(`up to ${top(AFFILIATE_MONTHLY_RATES)}% of their first ${AFFILIATE_MONTHS} monthly payments`));
  assert.ok(s.includes("Commission is subject to a successful paid subscription.")); assert.ok(s.includes('href="/affiliates"'));
});
test("both pages show it and the homepage links to it", () => {
  assert.match(read("app/business/BusinessClient.js"), /<AffiliateSection \/>/); assert.match(read("app/business/pricing/page.js"), /<AffiliateSection \/>/); assert.match(read("app/page.js"), /label: 'Affiliate program'.*href: '\/affiliates'/);
});
