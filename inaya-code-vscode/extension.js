// Inaya Code for VS Code. Encryption, keys and signatures stay in the Inaya Code app: this only starts it and git, and shows
// what they say. It sends nothing anywhere by itself, collects nothing, and doesn't run in folders you haven't trusted.
const vscode = require("vscode"); const { execFile } = require("node:child_process"); const fs = require("node:fs"); const os = require("node:os"); const path = require("node:path");

const setting = (k) => vscode.workspace.getConfiguration("inayaCode").get(k);
const binDir = () => path.join(setting("folder") || process.env.INAYA_CODE_HOME || path.join(os.homedir(), ".inaya-code"), "bin");
/** inaya://company/project of a repository, or null. */
function place(repo) { for (const r of repo.state.remotes) { const m = String(r.fetchUrl || r.pushUrl || "").match(/^inaya:\/\/([^/]+)\/([^/]+)\/?$/); if (m) return { remote: r.name, slug: decodeURIComponent(m[1]), name: decodeURIComponent(m[2]) }; } return null; }
/** Runs the app's own command line, without a shell. */
function inaya(args) {
  let l; try { l = JSON.parse(fs.readFileSync(path.join(binDir(), "launch.json"), "utf8")); } catch { return Promise.reject(new Error("Open the Inaya Code app on this computer once, and connect it. You can get it at www.inayanetwork.com/download.")); }
  return new Promise((res, rej) => execFile(l.exe, [l.script, ...args], { env: { ...process.env, ...(l.asNode ? { ELECTRON_RUN_AS_NODE: "1" } : {}) }, windowsHide: true, timeout: 120_000, maxBuffer: 16e6 }, (e, out, err) => (e ? rej(new Error(String(err || e.message).trim().split("\n").at(-1))) : res(out))));
}
const why = (e) => { const t = `${e?.stderr || ""}\n${e?.message || e}`; return [...t.matchAll(/^inaya: (?!getting|encrypting|tidying|continuing|careful)(.+)$/gm)].at(-1)?.[1] || (/fetch first|non-fast-forward|PushRejected/.test(`${t}${e?.gitErrorCode || ""}`) && !/protected/.test(t) ? "Someone else sent changes first. Use \"Get latest\", then send again." : t.trim().split("\n").at(-1)); };

