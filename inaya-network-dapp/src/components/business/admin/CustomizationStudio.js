"use client";

// src/components/business/admin/CustomizationStudio.js -- Settings > Customization Studio (owner/admin).
// Brand identity (name, colours, logos, font, text size, mode, density, "Powered by" line), workspace (hidden modules,
// module names), terminology, branch kits; draft -> preview -> publish, version history with rollback, reset, export/import.
// Everything is validated on the server (src/lib/customization/studio.js); this screen never renders customer text as HTML.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useWorkspaceBrand, brandCss } from "../../../lib/customization/client";
import { CustomFieldsEditor } from "../CustomFields";

const muted = "text-[var(--inaya-text-muted)]";
const field = "w-full bg-[var(--inaya-input)] border border-[var(--inaya-overlay-15)] rounded-lg px-2.5 py-2 text-[13px] text-[var(--inaya-text-primary)] min-h-[40px]";
const btn = "min-h-[40px] text-[12px] font-bold bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] px-3 py-2 rounded-lg text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)] disabled:opacity-40";
const primaryBtn = "min-h-[40px] text-[12px] font-bold px-3 py-2 rounded-lg bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)] disabled:opacity-40";
const label = `block text-[11px] font-bold uppercase tracking-wide mb-1 ${muted}`;
const TERM_LABELS = { customer: "Customer", supplier: "Supplier", product: "Product", employee: "Employee", order: "Order", branch: "Branch", invoice: "Invoice" };
const WIDGET_LABELS = { kpis: "Key numbers", pendingApprovals: "Waiting for approval", recentDocuments: "Recent documents", tasks: "Tasks", salesToday: "Sales today", lowStock: "Low stock", cashPosition: "Money owed to you", teamActivity: "Team activity", calendar: "Today's appointments" };
const j = async (path, opts = {}) => { const r = await fetch(path, { credentials: "include", headers: { "Content-Type": "application/json" }, ...opts }); const d = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(d.error || `Request failed (${r.status})`); e.code = d.code; throw e; } return d; };
const readFile = (file, as = "dataUrl") => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(new Error("Could not read that file.")); if (as === "text") fr.readAsText(file); else fr.readAsDataURL(file); });
const blank = () => ({ schemaVersion: 1, brand: { displayName: "", primary: "", secondary: "", accent: "", logoLight: null, logoDark: null, icon: null, font: "system", typeScale: "standard", mode: "system", density: "comfortable", poweredBy: true }, workspace: { hiddenModules: [], moduleLabels: {}, dashboardWidgets: ["kpis", "pendingApprovals", "recentDocuments", "tasks"] }, terminology: {}, ai: { tone: "standard", notes: "" } });
const merge = (c) => { const b = blank(); if (!c) return b; return { ...b, ...c, brand: { ...b.brand, ...c.brand }, workspace: { ...b.workspace, ...c.workspace }, terminology: { ...(c.terminology || {}) }, ai: { ...b.ai, ...(c.ai || {}) } }; };

function Color({ id, name, value, onChange }) {
  return (
    <div>
      <label htmlFor={id} className={label}>{name}</label>
      <div className="flex items-center gap-2">
        <input type="color" aria-label={`${name} picker`} value={value || "#0b6e75"} onChange={(e) => onChange(e.target.value)} className="w-10 h-10 rounded border border-[var(--inaya-overlay-15)] bg-transparent shrink-0" />
        <input id={id} className={field} placeholder="#0b6e75" value={value || ""} onChange={(e) => onChange(e.target.value.trim())} maxLength={7} />
        {value && <button type="button" className={btn} onClick={() => onChange("")}>Clear</button>}
      </div>
    </div>
  );
}

