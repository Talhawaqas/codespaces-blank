// desktop/main.mjs -- Inaya Migration Agent desktop app (Windows, macOS,
// Linux). The window is plain HTML; every cloud call runs here, in the
// main process, through the same engine as the command-line tool. Keys
// typed into the window stay in this process's memory for the run.
import { app, BrowserWindow, ipcMain, shell, Menu } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { startRun, testConnection, DEFAULT_ENDPOINT } from "./runner.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = () => path.join(app.getPath("userData"), "migrations");
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
// Only these fields are remembered between launches -- never a key.
const REMEMBER = ["provider", "sourceBucket", "sourcePrefix", "awsRegion", "azureAccount", "destEndpoint", "destBucket", "destAccessKeyId"];

let win;
let running = null; // { controller }

// Test hook for the automated UI test only: swaps the clouds for in-memory
// fakes. The fakes file is not shipped in the installers.
const fakes = process.env.INAYA_MIGRATE_FAKE ? await import("./test-fakes.mjs") : null;

function createWindow() {
  win = new BrowserWindow({
    width: 980,
    height: 820,
    minWidth: 760,
    minHeight: 600,
    title: "Inaya Migration Agent",
    backgroundColor: "#0b1020",
    icon: path.join(here, "build", "icon.png"),
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(here, "index.html"));
  // Links open in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("close", (e) => {
    if (!running) return;
    e.preventDefault();
    win.webContents.send("event", { type: "close-blocked" });
  });
}

const send = (ev) => win && !win.isDestroyed() && win.webContents.send("event", ev);

ipcMain.handle("info", async () => {
  let saved = {};
  try {
    saved = JSON.parse(await readFile(settingsFile(), "utf8"));
  } catch {}
  return { version: app.getVersion(), defaultEndpoint: DEFAULT_ENDPOINT, saved, dataDir: dataDir(), platform: process.platform };
});

async function remember(form) {
  const keep = Object.fromEntries(REMEMBER.filter((k) => form[k]).map((k) => [k, String(form[k])]));
  await mkdir(path.dirname(settingsFile()), { recursive: true });
  await writeFile(settingsFile(), JSON.stringify(keep, null, 2));
}

ipcMain.handle("test", async (_e, form) => {
  try {
    return await testConnection(form, fakes ? fakes.pair(form) : undefined);
  } catch (e) {
    return { error: e.message };
  }
});

ipcMain.handle("start", async (_e, { form, dryRun }) => {
  if (running) return { error: "A move is already running." };
  const controller = new AbortController();
  running = { controller };
  // Counted here and returned with the reply: progress messages to the
  // window can arrive after the reply, so the window must not count them.
  const counts = { ok: 0, fail: 0, skip: 0, listed: 0, bytesListed: null };
  const tally = (ev) => {
    if (ev.type === "migrated") counts.ok++;
    else if (ev.type === "failed") counts.fail++;
    else if (ev.type === "skip") counts.skip++;
    else if (ev.type === "scanned") Object.assign(counts, { listed: ev.totalObjects, bytesListed: ev.totalBytes });
    send(ev);
  };
  try {
    await remember(form);
    const summary = await startRun(form, {
      dir: dataDir(),
      dryRun: !!dryRun,
      signal: controller.signal,
      onEvent: tally,
      report: !fakes,
      ...(fakes ? fakes.pair(form) : {}),
    });
    return { summary, counts };
  } catch (e) {
    return { error: e.message };
  } finally {
    running = null;
  }
});

ipcMain.handle("stop", () => {
  running?.controller.abort();
  return { ok: true };
});

ipcMain.handle("open-folder", () => shell.openPath(dataDir()));

app.whenReady().then(() => {
  if (process.platform !== "darwin") Menu.setApplicationMenu(null);
  createWindow();
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on("window-all-closed", () => app.quit());