async function activate(context) {
  // git finds the app's parts in its own folder. Set for this window only; nothing on the computer changes.
  if (!String(process.env.PATH || process.env.Path).split(path.delimiter).includes(binDir())) { const k = Object.keys(process.env).find((x) => x.toUpperCase() === "PATH") || "PATH"; process.env[k] = [binDir(), process.env[k]].join(path.delimiter); } process.env.INAYA_CODE_BIN = binDir();
  const ext = vscode.extensions.getExtension("vscode.git"); const git = (ext.isActive ? ext.exports : await ext.activate()).getAPI(1); const changed = new vscode.EventEmitter(); const bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50); bar.command = "inayaCode.latest"; let list = [], project = null, at = null, shown = null; context.subscriptions.push(bar, changed);
  const mine = () => { const e = vscode.window.activeTextEditor; const r = e && git.getRepository(e.document.uri); return r && place(r) ? r : git.repositories.find(place) || null; };
  function draw() {
    const r = mine(); vscode.commands.executeCommand("setContext", "inayaCode.here", !!r); if (!r) return bar.hide(); if (shown !== r.rootUri.fsPath) { shown = r.rootUri.fsPath; refresh(); } /* git often learns the address a moment after the folder opens */ const h = r.state.HEAD; const n = r.state.workingTreeChanges.length + r.state.indexChanges.length + (r.state.untrackedChanges?.length || 0); const say = [h?.ahead ? `${h.ahead} to send` : "", h?.behind ? `${h.behind} to get` : "", n ? `${n} not saved in git yet` : ""].filter(Boolean).join(", ");
    bar.text = `$(lock) Inaya Code: ${say || (h?.upstream ? "up to date" : "not sent yet")}`; bar.tooltip = `${place(r).name} (${place(r).slug}). Press to get the latest version.`; bar.show();
  }
  async function refresh() { const r = mine(); if (r) shown = r.rootUri.fsPath; /* git gives a new object each time, so compare the folder */ draw(); if (!r) return; const p = place(r); const got = []; try { for (const type of ["reviews", "issues"]) { const o = JSON.parse(await inaya([type, p.name, "--company", p.slug, "--json"])); project = o.project; got.push(...o.items.map((x) => ({ ...x, type }))); } } catch (e) { if (!/aren't switched on/.test(e.message)) got.push({ message: e.message }); } list = got; at = Date.now(); changed.fire(); }
  const busy = (title, fn) => vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, async () => { try { return await fn(); } catch (e) { vscode.window.showErrorMessage(`Inaya Code: ${why(e)}`); return { error: why(e) }; } });
  const need = () => { const r = mine(); if (!r) throw new Error("This folder isn't an Inaya Code project."); return r; };
  const open = (x) => vscode.env.openExternal(vscode.Uri.parse(`${setting("website").replace(/\/$/, "")}/business?view=inayaCode${project ? `&project=${project}${x?.id ? `&item=${x.id}&kind=${x.type}` : ""}` : ""}`));
  const cmd = (n, fn) => context.subscriptions.push(vscode.commands.registerCommand(`inayaCode.${n}`, fn));
  cmd("refresh", refresh); cmd("open", open);
  cmd("latest", () => busy("Getting the latest version", async () => { const r = need(); await r.pull(); await refresh(); }));
  cmd("send", (o) => busy("Encrypting and sending", async () => {
    const r = need(); const p = place(r); const b = r.state.HEAD?.name; if (!b) throw new Error("Switch to a branch first."); if (!r.state.HEAD.commit) throw new Error("Save (commit) your changes in git first.");
    try { await r.push(p.remote, b, true); } catch (e) {
      if (!/this branch is protected/.test(`${e.stderr || ""}${e.message}`)) throw e; const yes = `Send as a new branch`; if (!o?.yes && (await vscode.window.showInformationMessage(`"${b}" is protected: it only changes through a review.`, { modal: true, detail: "Your changes can go out on a branch of their own. Then open a review for it on the website." }, yes)) !== yes) return { stopped: true };
      const names = new Set((await r.getBranches({ remote: true })).map((x) => x.name).concat((await r.getBranches({ remote: false })).map((x) => x.name))); const day = new Date().toISOString().slice(0, 10); let name; for (let n = 1; !name || names.has(name) || names.has(`${p.remote}/${name}`); n++) name = `changes-${day}${n > 1 ? `-${n}` : ""}`;
      await r.createBranch(name, true); await r.push(p.remote, name, true); await refresh(); if (!o?.yes) vscode.window.showInformationMessage(`Sent as "${name}".`, "Open a review").then((x) => x && open({})); return { branch: name };
    } await refresh(); return { branch: b };
  }));
  const view = { onDidChangeTreeData: changed.event, getChildren: () => list, getTreeItem: (x) => { if (x.message) { const t = new vscode.TreeItem(x.message); t.iconPath = new vscode.ThemeIcon("info"); return t; } const t = new vscode.TreeItem(`#${x.n} ${x.title}`); t.description = [x.state === "draft" && "draft", x.mine && "for you", x.into && `into ${x.into}`].filter(Boolean).join(", "); t.iconPath = new vscode.ThemeIcon(x.type === "reviews" ? "git-pull-request" : "issues"); t.command = { command: "inayaCode.open", title: "Open", arguments: [x] }; return t; } };
  const tree = vscode.window.createTreeView("inayaCode.items", { treeDataProvider: view }); context.subscriptions.push(tree, tree.onDidChangeVisibility((e) => { if (e.visible && (!at || Date.now() - at > 60_000)) refresh(); }), vscode.window.onDidChangeActiveTextEditor(draw));
  const watch = (r) => context.subscriptions.push(r.state.onDidChange(draw)); git.repositories.forEach(watch); context.subscriptions.push(git.onDidOpenRepository((r) => { watch(r); refresh(); })); await refresh();
  return { items: () => list, bar: () => bar.text, refresh }; // for the test
}
module.exports = { activate, deactivate() {}, place, why };