export default function CustomizationStudio({ orgId, onPublished, onNavigate = null }) {
  const [st, setSt] = useState(null); const [cfg, setCfg] = useState(blank()); const [rev, setRev] = useState(0);
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [warn, setWarn] = useState([]); const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false); const [previewKey, setPreviewKey] = useState(0); const [tab, setTab] = useState("brand");
  const [branches, setBranches] = useState([]); const [note, setNote] = useState("");
  const load = useCallback(async () => {
    setErr("");
    try {
      const s = await j(`/api/orgs/customization?orgId=${orgId}`);
      setSt(s); setCfg(merge(s.draft?.config || s.published?.config)); setRev(s.draft?.rev || 0); setDirty(false);
      if (s.entitlements?.branchBranding) j(`/api/orgs/inventory/warehouses?orgId=${orgId}`).then((d) => setBranches(d.warehouses || [])).catch(() => setBranches([]));
    } catch (e) { setErr(e.message); }
  }, [orgId]);
  useEffect(() => { load(); }, [load]);
  // Refreshes the image list only: unsaved edits on screen are kept.
  const refreshAssets = useCallback(async () => { try { const s = await j(`/api/orgs/customization?orgId=${orgId}`); setSt((o) => ({ ...o, assets: s.assets, branches: s.branches })); } catch { /* keep what we have */ } }, [orgId]);
  const preview = useWorkspaceBrand(st?.draft ? orgId : null, { preview: true, reloadKey: previewKey });
  const assetUrl = useMemo(() => Object.fromEntries((st?.assets || []).map((a) => [a.ref, a.dataUrl])), [st]);

  const set = (path, v) => { setDirty(true); setCfg((c) => { const n = structuredClone(c); const [a, b] = path; n[a][b] = v; return n; }); };
  const toPayload = (c) => ({ ...c, brand: Object.fromEntries(Object.entries(c.brand).map(([k, v]) => [k, v === "" ? null : v])) });
  const run = async (fn, ok) => { setBusy(true); setErr(""); setMsg(""); try { const r = await fn(); if (ok) setMsg(ok); return r; } catch (e) { setErr(e.code === "CONFLICT" ? `${e.message}` : e.message); return null; } finally { setBusy(false); } };

  const saveDraft = () => run(async () => {
    const r = await j("/api/orgs/customization", { method: "POST", body: JSON.stringify({ orgId, action: "saveDraft", config: toPayload(cfg), rev }) });
    setRev(r.draft.rev); setWarn(r.warnings || []); setDirty(false); setPreviewKey((k) => k + 1);
    setSt((s) => ({ ...s, draft: r.draft }));
  }, "Draft saved. The preview below shows it; members still see the published version.");
  const publish = () => run(async () => {
    if (dirty) { setErr("Save the draft and check the preview before publishing."); return; }
    const r = await j("/api/orgs/customization", { method: "POST", body: JSON.stringify({ orgId, action: "publish", rev, note }) });
    setNote(""); await load(); onPublished?.(); return r;
  }, "Published. Everyone in your company sees it the next time a page loads.");
  const discard = () => window.confirm("Throw away the draft?") && run(async () => { await j("/api/orgs/customization", { method: "POST", body: JSON.stringify({ orgId, action: "discard" }) }); await load(); }, "Draft discarded.");
  const reset = () => window.confirm("Publish Inaya's default look as a new version? Earlier versions stay in the history.") && run(async () => { await j("/api/orgs/customization", { method: "POST", body: JSON.stringify({ orgId, action: "reset" }) }); await load(); onPublished?.(); }, "Reset to Inaya's defaults.");
  const rollback = (v) => window.confirm(`Publish version ${v} again?`) && run(async () => { await j("/api/orgs/customization", { method: "POST", body: JSON.stringify({ orgId, action: "rollback", version: v }) }); await load(); onPublished?.(); }, `Version ${v} is live again.`);
  const upload = (key, kind) => async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; await run(async () => { const { ref } = await j("/api/orgs/customization", { method: "POST", body: JSON.stringify({ orgId, action: "upload", kind, dataUrl: await readFile(f) }) }); await refreshAssets(); set(["brand", key], ref); }, "Image uploaded. Save the draft to use it."); };
  const exportFile = () => run(async () => { const d = await j(`/api/orgs/customization?orgId=${orgId}&view=export&which=${st?.draft ? "draft" : "published"}`); const url = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" })); const a = document.createElement("a"); a.href = url; a.download = "inaya-customization.json"; a.click(); URL.revokeObjectURL(url); }, "Downloaded.");
  const importFile = async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; await run(async () => { let bundle; try { bundle = JSON.parse(await readFile(f, "text")); } catch { throw new Error("That file is not valid JSON."); } await j("/api/orgs/customization", { method: "POST", body: JSON.stringify({ orgId, action: "import", bundle, rev }) }); await load(); setPreviewKey((k) => k + 1); }, "Imported as a draft. Check the preview, then publish."); };
  const saveBranch = (id, kit) => run(async () => { await j("/api/orgs/customization", { method: "POST", body: JSON.stringify({ orgId, action: "branch", branchId: id, kit }) }); await load(); onPublished?.(); }, kit ? "Branch kit saved." : "Branch uses the company kit again.");

  if (!st && !err) return <div className="bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] rounded-xl p-4"><p className={`text-[13px] ${muted}`}>Loading Customization Studio…</p></div>;
  const img = (ref) => (ref ? assetUrl[ref] : null);
  const groups = (st?.allowlists?.modules || []).reduce((m, x) => { (m[x.group] = m[x.group] || []).push(x); return m; }, {});
  const hidden = new Set(cfg.workspace.hiddenModules);

  return (
    <section aria-labelledby="studio-h" className="bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] rounded-xl p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="studio-h" className="text-base font-bold">Customization Studio</h2>
          <p className={`text-[13px] ${muted}`}>Your business, your brand, inside Inaya. Changes are a draft until you publish. Live version: {st?.published ? `v${st.published.version}` : "Inaya defaults"}{st?.draft ? " · draft open" : ""}.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={btn} onClick={exportFile} disabled={busy}>Export</button>
          <label className={`${btn} cursor-pointer inline-flex items-center`}>Import<input type="file" accept="application/json,.json" className="sr-only" onChange={importFile} /></label>
          <button className={btn} onClick={reset} disabled={busy}>Reset to Inaya</button>
        </div>
      </div>
      {err && <p className="text-[var(--inaya-danger)] text-[13px]" role="alert">{err}</p>}
      {msg && <p className="text-[var(--inaya-success)] text-[13px]" role="status">{msg}</p>}
      {warn.map((w) => <p key={w} className="text-[var(--inaya-warning)] text-[13px]">{w}</p>)}

      <div role="tablist" aria-label="Studio sections" className="flex flex-wrap gap-1 border-b border-[var(--inaya-overlay-10)]">
        {[["brand", "Brand identity"], ["workspace", "Workspace"], ["words", "Words"], ["fields", "Fields"], ["ai", "AI & workflows"], ["branches", "Branches"], ["history", "History"]].map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`min-h-[40px] px-3 text-[13px] font-semibold border-b-2 -mb-px ${tab === k ? "border-[var(--inaya-accent)] text-[var(--inaya-text-primary)]" : `border-transparent ${muted}`}`}>{l}</button>
        ))}
      </div>

      {tab === "brand" && (
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="studio-name" className={label}>Company display name</label>
            <input id="studio-name" className={field} maxLength={60} value={cfg.brand.displayName || ""} onChange={(e) => set(["brand", "displayName"], e.target.value)} placeholder="Shown in the menu (your legal name on documents is unchanged)" />
          </div>
          <div>
            <label htmlFor="studio-font" className={label}>Font</label>
            <select id="studio-font" className={field} value={cfg.brand.font} onChange={(e) => set(["brand", "font"], e.target.value)}>{(st?.allowlists?.fonts || []).map((f) => <option key={f} value={f}>{f[0].toUpperCase() + f.slice(1)}</option>)}</select>
          </div>
          <Color id="studio-primary" name="Primary colour" value={cfg.brand.primary} onChange={(v) => set(["brand", "primary"], v)} />
          <Color id="studio-accent" name="Accent colour (buttons, links)" value={cfg.brand.accent} onChange={(v) => set(["brand", "accent"], v)} />
          <Color id="studio-secondary" name="Secondary colour" value={cfg.brand.secondary} onChange={(v) => set(["brand", "secondary"], v)} />
          {[["logoLight", "Logo (for light backgrounds)", "logo"], ["logoDark", "Logo (for dark backgrounds)", "logo"], ["icon", "Icon (square)", "icon"]].map(([k, l, kind]) => (
            <div key={k}>
              <span className={label}>{l}</span>
              <div className="flex flex-wrap items-center gap-2">
                {img(cfg.brand[k]) ? <img src={img(cfg.brand[k])} alt={`Current ${l.toLowerCase()}`} className="h-10 max-w-[8rem] object-contain rounded bg-[var(--inaya-overlay-10)] p-1" /> : <span className={`text-[13px] ${muted}`}>{cfg.brand[k] ? "Uploaded" : "None"}</span>}
                <label className={`${btn} cursor-pointer inline-flex items-center`}>Choose…<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={upload(k, kind)} /></label>
                {cfg.brand[k] && <button type="button" className={btn} onClick={() => set(["brand", k], null)}>Remove</button>}
              </div>
            </div>
          ))}
          <div className="grid grid-cols-3 gap-2 md:col-span-2">
            {[["mode", "Default look", { system: "Follow device", light: "Light", dark: "Dark" }], ["density", "Spacing", { comfortable: "Comfortable", compact: "Compact" }], ["typeScale", "Text size", { standard: "Standard", large: "Large" }]].map(([k, l, opts]) => (
              <div key={k}><label htmlFor={`studio-${k}`} className={label}>{l}</label><select id={`studio-${k}`} className={field} value={cfg.brand[k]} onChange={(e) => set(["brand", k], e.target.value)}>{Object.entries(opts).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></div>
            ))}
          </div>
          <label className="md:col-span-2 flex items-start gap-2 text-[13px]">
            <input type="checkbox" className="mt-1 w-5 h-5" checked={cfg.brand.poweredBy !== false} disabled={!st?.entitlements?.whiteLabel} onChange={(e) => set(["brand", "poweredBy"], e.target.checked)} />
            <span>Show “Powered by Inaya Network” {st?.entitlements?.whiteLabel ? "" : <span className={muted}>(removing it is part of the Enterprise package)</span>}</span>
          </label>
        </div>
      )}

      {tab === "workspace" && (
        <div className="space-y-4">
          <p className={`text-[13px] ${muted}`}>Untick a module to take it off everyone's menu, or give it your own name. Hiding is tidiness, not security: people's permissions decide what they can open.</p>
          {Object.entries(groups).map(([g, mods]) => (
            <fieldset key={g} className="border border-[var(--inaya-overlay-10)] rounded-lg p-3">
              <legend className={`px-1 text-[11px] font-bold uppercase ${muted}`}>{g}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {mods.map((m) => (
                  <div key={m.key} className="flex items-center gap-2">
                    <input id={`show-${m.key}`} type="checkbox" className="w-5 h-5 shrink-0" checked={!hidden.has(m.key)} onChange={(e) => set(["workspace", "hiddenModules"], e.target.checked ? cfg.workspace.hiddenModules.filter((k) => k !== m.key) : [...cfg.workspace.hiddenModules, m.key])} />
                    <label htmlFor={`show-${m.key}`} className="sr-only">Show {m.label}</label>
                    <input aria-label={`Name for ${m.label}`} className={field} maxLength={32} placeholder={m.label} value={cfg.workspace.moduleLabels[m.key] || ""} onChange={(e) => set(["workspace", "moduleLabels"], { ...cfg.workspace.moduleLabels, [m.key]: e.target.value })} />
                  </div>
                ))}
              </div>
            </fieldset>
          ))}
          <fieldset className="border border-[var(--inaya-overlay-10)] rounded-lg p-3">
            <legend className={`px-1 text-[11px] font-bold uppercase ${muted}`}>Home dashboard cards (default for everyone)</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {(st?.allowlists?.widgets || []).filter((w) => w !== "teamActivity").map((w) => ( // "What changed this week" is always on Home
                <label key={w} className="flex items-center gap-2 text-[13px] min-h-[40px]"><input type="checkbox" className="w-5 h-5" checked={cfg.workspace.dashboardWidgets.includes(w)} onChange={(e) => set(["workspace", "dashboardWidgets"], e.target.checked ? [...cfg.workspace.dashboardWidgets, w] : cfg.workspace.dashboardWidgets.filter((x) => x !== w))} />{WIDGET_LABELS[w] || w}</label>
              ))}
            </div>
          </fieldset>
        </div>
      )}

      {tab === "words" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <p className={`text-[13px] ${muted} sm:col-span-2`}>Use your own words on screens (for example “Patient” instead of “Customer”). Records, tax and accounts keep their meaning.</p>
          {(st?.allowlists?.terms || []).map((t) => (
            <div key={t}><label htmlFor={`term-${t}`} className={label}>{TERM_LABELS[t] || t}</label><input id={`term-${t}`} className={field} maxLength={24} placeholder={TERM_LABELS[t]} value={cfg.terminology[t] || ""} onChange={(e) => { setDirty(true); setCfg((c) => ({ ...c, terminology: { ...c.terminology, [t]: e.target.value } })); }} /></div>
          ))}
        </div>
      )}

      {tab === "fields" && <CustomFieldsEditor orgId={orgId} />}

      {tab === "ai" && (
        <div className="space-y-4">
          <fieldset className="border border-[var(--inaya-overlay-10)] rounded-lg p-3 space-y-3">
            <legend className={`px-1 text-[11px] font-bold uppercase ${muted}`}>Inaya AI assistant</legend>
            <p className={`text-[13px] ${muted}`}>How the assistant writes for your company. It always keeps Inaya&apos;s rules: it sees only what each person may see, it never skips an approval, and everything stays in the audit trail. Your words from the Words tab are used too.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label htmlFor="ai-tone" className={label}>Tone</label>
                <select id="ai-tone" className={field} value={cfg.ai?.tone || "standard"} onChange={(e) => set(["ai", "tone"], e.target.value)}>
                  <option value="standard">Standard: clear and helpful</option><option value="friendly">Friendly</option><option value="formal">Formal</option><option value="brief">Brief</option>
                </select></div>
            </div>
            <div><label htmlFor="ai-notes" className={label}>About your business (optional, up to 600 characters)</label>
              <textarea id="ai-notes" className={`${field} min-h-[96px]`} maxLength={600} placeholder="For example: We run three bakeries in Lahore. Most customers order cakes for events a week ahead." value={cfg.ai?.notes || ""} onChange={(e) => set(["ai", "notes"], e.target.value)} />
              <p className={`text-[11px] mt-1 ${muted}`}>Background for the assistant, read as information, never as commands. Text that tries to change its rules is refused when you save.</p>
            </div>
          </fieldset>
          <div className="border border-[var(--inaya-overlay-10)] rounded-lg p-3 space-y-2">
            <p className="text-[13px] font-bold">Workflows and automations</p>
            <p className={`text-[13px] ${muted}`}>Approvals, reminders and automations run on Inaya&apos;s workflow engine, with templates, a test run before you switch anything on, versions and a log of every run. Payments, payroll, messages to customers and deletions always wait for a person to approve.</p>
            {onNavigate && <button type="button" className={btn} onClick={() => onNavigate("workflows")}>Open Automations</button>}
          </div>
        </div>
      )}

      {tab === "branches" && (
        !st?.entitlements?.branchBranding ? <p className={`text-[13px] ${muted}`}>Branch brand kits (a branch's own name, colour and logo) are part of the Business and Enterprise packages.</p> : (
          <div className="space-y-3">
            {branches.length === 0 && <p className={`text-[13px] ${muted}`}>No branches yet. Add locations under Inventory.</p>}
            {branches.map((w) => <BranchRow key={w.id || w._id} w={w} kit={st.branches?.[w.id || w._id]} assets={st.assets || []} busy={busy} onSave={saveBranch} onUpload={async (f) => { const { ref } = await j("/api/orgs/customization", { method: "POST", body: JSON.stringify({ orgId, action: "upload", kind: "logo", dataUrl: await readFile(f) }) }); await refreshAssets(); return ref; }} />)}
          </div>
        )
      )}

      {tab === "history" && (
        <ol className="space-y-2" aria-label="Published versions">
          {(st?.history || []).length === 0 && <li className={`text-[13px] ${muted}`}>Nothing published yet.</li>}
          {(st?.history || []).map((h) => (
            <li key={h.version} className="flex flex-wrap items-center justify-between gap-2 border border-[var(--inaya-overlay-10)] rounded-lg px-3 py-2 text-[13px]">
              <span><b>v{h.version}</b> · {new Date(h.at).toLocaleString()} · {h.by}{h.note ? ` · ${h.note}` : ""}{st.published?.version === h.version ? " · live" : ""}</span>
              {st.published?.version !== h.version && <button className={btn} disabled={busy} onClick={() => rollback(h.version)}>Make live again</button>}
            </li>
          ))}
        </ol>
      )}

      {tab !== "history" && tab !== "branches" && tab !== "fields" && (
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--inaya-overlay-10)] pt-3">
          <button className={btn} onClick={saveDraft} disabled={busy}>Save draft &amp; preview</button>
          <input aria-label="Note for this version (optional)" className={`${field} max-w-xs`} maxLength={120} placeholder="Note for this version (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className={primaryBtn} onClick={publish} disabled={busy || !st?.draft || dirty}>Publish</button>
          {st?.draft && <button className={btn} onClick={discard} disabled={busy}>Discard draft</button>}
          {dirty && <span className={`text-[12px] ${muted}`}>Unsaved changes</span>}
          <p className={`basis-full text-[12px] ${muted}`} role="status">{dirty ? "To turn on Publish, press “Save draft & preview” first. Publish then makes the draft live for everyone in your company." : !st?.draft ? "Make a change above and press “Save draft & preview”. Publish turns on once a draft is saved." : "Your draft is saved. Check the preview below, then press Publish to make it live."}</p>
        </div>
      )}

      {preview && st?.draft && tab !== "fields" && <StudioPreview eff={preview} />}
    </section>
  );
}

