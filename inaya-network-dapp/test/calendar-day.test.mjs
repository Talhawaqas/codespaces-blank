// test/calendar-day.test.mjs -- plain days: due tomorrow is never overdue today, in any time zone, and a date never shows a day early.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { dayIn, pastDue, showDay } from "../src/lib/calendar-day.js";
const at = Date.parse("2026-12-22T00:55:00Z"); // 19:55 on the 21st in New York, 05:55 on the 22nd in Karachi

test("a due day counts until that day is over where the company is", () => {
  assert.equal(dayIn("America/New_York", at), "2026-12-21"); assert.equal(dayIn("Asia/Karachi", at), "2026-12-22"); assert.equal(dayIn("Not/AZone", at), "2026-12-22");
  const over = (due, timeZone) => pastDue(due, { now: at, timeZone });
  assert.equal(over("2026-12-22", "America/New_York"), false, "tomorrow there"); assert.equal(over("2026-12-21", "America/New_York"), false, "today there"); assert.equal(over("2026-12-20", "America/New_York"), true);
  assert.equal(over("2026-12-22", "Asia/Karachi"), false, "today there"); assert.equal(over("2026-12-21", "Asia/Karachi"), true); assert.equal(over("2026-12-22T00:00:00.000Z", "UTC"), false, "the same day saved as midnight");
  assert.equal(over("2026-12-22T00:54:00Z", "America/New_York"), true, "a date with a time passes at that time"); assert.equal(over("2026-12-22T00:56:00Z", "Asia/Karachi"), false); for (const x of [null, undefined, "", "soon"]) assert.equal(over(x, "UTC"), false);
});
test("a plain day shows as that day everywhere; a moment shows in the reader's own time", () => {
  const show = (TZ, v) => execFileSync(process.execPath, ["--input-type=module", "-e", `import {showDay} from ${JSON.stringify(new URL("../src/lib/calendar-day.js", import.meta.url).href)};process.stdout.write(showDay(${JSON.stringify(v)},{day:"numeric",month:"short"}))`], { env: { ...process.env, TZ, LANG: "en_US" } }).toString();
  for (const tz of ["America/Los_Angeles", "UTC", "Pacific/Kiritimati"]) { assert.match(show(tz, "2026-12-20"), /\b20\b/, tz); assert.match(show(tz, "2026-12-20T00:00:00.000Z"), /\b20\b/, tz); }
  assert.match(show("America/Los_Angeles", "2026-12-20T03:00:00Z"), /\b19\b/); assert.equal(showDay(null), ""); assert.equal(showDay("soon"), "");
});
