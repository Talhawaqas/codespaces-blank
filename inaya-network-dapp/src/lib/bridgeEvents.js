// Reads a messenger's bridge events between two blocks. Some public RPCs cap the block range of one eth_getLogs call
// (Avalanche Fuji: 100 blocks since Oct 2026). A chain with `maxLogRange` in chains.js is read window by window, all three
// events in one request; every other chain keeps one request per event over the whole range.

/** Fuji also blocks more than about 10 quick requests in a row, so one run makes 8. It adds about 180 blocks in 5 minutes. */
export const MAX_WINDOWS_PER_RUN = 8;

/** Returns { sent, executed, failed, reached }: `reached` is the last block that was read, so the cursor never skips one. */
export async function readBridgeEvents(messenger, fromBlock, toBlock, maxLogRange = null) {
  if (!maxLogRange) {
    const [sent, executed, failed] = await Promise.all(
      ["MessageSent", "MessageExecuted", "MessageFailed"].map((n) => messenger.queryFilter(messenger.filters[n](), fromBlock, toBlock)),
    );
    return { sent, executed, failed, reached: toBlock };
  }
  const topics = [["MessageSent", "MessageExecuted", "MessageFailed"].map((n) => messenger.interface.getEvent(n).topicHash)];
  const events = [];
  const last = Math.min(toBlock, fromBlock - 1 + maxLogRange * MAX_WINDOWS_PER_RUN);
  let reached = fromBlock - 1;
  while (reached < last) {
    const end = Math.min(last, reached + maxLogRange);
    try {
      events.push(...(await messenger.queryFilter(topics, reached + 1, end)));
    } catch (err) {
      if (reached < fromBlock) throw err; // nothing read at all: report it
      break; // keep what was read; the next run continues from here
    }
    reached = end;
  }
  const of = (name) => events.filter((e) => e.eventName === name);
  return { sent: of("MessageSent"), executed: of("MessageExecuted"), failed: of("MessageFailed"), reached };
}
