const $ = (id) => document.getElementById(id); const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(Boolean)); return e; };
let slug = null, chosen = null, companies = [], working = false;
function tell(text, kind = "") { const m = $("message"); m.hidden = !text; m.textContent = text || ""; m.className = `message ${kind}`; if (text) m.scrollIntoView({ block: "nearest" }); }
async function act(label, name, args, after) {
  if (working) return; working = true; document.querySelectorAll("button").forEach((b) => { b.disabled = true; }); tell(label);
  try { const r = await window.inaya.do(name, args); if (r.error) { tell(r.error, "bad"); if (r.code === "NO_GIT") $("noGit").hidden = false; return null; } tell(""); return after ? await after(r.ok) : r.ok; }
  finally { working = false; document.querySelectorAll("button").forEach((b) => { b.disabled = false; }); }
}
const size = (n) => (n >= 1024 ** 4 ? `${Number((n / 1024 ** 4).toFixed(1))} TB` : n >= 1024 ** 3 ? `${Number((n / 1024 ** 3).toFixed(1))} GB` : `${Math.ceil(n / 1024 ** 2)} MB`); const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
async function show() {
  const i = (await window.inaya.do("info")).ok; companies = i.companies; $("version").textContent = `v${i.version}`; $("noGit").hidden = i.tools.git; if (!companies.some((c) => c.slug === slug)) slug = companies[0]?.slug || null;
  $("connect").hidden = !!slug; $("projectsCard").hidden = $("more").hidden = !slug; $("cancelConnect").hidden = true; const s = $("companies"); s.hidden = companies.length < 2; s.replaceChildren(...companies.map((c) => el("option", { value: c.slug, textContent: c.name, selected: c.slug === slug }))); if (slug) { const now = companies.find((c) => c.slug === slug); $("companyName").textContent = now.name; $("kept").textContent = now.kept === "system" ? "Your keys are locked with this computer's key store." : now.kept === "passphrase" ? "Your keys are locked with a passphrase." : "This computer has no key store Inaya Code can use, so your keys are in a file that only your user can read."; await refresh(); }
}
const refresh = () => act("Opening your projects...", "overview", { slug }, draw);
function draw(o) {
  $("storage").textContent = `Encrypted storage: ${size(o.storage.usedBytes)} of ${size(o.storage.limitBytes)} used`; $("storageBar").value = (100 * o.storage.usedBytes) / o.storage.limitBytes; $("addBox").hidden = $("importBox").hidden = !o.canManage;
  $("projects").replaceChildren(...(o.projects.length ? o.projects.map(project) : [el("p", { className: "muted", textContent: o.canManage ? "No projects yet. Add a folder below to start." : "No projects yet." })]));
}
function project(p) {
  const box = el("div", { className: "project" }, el("div", { className: "row" }, el("div", {}, el("h3", { textContent: p.name + (p.archived ? " (archived, read only)" : "") }), p.description && el("p", { className: "muted small", textContent: p.description }), el("p", { className: "muted small", textContent: p.savedAt ? `Last saved ${new Date(p.savedAt).toLocaleString()}` : "Nothing saved yet" })), !p.damaged && el("button", { className: p.here.length ? "secondary" : "", textContent: p.here.length ? "Get another copy" : "Get on this computer", onclick: () => act(`Getting "${p.name}" and opening it on this computer...`, "getProject", { slug, name: p.name }, async (r) => { if (r) { await redraw(); tell(`"${p.name}" is ready in ${r.folder}`, "good"); } }) })));
  for (const h of p.here) {
    const note = el("input", { placeholder: "What did you change? (optional)", ariaLabel: `What did you change in ${p.name}`, maxLength: 200 }); const conflict = h.conflicts > 0; const info = conflict ? `${plural(h.conflicts, "file")} changed by two people. Open them, choose what to keep, then send.` : h.changed || h.unsent ? `${h.changed ? `${plural(h.changed, "changed file")} ` : ""}${h.unsent ? "Changes waiting to be sent" : ""}`.trim() : "Up to date with what you last sent";
    box.append(el("div", { className: "here" }, el("p", { className: "small ellipsis", textContent: h.folder, title: h.folder }), el("p", { className: `small ${conflict ? "warn" : "muted"}`, textContent: `${h.branch ? `Branch ${h.branch}. ` : ""}${info}` }), el("div", { className: "buttons" }, el("button", { className: "secondary", textContent: "Open folder", onclick: () => window.inaya.do("open", { folder: h.folder }) }), el("button", { className: "secondary", textContent: "Get latest", onclick: () => act("Getting the latest changes...", "latest", { slug, folder: h.folder }, async (r) => { await redraw(); tell(r.conflicts ? "Some files were changed by two people in the same place. Open them, choose what to keep, then send." : "You have the latest version.", r.conflicts ? "warn" : "good"); }) }), !p.archived && note, !p.archived && el("button", { textContent: "Save and send", onclick: () => act("Encrypting and sending your changes...", "send", { slug, folder: h.folder, message: note.value }, async (r) => { await redraw(); tell(r.review ? `Sent. "${r.review.into}" is protected, so your changes went out as the branch "${r.review.branch}". Open a review for it on the website. Once it is merged, press Get latest.` : "Sent. Your team can get it now.", "good"); }) }))));
  }
  return box;
}
async function redraw() { const r = await window.inaya.do("overview", { slug }); if (r.ok) draw(r.ok); }
$("refresh").onclick = refresh; $("companies").onchange = (e) => { slug = e.target.value; show(); };
$("chooseBackup").onclick = async () => { const r = await window.inaya.do("chooseBackup"); if (r.ok) $("backupName").textContent = r.ok; };
$("doConnect").onclick = () => act("Opening your backup and connecting...", "connect", { token: $("token").value, password: $("password").value }, async (r) => { $("token").value = $("password").value = ""; slug = r.slug; working = false; await show(); tell(`Connected to ${r.name}.`, "good"); });
$("another").onclick = () => { $("connect").hidden = false; $("cancelConnect").hidden = false; $("connect").scrollIntoView(); }; $("cancelConnect").onclick = () => { $("connect").hidden = true; };
$("chooseFolder").onclick = async () => { const r = await window.inaya.do("chooseFolder"); if (!r.ok) return; chosen = r.ok.folder; $("newName").value = r.ok.name; $("newName").hidden = $("addFolder").hidden = false; $("newName").focus(); };
// Bringing in a project: the window asks every second how far it is, and one button stops it.
async function bring(label, name, args, after) {
  const stop = $("importStop"); stop.hidden = false; let last = ""; const t = setInterval(async () => { const r = await window.inaya.do("importState"); if (working && r.ok?.text && r.ok.text !== last) tell(`${last = r.ok.text}...`); }, 1000);
  try { const p = act(label, name, args, after); stop.disabled = false; return await p; } finally { clearInterval(t); stop.hidden = true; }
}
$("importStop").onclick = () => window.inaya.do("importStop");
$("importFrom").oninput = () => { $("importReady").hidden = true; };
$("importFolder").onclick = () => act("", "importFolder", {}, (f) => { if (f) { $("importFrom").value = f; $("importReady").hidden = true; } });
$("importCheck").onclick = () => { $("importReady").hidden = true; return bring("Looking at the project...", "importCheck", { slug, from: $("importFrom").value, token: $("importToken").value, user: $("importUser").value.trim() }, (p) => { $("importText").textContent = p.text; $("importName").value = p.name; $("importName").disabled = p.started; $("importReady").hidden = !(p.fits && p.canCreate); if ($("importReady").hidden) tell(p.canCreate ? p.text : "Only the owner or an admin can create a project.", "warn"); }); };
$("importRun").onclick = () => bring("Encrypting and sending...", "importRun", { name: $("importName").value.trim() }, async (r) => { $("importReady").hidden = true; $("importToken").value = $("importFrom").value = ""; await redraw(); tell(r.text, "good"); });
$("addFolder").onclick = () => act("Encrypting and sending the project. A big project can take a while...", "addFolder", { slug, folder: chosen, name: $("newName").value.trim() }, async () => { $("newName").hidden = $("addFolder").hidden = true; await redraw(); tell("Added. It is encrypted and your team can get it now.", "good"); });
$("terminal").onclick = () => act("Setting up...", "terminal", {}, () => tell("Done. Close and open your terminal or code editor again. Git now works with addresses that start with inaya://", "good"));
let sure = 0; $("forget").onclick = () => { if (Date.now() - sure > 4000) { sure = Date.now(); $("forget").textContent = "Sure? Press again"; setTimeout(() => { $("forget").textContent = "Disconnect this computer"; }, 4000); return; } act("Removing your keys...", "forget", { slug }, async () => { slug = null; working = false; await show(); tell("Your keys were removed from this computer.", "good"); }); };
window.inaya.onBusy(() => tell("Please wait until this finishes, then close the window.", "warn"));
show();
// A newer app: offered, never installed by itself. The file is checked before it is shown.
window.inaya.do("update", {}).then(({ ok }) => { if (!ok) return; $("update").hidden = false; $("updateText").textContent = `Version ${ok.version} of this app is ready.`; }).catch(() => {});
$("getUpdate").onclick = async () => { $("getUpdate").disabled = true; $("updateText").textContent = "Getting and checking the new version..."; const { ok, error } = await window.inaya.do("getUpdate", {}); $("updateText").textContent = ok ? `Version ${ok.version} is in your Downloads folder, checked. Close this app and open that file to install it.` : error; $("getUpdate").hidden = !!ok; $("getUpdate").disabled = false; };