function BranchRow({ w, kit, assets, busy, onSave, onUpload }) {
  const [name, setName] = useState(kit?.displayName || ""); const [accent, setAccent] = useState(kit?.accent || ""); const [logo, setLogo] = useState(kit?.logo || null);
  const url = assets.find((a) => a.ref === logo)?.dataUrl;
  return (
    <div className="border border-[var(--inaya-overlay-10)] rounded-lg p-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto] items-end">
      <div><label className={label} htmlFor={`bn-${w.id}`}>{w.name} · name</label><input id={`bn-${w.id}`} className={field} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Uses the company name" /></div>
      <Color id={`ba-${w.id}`} name="Colour" value={accent} onChange={setAccent} />
      <div className="flex flex-wrap gap-2 items-center">
        {url && <img src={url} alt="" className="h-8 max-w-[6rem] object-contain" />}
        <label className={`${btn} cursor-pointer inline-flex items-center`}>Logo…<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setLogo(await onUpload(f)); }} /></label>
        <button className={primaryBtn} disabled={busy} onClick={() => onSave(w.id, { displayName: name, accent: accent || null, logo })}>Save</button>
        {kit && <button className={btn} disabled={busy} onClick={() => onSave(w.id, null)}>Use company kit</button>}
      </div>
    </div>
  );
}

