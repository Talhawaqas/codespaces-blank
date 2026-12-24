const vscode = require("vscode"); const assert = require("node:assert/strict"); const { execFileSync } = require("node:child_process");
const until = async (fn, what) => { for (let i = 0; i < 100; i++) { try { const r = await fn(); if (r) return r; } catch { /* not yet */ } await new Promise((r) => setTimeout(r, 200)); } throw new Error(`waited too long: ${what}`); };
exports.run = async () => {
  const cwd = process.env.INAYA_TEST_REPO; const git = (...a) => execFileSync("git", a, { cwd }).toString().trim(); const ext = await vscode.extensions.getExtension("inaya-network.inaya-code").activate(); const api = vscode.extensions.getExtension("vscode.git").exports.getAPI(1);
  await until(() => api.repositories.length, "git"); await until(() => /1 to send/.test(ext.bar()), `status bar, it says: ${ext.bar()}`); console.log("ok status bar:", ext.bar());
  await until(() => ext.items().length, "issues"); assert.equal(ext.items()[0].title, "Login is broken"); assert.equal(ext.items()[0].mine, true); console.log("ok issues are listed");
  const r = await vscode.commands.executeCommand("inayaCode.send", { yes: true }); assert.match(r.branch || JSON.stringify(r), /^changes-/); assert.equal(git("rev-parse", "HEAD"), git("rev-parse", `origin/${r.branch}`)); console.log("ok a protected branch: sent as", r.branch);
  await vscode.commands.executeCommand("inayaCode.latest"); assert.match(ext.bar(), /up to date/); console.log("ok get latest");
  const pkg = vscode.extensions.getExtension("inaya-network.inaya-code").packageJSON; assert.equal(pkg.capabilities.untrustedWorkspaces.supported, false); console.log("ok only in trusted folders");
};
