"use client";

// "Scan a paper": opens the document that a printed paper belongs to. Works with the camera, with a hand scanner that types the
// code, and by typing the document ID from the footer. The server decides if this person may see the document.
import { useState } from "react";
import { api, BASE, Button, ErrorNote, inputClass } from "./shared";
import { CameraScanner } from "../commerce/CameraScanner";
import { documentIdFrom } from "../../../lib/documentAutomation/paperCode";

export default function ScanPaper({ orgId, onOpen, onClose }) {
  const [code, setCode] = useState(""); const [camera, setCamera] = useState(false); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  async function open(text) {
    const id = documentIdFrom(text); setError("");
    if (!id) { setError("This code isn't from a document made in Inaya."); return; }
    setBusy(true);
    try { await api(`${BASE}/documents/${id}?orgId=${orgId}`); onOpen(id); }
    catch { setError("We can't open this document here. It may belong to another company, or your role can't see it."); }
    finally { setBusy(false); }
  }
  return (
    <form className="flex flex-wrap items-end gap-2 rounded-lg border border-white/10 p-3" onSubmit={(e) => { e.preventDefault(); open(code); }}>
      <label className="text-xs font-semibold">Scan the QR code on the paper, or type the document ID from the bottom line
        <input autoFocus className={`${inputClass} mt-1 w-full sm:w-96`} value={code} onChange={(e) => setCode(e.target.value)} />
      </label>
      <Button tone="primary" type="submit" disabled={busy || !code.trim()}>{busy ? "Opening..." : "Open"}</Button>
      <Button type="button" onClick={() => setCamera(true)}>Use the camera</Button>
      <Button type="button" onClick={onClose}>Close</Button>
      <div className="w-full"><ErrorNote error={error} /></div>
      {camera && <CameraScanner continuous={false} onCode={(t) => { setCode(t); open(t); }} onClose={() => setCamera(false)} />}
    </form>
  );
}
