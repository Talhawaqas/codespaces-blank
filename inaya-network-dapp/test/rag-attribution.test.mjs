// test/rag-attribution.test.mjs
//
// The source line under an assistant's answer: one line, each document once under a name a visitor understands, at most
// three, links only to real pages, and never a source that was not retrieved. Pure: no database.

import { test } from "node:test";
import assert from "node:assert/strict";
import { formatAttribution, splitSources } from "../src/lib/rag/sourceLine.js";

const kb = (section) => ({ sourceId: "inaya-knowledge-base", title: "Inaya Network — Product Knowledge Base", section, url: null });
const faq = (section) => ({ sourceId: "faq", title: "Inaya Network FAQ", section, url: "/faq" });

test("the reported answer: six sections of three documents become one short line", () => {
  const chunks = [kb("WHAT IS INAYA NETWORK"), kb("WHAT INAYA NETWORK DOES"), faq("What can I do with Inaya today?"), faq("What is Inaya Network?"), kb("Overview"), { sourceId: "fundraising:community-faqs.js", title: "Inaya Community FAQs", section: "Q1", url: null }];
  assert.equal(formatAttribution(chunks), "\n\nSources: Product guide · Inaya FAQ · Inaya Community FAQs");
  assert.equal(formatAttribution(chunks, { links: true }), "\n\nSources: Product guide · [Inaya FAQ](/faq) · Inaya Community FAQs");
});

test("at most three documents, in the order they were found", () => {
  const out = formatAttribution(["A", "B", "C", "D"].map((title) => ({ title })));
  assert.equal(out, "\n\nSources: A · B · C");
});

test("no chunks, or chunks with no name: no line at all", () => {
  for (const c of [[], null, undefined, [{ title: null }]]) assert.equal(formatAttribution(c), "");
});

test("only pages and videos are linked; raw files and other addresses stay as names", () => {
  const one = (url) => formatAttribution([{ title: "T", url }], { links: true }).trim();
  assert.equal(one("/docs/products/erx"), "Sources: [T](/docs/products/erx)");
  assert.equal(one("https://www.youtube.com/watch?v=abc_-1"), "Sources: [T](https://www.youtube.com/watch?v=abc_-1)");
  for (const u of ["/docs/business-workspace-guide.md", "//evil.example", "https://evil.example/x", "javascript:alert(1)", null]) assert.equal(one(u), "Sources: T");
});

test("splitSources separates our line and leaves everything else alone", () => {
  const line = formatAttribution([faq("x")], { links: true });
  assert.deepEqual(splitSources(`Hello.\n\nMore.${line}`), { answer: "Hello.\n\nMore.", sources: "Sources: [Inaya FAQ](/faq)" });
  assert.deepEqual(splitSources("Sources: none here\n\nText"), { answer: "Sources: none here\n\nText", sources: "" });
  assert.deepEqual(splitSources(""), { answer: "", sources: "" });
});