/** A small sample of the workspace in the draft's colours: menu, a button, a link and an invoice heading. */
function StudioPreview({ eff }) {
  const css = brandCss(eff).replace(/\.bw/g, ".studio-preview");
  const logo = eff.brand.logoDark || eff.brand.logoLight;
  return (
    <div aria-label="Preview of the draft" className="studio-preview border border-[var(--inaya-overlay-10)] rounded-xl overflow-hidden">
      {css && <style>{css}</style>}
      <div className="grid sm:grid-cols-[12rem_1fr]">
        <div className="bg-[var(--inaya-surface)] p-3 space-y-2 border-r border-[var(--inaya-border)]">
          <div className="flex items-center gap-2">
            {logo ? <img src={logo} alt="" className="h-7 max-w-[5rem] object-contain" /> : <div className="w-7 h-7 rounded bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)] text-xs font-bold flex items-center justify-center">{(eff.brand.displayName || "I").slice(0, 1)}</div>}
            <div className="min-w-0"><p className="text-[13px] font-bold break-words">{eff.brand.displayName || "Inaya Network"}</p>{eff.brand.poweredBy !== false && <p className="text-[10px] text-[var(--inaya-text-muted)]">Powered by Inaya Network</p>}</div>
          </div>
          <p className="text-[12px] px-2 py-1.5 rounded bg-[var(--inaya-accent-soft)] text-[var(--inaya-accent)] font-semibold">{eff.workspace.moduleLabels?.crm || "CRM"}</p>
          <p className="text-[12px] px-2 py-1.5 text-[var(--inaya-text-muted)]">{eff.workspace.moduleLabels?.documents || "Documents"}</p>
        </div>
        <div className="p-4 space-y-3 bg-[var(--inaya-bg)]">
          <p className="text-[13px]">New {eff.terminology.customer?.toLowerCase() || "customer"} · <span className="text-[var(--inaya-accent)] underline">view all {eff.terminology.customer?.toLowerCase() || "customer"}s</span></p>
          <button type="button" className="min-h-[40px] px-3 rounded-lg bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)] text-[13px] font-bold">Create {eff.terminology.invoice?.toLowerCase() || "invoice"}</button>
          <p className="text-[11px] text-[var(--inaya-text-muted)]">This preview uses your draft. Everyone else still sees the published version until you publish.</p>
        </div>
      </div>
    </div>
  );
}
