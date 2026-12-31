// Pricing calculator SOW (28 Dec 2026): saved quotes, the Payoneer handoff, and Commerce counted in a request.
import { test, after } from "node:test";
import assert from "node:assert/strict";
const { connectToDatabase } = await import("../src/lib/mongodb.js");
const { saveQuote, getQuote, listQuotes, markQuoteRequested, quoteWithRoute } = await import("../src/lib/priceQuotes.js");
const { savePaymentChannels, getPaymentChannels } = await import("../src/lib/invoicing.js");
const { commerceCharge } = await import("../src/lib/priceQuote.js");

const { db } = await connectToDatabase();
const before = await getPaymentChannels();
after(async () => { await db.collection("calendar_records").deleteMany({ kind: "price_quote", "selection.users": { $in: [50, 77] } }); await savePaymentChannels(before); });

test("no card link for a currency: the quote goes to the assisted route, never to a fixed-price link", async () => {
  await savePaymentChannels({ ...before, payoneer: { link: "", linkEur: "", linkGbp: "" } });
  const r = await quoteWithRoute({ currency: "USD", packageId: "elite", users: 50 });
  assert.equal(r.quote.route, "assisted"); assert.equal(r.payLink, ""); assert.match(r.quote.reason, /not open/);
});

test("with a link: the exact total is saved under a reference, the link is returned unchanged, nothing is paid", async () => {
  const link = "https://link.payoneer.com/Token?t=TESTONLY&src=pl";
  await savePaymentChannels({ ...before, payoneer: { link, linkEur: "", linkGbp: "" } });
  const r = await saveQuote({ selection: { currency: "USD", packageId: "elite", users: 50, interval: "year" }, email: "Buyer@Example.com" });
  assert.match(r.ref, /^IQ-[A-Z2-9]{6}$/); assert.equal(r.payLink, link); assert.equal(r.quote.dueToday, 15989);
  const saved = await getQuote(r.ref.toLowerCase());
  assert.equal(saved.dueToday, 15989); assert.equal(saved.status, "quoted"); assert.equal(saved.email, "buyer@example.com"); assert.ok(saved.catalogVersion);
  assert.equal(saved.selection.users, 50);
  await markQuoteRequested(r.ref, null);
  assert.equal((await getQuote(r.ref)).status, "requested");
  const listed = (await listQuotes(50)).find((x) => x.ref === r.ref); assert.ok(listed); assert.equal(listed.priceChanged, false);
});

test("a page-supplied total is ignored: the server prices the selection itself", async () => {
  const r = await saveQuote({ selection: { currency: "USD", packageId: "business", users: 77, interval: "month", dueToday: 1, amount: 1 } });
  assert.match(r.error, /takes up to/); // too many users for Business: refused, not saved at a made-up price
  const ok = await saveQuote({ selection: { currency: "USD", packageId: "elite", users: 77, dueToday: 1 } });
  assert.equal(ok.quote.dueToday, 1299 + 27 * 3 + 2999);
});

test("Commerce is priced the same way for the calculator and a request", () => {
  assert.equal(commerceCharge("business", "USD", "month", { on: true }).amount, 70);
  assert.equal(commerceCharge("professional", "GBP", "year", { on: true, extraTills: 2 }).amount, 420 + 200);
  assert.equal(commerceCharge("enterprise", "USD", "month", { on: true }).included, true);
  assert.equal(commerceCharge("business", "USD", "month", null).amount, 0);
});
