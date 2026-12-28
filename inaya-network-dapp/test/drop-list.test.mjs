// test/drop-list.test.mjs
//
// Inaya Firewall (30 Dec 2026): the website refuses requests from networks on the public DROP list of criminal
// networks. No real list data and no network here: made-up documentation ranges (RFC 5737) and a fake download.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { connectToDatabase } from "../src/lib/mongodb.js";
import * as D from "../src/lib/dropList.js";

const recs = async () => (await connectToDatabase()).db.collection("calendar_records");
const DOC = "drop_list:v4";
let saved = null;

// Keep any stored copy (local test DB) and put it back afterwards.
async function stash() { saved = await (await recs()).findOne({ _id: DOC }); await (await recs()).deleteOne({ _id: DOC }); D.resetDropCache(); }
after(async () => {
  const c = await recs();
  await c.deleteOne({ _id: DOC });
  if (saved) await c.insertOne(saved);
  D.resetDropCache();
});

// A file in the same shape as the real one: one JSON object per line, metadata last.
function fakeFile(n = 150) {
  const lines = [];
  for (let i = 0; i < n; i++) lines.push(JSON.stringify({ cidr: `100.${64 + Math.floor(i / 250)}.${i % 250}.0/24`, sblid: `SBL${i}`, rir: "test" }));
  lines.push(JSON.stringify({ cidr: "198.51.100.0/24", sblid: "SBLX", rir: "test" }));
  lines.push(JSON.stringify({ type: "metadata", timestamp: 1, records: n + 1 }));
  return lines.join("\n");
}
const fakeFetch = (body, status = 200) => async () => ({ ok: status === 200, status, text: async () => body });

test("ranges: CIDR maths, merging, and lookups at the edges", () => {
  assert.deepEqual(D.cidrToRange("198.51.100.77/24"), [D.ipToInt("198.51.100.0"), D.ipToInt("198.51.100.255")]);
  assert.equal(D.cidrToRange("1.0.0.0/4"), null, "nothing wider than a /8 is accepted");
  assert.equal(D.cidrToRange("nonsense"), null);
  const { ranges, parsed, declared } = D.parseDrop([
    '{"cidr":"203.0.113.0/25"}', '{"cidr":"203.0.113.128/25"}', "not json", '{"cidr":"198.51.100.0/24"}', '{"type":"metadata","records":3}',
  ].join("\n"));
  assert.equal(parsed, 3); assert.equal(declared, 3);
  assert.equal(ranges.length, 2, "touching ranges are merged");
  assert.ok(D.inRanges("203.0.113.0", ranges) && D.inRanges("203.0.113.255", ranges) && D.inRanges("198.51.100.9", ranges));
  assert.ok(!D.inRanges("203.0.114.0", ranges) && !D.inRanges("198.51.101.0", ranges));
  assert.ok(!D.inRanges("::1", ranges) && !D.inRanges("unknown", ranges), "IPv6 and junk are never matched");
});

test("refresh: stores a good download, keeps the old copy on a bad one, and tries at most once an hour", async () => {
  await stash();
  const t0 = Date.now();
  const r1 = await D.refreshDropList({ fetchImpl: fakeFetch(fakeFile()), now: t0 });
  assert.equal(r1.ok, true); assert.equal(r1.count, 151);
  assert.equal(await D.isDropListed("198.51.100.20", { now: t0 + 1, autoRefresh: false }), true);
  assert.equal(await D.isDropListed("192.0.2.1", { now: t0 + 1, autoRefresh: false }), false);

  const again = await D.refreshDropList({ fetchImpl: fakeFetch(fakeFile()), now: t0 + 10 * 60_000 });
  assert.equal(again.ok, false); assert.match(again.skipped, /last hour/);

  const tooSmall = await D.refreshDropList({ fetchImpl: fakeFetch(fakeFile(5)), now: t0 + 2 * 3600_000 });
  assert.equal(tooSmall.ok, false, "a short download is refused");
  const down = await D.refreshDropList({ fetchImpl: fakeFetch("", 503), now: t0 + 4 * 3600_000 });
  assert.equal(down.ok, false);
  D.resetDropCache();
  assert.equal(await D.isDropListed("198.51.100.20", { now: t0 + 5 * 3600_000, autoRefresh: false }), true, "old copy kept");
  const st = await D.dropListStatus();
  assert.equal(st.count, 151); assert.ok(st.loadedAt); assert.match(st.lastError, /503/);
});

test("findBlock refuses an IP inside a listed network, and only that", async () => {
  await stash();
  await D.refreshDropList({ fetchImpl: fakeFetch(fakeFile()), now: Date.now() });
  const { findBlock } = await import("../src/lib/walletAbuse.js");
  const b = await findBlock({ ip: "198.51.100.200" });
  assert.ok(b && /criminal network/i.test(b.reason));
  assert.equal(await findBlock({ ip: "192.0.2.55" }), null);
  assert.equal(await findBlock({ ip: "unknown" }), null);
});
