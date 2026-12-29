import test from "node:test";
import assert from "node:assert/strict";
import { ethers } from "ethers";
import { readBridgeEvents } from "../src/lib/bridgeEvents.js";

const ABI = ["event MessageSent(bytes32 indexed messageId, uint256 x)", "event MessageExecuted(bytes32 indexed messageId)", "event MessageFailed(bytes32 indexed messageId, string reason)"];
const iface = new ethers.Interface(ABI);
const chain = [{ block: 1, eventName: "MessageSent" }, { block: 100, eventName: "MessageExecuted" }, { block: 101, eventName: "MessageFailed" }, { block: 250, eventName: "MessageExecuted" }];
const fake = ({ cap = Infinity, failAt = null } = {}) => {
  const calls = [];
  return { calls, interface: iface, filters: Object.fromEntries(["MessageSent", "MessageExecuted", "MessageFailed"].map((n) => [n, () => n])),
    async queryFilter(f, from, to) {
      calls.push([from, to]);
      if (to - from + 1 > cap) throw new Error("block range too large");
      if (failAt && from <= failAt && failAt <= to) throw new Error("rate limited");
      return chain.filter((e) => e.block >= from && e.block <= to && (Array.isArray(f) ? f[0].includes(iface.getEvent(e.eventName).topicHash) : e.eventName === f));
    } };
};

test("a capped chain is read in windows with no gap, no overlap and every event", async () => {
  const m = fake({ cap: 100 });
  const r = await readBridgeEvents(m, 1, 250, 100);
  assert.deepEqual(m.calls, [[1, 100], [101, 200], [201, 250]]);
  assert.deepEqual([r.sent.length, r.executed.length, r.failed.length, r.reached], [1, 2, 1, 250]);
});

test("one run stops after 8 windows and the next continues from there", async () => {
  const m = fake({ cap: 100 });
  const r = await readBridgeEvents(m, 1, 2001, 100);
  assert.deepEqual([m.calls.length, m.calls.at(-1), r.reached], [8, [701, 800], 800]);
});

test("a failure half way keeps what was read and says where to continue", async () => {
  const r = await readBridgeEvents(fake({ cap: 100, failAt: 150 }), 1, 250, 100);
  assert.deepEqual([r.sent.length, r.executed.length, r.failed.length, r.reached], [1, 1, 0, 100]);
  await assert.rejects(readBridgeEvents(fake({ failAt: 50 }), 1, 250, 100), /rate limited/);
});

test("other chains keep one request per event over the whole range", async () => {
  const m = fake();
  const r = await readBridgeEvents(m, 1, 250);
  assert.deepEqual(m.calls, [[1, 250], [1, 250], [1, 250]]);
  assert.deepEqual([r.sent.length, r.executed.length, r.failed.length, r.reached], [1, 2, 1, 250]);
});
