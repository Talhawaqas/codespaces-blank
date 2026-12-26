// desktop/main.mjs -- Inaya Code desktop app (Windows, macOS, Linux). The window is plain HTML with no network access of
// its own; every action runs here through ops.mjs. Keys stay in this user's ~/.inaya-code folder.
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as ops from "./ops.mjs";
import * as ai from "../src/aiDesk.js";
import { readFileSync, writeFileSync } from "node:fs";
import { check, download } from "../src/updates.js";

const here = path.dirname(fileURLToPath(import.meta.url)); let win; let busy = 0; const known = new Set(); // folders the window may act on: only ones this process offered
if (!app.requestSingleInstanceLock()) app.quit(); app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

function createWindow() {
  win = new BrowserWindow({ width: 980, height: 820, minWidth: 720, minHeight: 560, title: "Inaya Code", backgroundColor: "#0b1020", icon: path.join(here, "build", "icon.png"), webPreferences: { preload: path.join(here, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  win.loadFile(path.join(here, "index.html")); win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: "deny" }; }); win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("close", (e) => { if (busy) { e.preventDefault(); win.webContents.send("busy"); } });
}
const pick = async (options, fake) => (process.env[fake] ? process.env[fake] : (await dialog.showOpenDialog(win, options)).filePaths[0]);
const folder = (f) => { if (!known.has(f)) throw new Error("Unknown folder."); return f; };
const actions = {
  /** Asked at start, at most once a day. Sends nothing about this computer or company; a failed check is never shown as an error at start. */
  update: async ({ now }) => {
    const f = path.join(app.getPath("userData"), "updates.json"); let was = {}; try { was = JSON.parse(readFileSync(f, "utf8")); } catch { /* first time */ } if (!now && Date.now() - (was.at || 0) < 86400_000) return offer = was.update && was.for === app.getVersion() ? was.update : null;
    const r = await check({ current: app.getVersion(), state: { n: was.n } }); if (r.off) return null; writeFileSync(f, JSON.stringify({ n: r.state.n, at: Date.now(), for: app.getVersion(), update: r.update })); return offer = r.update;
  },
  getUpdate: async () => { if (!offer) throw new Error("There is no newer version."); const file = await download({ file: offer.file, folder: app.getPath("downloads") }); shell.showItemInFolder(file); return { file, version: offer.version }; },
  info: async () => ({ version: app.getVersion(), platform: process.platform, companies: ops.list(), tools: await ops.tools() }),
  chooseBackup: async () => { const f = await pick({ title: "Choose your backup file", properties: ["openFile"], filters: [{ name: "Inaya backup", extensions: ["inayakey"] }, { name: "All files", extensions: ["*"] }] }, "INAYA_TEST_BACKUP"); backup = f || backup; return f ? path.basename(f) : null; },
  connect: ({ token, password }) => { if (!backup) throw new Error("Choose your backup file first."); return ops.connectHere({ token, password, file: backup, server: process.env.INAYA_CODE_SERVER }); },
  overview: async ({ slug }) => { const o = await ops.overview(slug); for (const p of o.projects) for (const h of p.here) known.add(h.folder); return o; },
  getProject: async ({ slug, name }) => { const into = await pick({ title: `Where should "${name}" go?`, buttonLabel: "Put it here", properties: ["openDirectory", "createDirectory"] }, "INAYA_TEST_INTO"); return into ? ops.getProject({ slug, name, into }) : null; },
  chooseFolder: async () => { const f = await pick({ title: "Choose the folder with your code", properties: ["openDirectory"] }, "INAYA_TEST_FOLDER"); if (!f) return null; known.add(f); return { folder: f, name: path.basename(f).normalize("NFC").replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[^\p{L}\p{N}]+/u, "").slice(0, 63) }; },
  addFolder: ({ slug, folder: f, name }) => ops.addFolder({ slug, folder: folder(f), name }),
  send: ({ slug, folder: f, message }) => ops.send({ slug, folder: folder(f), message }), latest: ({ slug, folder: f }) => ops.latest({ slug, folder: folder(f) }),
  importFolder: async () => { const f = await pick({ title: "Choose the project folder", properties: ["openDirectory"] }, "INAYA_TEST_FOLDER"); return f || null; },
  importCheck: (a) => ops.importCheck(a), importRun: (a) => ops.importRun(a), importState: () => ops.importState(), importStop: () => ops.importStop(),
  // Inaya Code AI (src/aiDesk.js). `folder` is always one this process offered.
  aiStart: ({ folder: f }) => ai.aiStart(folder(f)), aiPrepare: (a) => ai.prepare({ ...a, folder: folder(a.folder) }), aiSend: (a) => ai.sendQuestion(a), aiApply: (a) => ai.applyChanges(a), aiUndo: (a) => ai.undoChanges(a),
  aiModels: (a) => ai.modelsOf(a), aiSaveOwn: (a) => ai.saveOwnAi(a), aiForgetOwn: () => ai.forgetOwnAi(), aiLog: () => ai.aiLog().slice(-100).reverse(), aiShare: (a) => ai.share({ ...a, folder: folder(a.folder) }), aiUnshare: ({ folder: f }) => ai.stopSharing({ folder: folder(f) }),
  aiSuggestion: ({ folder: f, id }) => ai.openSuggestion({ folder: folder(f), id }), aiDrop: ({ folder: f, id }) => ai.dropSuggestion({ folder: folder(f), id }), copy: ({ text }) => clipboard.writeText(String(text)),
  open: ({ folder: f }) => shell.openPath(folder(f)), terminal: () => ops.terminal(), forget: ({ slug }) => ops.forget(slug),
}; let backup = null, offer = null;
ipcMain.handle("do", async (_e, name, args) => { if (!Object.hasOwn(actions, name)) return { error: "Unknown action." }; const work = ["send", "latest", "getProject", "addFolder", "importRun", "aiSend", "aiApply"].includes(name); if (work) busy++; try { return { ok: await actions[name](args || {}) }; } catch (e) { return { error: e.message, code: e.code }; } finally { if (work) busy--; } });

app.whenReady().then(() => { if (process.platform !== "darwin") Menu.setApplicationMenu(null); ops.installLaunchers({ asNode: true, version: app.getVersion() }); createWindow(); app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow()); });
app.on("window-all-closed", () => app.quit());
