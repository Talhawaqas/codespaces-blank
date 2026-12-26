// test/country-pages.test.mjs -- Business OS pages by country: right price list, one currency per page, honest claims.
import { test } from "node:test";
import assert from "node:assert/strict";
import { COUNTRY_PAGES, countryPage, countryPath, packagesFor, addOnsFor, faqsFor, countryJsonLd, USES } from "../src/lib/countryPages.js";
import { PLANS, PACKAGES, PACKAGE_ORDER } from "../src/lib/orgPlans.js";
import { PK_PACKAGES } from "../src/lib/pkPricing.js";
import { INTL_PRICES, REGION_CURRENCY } from "../src/lib/regionalPricing.js";
import sitemap from "../src/app/sitemap.js";
import { GET as llms } from "../src/app/llms.txt/route.js";

const text = (c) => JSON.stringify([c, packagesFor(c.region).map((p) => [p.money, p.bestFor]), addOnsFor(c.region), faqsFor(c), countryJsonLd(c), USES]);

test("each region shows every package it has a price for, from the canonical price list", () => {
  for (const c of COUNTRY_PAGES) assert.deepEqual(packagesFor(c.region).map((p) => p.id), PACKAGE_ORDER.filter((id) => c.region !== "PK" || PK_PACKAGES[id]), c.slug);
  for (const p of packagesFor("PK")) { assert.equal(p.monthly, PK_PACKAGES[p.id].monthly); assert.equal(p.setupFee, PK_PACKAGES[p.id].setupFee); }
  for (const [r, cur] of [["EU", "EUR"], ["GB", "GBP"]]) for (const p of packagesFor(r)) assert.equal(p.monthly, INTL_PRICES[cur].plans[p.id].monthly);
  for (const p of packagesFor("INTL")) { assert.equal(p.monthly, PACKAGES[p.id].priceMonthly); assert.equal(p.setupFee, PACKAGES[p.id].setupFeeUsd); }
  assert.equal(packagesFor("PK")[4].money.monthly, "PKR 60,000");
  assert.equal(packagesFor("PK")[4].maxUsers, 125);
});

test("a page never shows another country's currency", () => {
  const marks = { PKR: /PKR/, USD: /\$\d/, EUR: /€/, GBP: /£/ };
  for (const c of COUNTRY_PAGES) for (const [cur, re] of Object.entries(marks)) if (cur !== REGION_CURRENCY[c.region]) assert.doesNotMatch(text(c), re, `${c.slug} shows ${cur}`);
});

test("honest claims: no ERX price, no tax-authority or quantum claims, no invented ratings", () => {
  for (const c of COUNTRY_PAGES) {
    assert.doesNotMatch(text(c), /FBR.(compliant|approved|certified)|quantum|aggregateRating|testimonial/i, c.slug);
    assert.ok(!addOnsFor(c.region).some((a) => /ERX/.test(a.name)), `${c.slug}: ERX is not on sale`);
  }
  assert.match(countryPage("pakistan").tax, /not connected to FBR/);
  assert.match(countryPage("united-kingdom").tax, /in testing/);
});

test("slugs are unique, unknown countries are refused, and every page is in the sitemap and llms.txt", async () => {
  assert.equal(new Set(COUNTRY_PAGES.map((c) => c.slug)).size, COUNTRY_PAGES.length);
  assert.equal(countryPage("atlantis"), null);
  const urls = sitemap().map((x) => x.url); const guide = await llms().text();
  for (const c of COUNTRY_PAGES) { const u = `https://www.inayanetwork.com${countryPath(c.slug)}`; assert.ok(urls.includes(u), u); assert.ok(guide.includes(u), u); }
  assert.doesNotMatch(guide, /PKR|\$\d|€|£/);
});
