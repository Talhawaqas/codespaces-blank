"use client";

// src/components/business/documents/VersionsPanel.js -- document version history (29 Dec 2026).
// Lists every version of a document, downloads any of them, uploads a new version (same encrypt-and-store pipeline as a
// first upload), and makes an older version current again. Old versions are never deleted.

import { useState, useEffect, useCallback } from "react";
import { uploadDocumentFile, abandonChunkedUpload, saveDocument } from "../../viewer/documentFiles";
import { fetchShardFromIPFS } from "../../../lib/ipfsGateways";

async function api(path, options) {
  const res = await fetch(path, { ...options, headers: { "Content-Type": "application/json", ...options?.headers } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}
const btn = "text-[11px] font-bold uppercase px-2 py-1 rounded-md bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] text-[var(--inaya-text-primary)] disabled:opacity-40";
const input = "w-full bg-black/45 border border-[var(--inaya-overlay-15)] rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)]";
const muted = "text-[11px] text-[var(--inaya-text-muted)]";
const size = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export default function VersionsPanel({ orgId, doc, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [file, setFile] = useState(null);
  const [passkey, setPasskey] = useState("");
  const [progress, setProgress] = useState(null);
  const [downloadId, setDownloadId] = useState(null);
  const [downloadKey, setDownloadKey] = useState("");

  const load = useCallback(async () => {
    try { setData(await api(`/api/orgs/documents/${doc.id}/versions?orgId=${orgId}`)); } catch (e) { setError(e.message); }
  }, [doc.id, orgId]);
  useEffect(() => { load(); }, [load]);

  const current = data?.versions.find((v) => v.current);

  async function uploadNew(e) {
    e.preventDefault();
    if (!file || !passkey || !current) return;
    setBusy("upload"); setError(""); setNotice("");
    let uploaded = null;
    try {
      uploaded = await uploadDocumentFile(file, passkey, { orgId, onProgress: setProgress });
      const { fileHash, sizeBytes, cidAlpha, cidBeta, chunkedUploadToken } = uploaded;
      const r = await api(`/api/orgs/documents/${current.id}/versions`, { method: "POST", body: JSON.stringify({ orgId, filename: file.name, fileHash, sizeBytes, cidAlpha, cidBeta, chunkedUploadToken }) });
      setNotice(`Version ${r.version} uploaded.${r.supersededSigningRequests ? ` ${r.supersededSigningRequests} open signing request(s) on the old version were cancelled.` : ""}`);
      setFile(null); setPasskey("");
      await load(); onChanged?.();
    } catch (err) {
      if (uploaded?.chunkedUploadToken) abandonChunkedUpload(orgId, uploaded.chunkedUploadToken);
      setError(err.message);
    } finally { setBusy(""); setProgress(null); }
  }

  async function restore(v) {
    if (!window.confirm(`Make version ${v.version} the current version? The newer versions stay in the history.`)) return;
    setBusy(v.id); setError(""); setNotice("");
    try {
      const r = await api(`/api/orgs/documents/${v.id}/versions/restore`, { method: "POST", body: JSON.stringify({ orgId }) });
      setNotice(`Version ${r.version} is now current.${r.supersededSigningRequests ? ` ${r.supersededSigningRequests} open signing request(s) were cancelled.` : ""}`);
      await load(); onChanged?.();
    } catch (e) { setError(e.message); } finally { setBusy(""); }
  }

  async function download(v) {
    if (!downloadKey) return;
    setBusy(`dl${v.id}`); setError("");
    try {
      const info = await api(`/api/orgs/documents/${v.id}/retrieve?orgId=${orgId}`);
      const [a, b] = info.chunked ? [info.chunked.alpha, info.chunked.beta] : await Promise.all([fetchShardFromIPFS(info.cidAlpha), fetchShardFromIPFS(info.cidBeta)]);
      await saveDocument(a, b, downloadKey, info.filename);
      setDownloadId(null); setDownloadKey("");
    } catch (e) { setError(e.message || "Could not decrypt. Check the passkey."); } finally { setBusy(""); }
  }

  if (!data) return <div className="mt-2">{error ? <p className="text-red-400 text-xs">{error}</p> : <p className={muted}>Loading versions…</p>}</div>;
  return (
    <div className="mt-2 space-y-2 border-t border-[var(--inaya-overlay-10)] pt-2">
      <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-primary)]">Version history</p>
      <ul className="space-y-1.5">
        {data.versions.map((v) => (
          <li key={v.id} className="text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[var(--inaya-text-primary)] font-bold">v{v.version}</span>
              {v.current && <span className="text-[10px] font-bold uppercase text-emerald-400">current</span>}
              <span className={muted}>{v.filename} · {size(v.sizeBytes)} · {new Date(v.createdAt).toLocaleString()} · {v.uploadedByEmail}{v.restoredAt ? ` · restored ${new Date(v.restoredAt).toLocaleDateString()} by ${v.restoredBy}` : ""}</span>
              <span className="ml-auto flex gap-1">
                <button className={btn} disabled={!!busy} onClick={() => { setDownloadId(downloadId === v.id ? null : v.id); setDownloadKey(""); }}>Download</button>
                {data.canEdit && !v.current && <button className={btn} disabled={!!busy} onClick={() => restore(v)}>{busy === v.id ? "…" : "Make current"}</button>}
              </span>
            </div>
            {downloadId === v.id && (
              <div className="flex gap-1 mt-1">
                <input type="password" placeholder="Passkey used for this version" value={downloadKey} onChange={(e) => setDownloadKey(e.target.value)} className={input} />
                <button className={btn} disabled={!downloadKey || !!busy} onClick={() => download(v)}>{busy === `dl${v.id}` ? "…" : "Decrypt"}</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {data.canEdit && (
        <form onSubmit={uploadNew} className="space-y-1.5">
          <p className={muted}>Upload a new version. The current one stays in the history and can be made current again at any time.</p>
          <input type="file" aria-label="New version file" onChange={(e) => setFile(e.target.files?.[0] || null)} className="w-full text-[12px] text-slate-400" />
          <input type="password" placeholder="Encryption passkey" value={passkey} onChange={(e) => setPasskey(e.target.value)} className={input} />
          <button className={btn} disabled={!file || !passkey || !!busy}>{busy === "upload" ? (progress ? `Uploading… ${Math.round((progress.done / progress.count) * 100)}%` : "Encrypting & uploading…") : "Upload new version"}</button>
        </form>
      )}
      {notice && <p className="text-emerald-400 text-xs">{notice}</p>}
      {error && <p className="text-red-400 text-xs">{error}</p>}
    </div>
  );
}
