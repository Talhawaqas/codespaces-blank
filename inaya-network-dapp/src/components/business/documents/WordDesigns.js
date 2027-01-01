"use client";
// src/components/business/documents/WordDesigns.js -- a company's own Word design for its invoices and purchase orders: upload, replace,
// download, remove. WordCopyLink is the link on an invoice or an order; it only appears once a design is in place.

import { useCallback, useEffect, useState } from "react";
import { api, BASE, Button, ErrorNote, Section, fmtDate } from "./shared";

const URL_ = `${BASE}/word-templates`;
const href = (orgId, type, file, more = "") => `${URL_}?orgId=${encodeURIComponent(orgId)}&documentType=${type}&file=${file}${more}`;
const read64 = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => no(new Error("The file could not be read.")); r.readAsDataURL(file); });
const link = "inline-block rounded-md border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-semibold hover:bg-white/10";

export default function WordDesigns({ orgId, canManage }) {
  const [types, setTypes] = useState(null); const [error, setError] = useState(""); const [done, setDone] = useState(""); const [busy, setBusy] = useState("");
  const load = useCallback(async () => { try { setTypes((await api(`${URL_}?orgId=${orgId}`)).types); } catch (e) { setError(e.message); } }, [orgId]);
  useEffect(() => { load(); }, [load]);
  const run = async (id, work, words) => { setBusy(id); setError(""); setDone(""); try { await work(); setDone(words); await load(); } catch (e) { setError(e.message); } finally { setBusy(""); } };
  const upload = (t, file) => {
    if (!file) return; if (!/\.docx$/i.test(file.name)) { setError("Choose a Word file that ends in .docx."); return; } if (file.size > 1024 * 1024) { setError("The file is larger than 1 MB. Make the pictures in it smaller and try again."); return; }
    run(t.id, async () => api(URL_, { method: "PUT", body: JSON.stringify({ orgId, documentType: t.id, filename: file.name, dataBase64: await read64(file) }) }), `Your ${t.label.toLowerCase()} design is ready. Open any ${t.label.toLowerCase()} and choose "Open in your design".`);
  };
  return (
    <Section title="Your own design">
      <p className="mb-3 text-xs text-[var(--inaya-text-muted)]">Upload your company&apos;s Word file for invoices and purchase orders. Put fields such as <code>{"{{number}}"}</code> and <code>{"{{total}}"}</code> where the details should go, and Inaya fills them in. You get a Word file back, which you can print or save as PDF.</p>
      <ErrorNote error={error} />{done && <p className="mb-2 text-xs text-emerald-300" role="status">{done}</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {(types || []).map((t) => (
          <div key={t.id} className="rounded-md border border-white/10 p-3 space-y-2 min-w-0">
            <p className="text-sm font-semibold">{t.label}</p>
            <p className="text-xs text-[var(--inaya-text-muted)] break-words">{t.template ? `${t.template.filename}, uploaded ${fmtDate(t.template.updatedAt)}` : "No design yet. The standard one is used."}</p>
            <div className="flex flex-wrap items-center gap-2">
              <a className={link} href={href(orgId, t.id, "starter")}>Download an example</a>
              {canManage && <label className={`${link} cursor-pointer ${busy ? "opacity-50 pointer-events-none" : ""}`}>{busy === t.id ? "Working…" : t.template ? "Replace" : "Upload Word file"}<input type="file" accept=".docx" className="sr-only" disabled={!!busy} onChange={(e) => { upload(t, e.target.files?.[0]); e.target.value = ""; }} /></label>}
              {t.template && <a className={link} href={href(orgId, t.id, "own")}>Download yours</a>}
              {t.template && canManage && <Button tone="danger" disabled={!!busy} onClick={() => { if (window.confirm(`Remove your ${t.label.toLowerCase()} design?`)) run(t.id, () => api(URL_, { method: "DELETE", body: JSON.stringify({ orgId, documentType: t.id }) }), "Removed. The standard design is used again."); }}>Remove</Button>}
            </div>
            <details className="text-xs"><summary className="cursor-pointer font-semibold text-[var(--inaya-text-primary)]">Fields you can use</summary>
              <p className="mt-1 text-[var(--inaya-text-muted)]">Put the item fields in one row of a table. That row is repeated for every line.</p>
              <table className="mt-1 w-full"><tbody>{t.fields.map(([k, words]) => <tr key={k}><td className="py-0.5 pr-2 font-mono text-[11px] break-all">{`{{${k}}}`}</td><td className="py-0.5 text-[var(--inaya-text-muted)]">{words}</td></tr>)}</tbody></table>
            </details>
          </div>
        ))}
      </div>
      {!canManage && <p className="mt-2 text-xs text-[var(--inaya-text-muted)]">Only an owner or admin can upload a design.</p>}
    </Section>
  );
}

export function WordCopyLink({ orgId, documentType, sourceId, className }) {
  const [has, setHas] = useState(false);
  useEffect(() => { let live = true; api(`${URL_}?orgId=${orgId}`).then((r) => { if (live) setHas(!!r.types.find((t) => t.id === documentType)?.template); }).catch(() => {}); return () => { live = false; }; }, [orgId, documentType]);
  return has ? <a className={className} href={href(orgId, documentType, "record", `&sourceId=${encodeURIComponent(sourceId)}`)}>Open in your design</a> : null;
}
