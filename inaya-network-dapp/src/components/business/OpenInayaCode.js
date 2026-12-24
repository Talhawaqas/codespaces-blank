"use client";
// src/components/business/OpenInayaCode.js -- shown on the main site once Inaya Code has its own address: a door to it, and for
// people whose keys are still kept by this page, a way to take them along.
import { useEffect, useState } from "react";
import { btn, danger, field, ghost, muted, panel } from "./inayaCodeStyles";
import { makeBackup, openBackup } from "../../lib/code/private/client.js";
import { forgetKeys, loadKeys } from "../../lib/code/private/device.js";
export default function OpenInayaCode({ orgId, enter, saveText }) {
  const [keys, setKeys] = useState(null); const [password, setPassword] = useState(""); const [saved, setSaved] = useState(false); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { loadKeys(orgId).then(setKeys).catch(() => {}); }, [orgId]);
  const run = async (fn) => { setBusy(true); setError(""); try { await fn(); } catch (e) { setError(e.message); } setBusy(false); };
  return (
    <div className="space-y-4 text-[var(--inaya-text-primary)]">{error && <p className={danger} role="alert">{error}</p>}
      <section className={panel}><h2 className="font-semibold">Inaya Code has its own address</h2><p className="text-sm">It opens at code.inayanetwork.com, away from the rest of our website, so nothing else can get near your keys. You stay signed in.</p><button type="button" className={btn} disabled={busy} onClick={() => run(async () => { window.location.href = await enter(); })}>Open Inaya Code</button></section>
      {keys && <section className={panel}><h2 className="font-semibold">Take your keys along</h2><p className="text-sm">This browser still keeps your keys on the old page. Save them as a backup file, open that file once at the new address, then remove them here.</p>
        <div className="flex flex-wrap gap-2 items-end"><label className="text-sm">Password for the file (at least 10 characters)<input type="password" autoComplete="new-password" className={field} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <button type="button" className={btn} disabled={busy} onClick={() => run(async () => { if (password.length < 10) throw new Error("Use at least 10 characters."); const text = await makeBackup({ role: "member", identity: keys.identity, ring: keys.ring }, password); await openBackup(text, password); saveText(text, "Inaya-Code-my-keys.inayakey"); setSaved(true); setPassword(""); })}>Save my keys</button></div>
        {saved && <button type="button" className={ghost} disabled={busy} onClick={() => run(async () => { await forgetKeys(orgId); setKeys(null); })}>I opened the file at the new address. Remove the keys here</button>}<p className={muted}>Never send this file or its password to anyone, including us.</p></section>}
    </div>
  );
}
