import test from "node:test";
import assert from "node:assert/strict";
import { uniqueNames, canonical, lookalike } from "../src/lib/opsPortal/names.js";

const known = ["Amazon Web Services", "Hostinger", "Vercel", "NayaPay"];
test("canonical keeps the spelling on file", () => {
  assert.equal(canonical("  amazon  web services ", known), "Amazon Web Services");
  assert.equal(canonical("HOSTINGER", known), "Hostinger");
  assert.equal(canonical("New Vendor  Ltd", known), "New Vendor Ltd");
});
test("lookalike catches typos, not exact or unrelated names", () => {
  assert.equal(lookalike("Hostingr", known), "Hostinger");
  assert.equal(lookalike("Vercell", known), "Vercel");
  assert.equal(lookalike("Naya Pay", known), null); // same key: canonical() handles it
  assert.equal(lookalike("Google", known), null);
  assert.equal(lookalike("Hosting", known), "Hostinger");
});
test("uniqueNames dedupes ignoring case and spaces", () => {
  assert.deepEqual(uniqueNames(["Travel", "travel ", "Other", "", null]), ["Other", "Travel"]);
});
