// Drives the real desktop window with Playwright, against in-memory fake
// clouds (INAYA_MIGRATE_FAKE=1). Run: xvfb-run node desktop/ui-test.mjs
import { createRequire } from "node:module";
// require() so a globally installed Playwright (NODE_PATH) is found too.
const { _electron: electron } = createRequire(import.meta.url)("playwright");
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const shots = process.env.SHOTS || os.tmpdir();
const userData = await mkdtemp(path.join(os.tmpdir(), "inaya-ui-"));
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)("electron"),
  args: [".", `--user-data-dir=${userData}`, ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
  env: { ...process.env, INAYA_MIGRATE_FAKE: "1" },
});
try {
  const win = await app.firstWindow();
  win.on("console", (m) => console.log("renderer:", m.text()));
  app.process().stderr.on("data", (d) => console.log("main:", String(d).trim()));
  await win.setViewportSize({ width: 980, height: 1180 });
  await win.waitForSelector("#version:not(:empty)");

  // Missing fields are named, not silently ignored.
  await win.click("#btnStart");
  assert.match(await win.textContent("#message"), /Please fill in: Bucket name/);

  // Provider switch shows the right fields.
  await win.click("label.tile:has(input[value=azure])");
  assert.equal(await win.isVisible("#azureAccount"), true);
  assert.equal(await win.isVisible("#awsAccessKeyId"), false, "other providers' fields are hidden");
  assert.equal(await win.textContent("#bucketLabel"), "Container name");
  await win.click("label.tile:has(input[value=aws])");

  assert.equal(await win.isVisible("#azureAccount"), false);
  await win.fill("#sourceBucket", "acme-archive");
  await win.fill("#awsAccessKeyId", "AKIAEXAMPLE");
  await win.fill("#awsSecretAccessKey", "not-a-real-secret");
  await win.fill("#destBucket", "acme");
  await win.fill("#destAccessKeyId", "INAYAEXAMPLE");
  await win.fill("#destSecretAccessKey", "not-a-real-secret-either");
  await win.screenshot({ path: path.join(shots, "ui-1-form.png") });

  await win.click("#btnTest");
  await win.waitForFunction(() => /connected/.test(document.querySelector("#message").textContent));
  assert.match(await win.textContent("#message"), /Current storage: connected\nInaya: connected/);

  await win.click("#btnDry");
  await win.waitForSelector("#result:not([hidden])");
  assert.match(await win.textContent("#result"), /Try run finished: 4 file\(s\), 16\.\d MB found, 0 already in Inaya\. Nothing was copied/);

  await win.click("#btnStart");
  await win.waitForFunction(() => parseFloat(document.querySelector("#pct").textContent) > 20);
  await win.screenshot({ path: path.join(shots, "ui-2-progress.png") });
  assert.equal(await win.isVisible("#btnStop"), true);
  assert.equal(await win.isDisabled("#btnStart"), true);
  await win.waitForSelector("#result:not([hidden])", { timeout: 60000 });
  const done = await win.textContent("#result");
  assert.match(done, /Done\. 4 file\(s\) copied and checked/);
  assert.equal(await win.textContent("#pct"), "100%");
  assert.match(await win.textContent("#log"), /trying again\s+backups\/archive-2024\.zip/);
  await win.click("#logBox summary");
  await win.screenshot({ path: path.join(shots, "ui-3-done.png") });

  // Same details again: everything is recognised as already moved.
  await win.click("#btnStart");
  await win.waitForFunction(() => /already in Inaya/.test(document.querySelector("#result").textContent) && !document.querySelector("#btnStart").disabled);
  assert.match(await win.textContent("#result"), /0 file\(s\) copied and checked, 4 were already in Inaya/);

  // Secrets are not remembered; non-secret fields are.
  const settings = await readFile(path.join(userData, "settings.json"), "utf8");
  assert.ok(!/not-a-real-secret/.test(settings), "no secret saved");
  assert.match(settings, /acme-archive/);
  console.log("desktop UI test: all checks passed");
} finally {
  await app.close();
  await rm(userData, { recursive: true, force: true });
}
