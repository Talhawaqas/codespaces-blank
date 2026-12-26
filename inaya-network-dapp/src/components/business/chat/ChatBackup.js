"use client";

// src/components/business/chat/ChatBackup.js
//
// The person's own chat backup: turn it on with a passphrase, open it on a new device, change the passphrase, or erase it. The passphrase stays on the device.

import { useState } from "react";
import { createPortal } from "react-dom";

const btn = "px-3 py-1.5 rounded-lg text-xs font-bold border border-[var(--inaya-overlay-15)] hover:bg-[var(--inaya-overlay-10)] disabled:opacity-50";
const accentBtn = "px-3 py-1.5 rounded-lg text-xs font-bold bg-[#00f2fe]/15 border border-[#00f2fe]/40 text-[#00f2fe] hover:bg-[#00f2fe]/25 disabled:opacity-50";
const input = "w-full mt-1 bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-15)] rounded-lg px-3 py-2 text-sm";
const muted = "text-[var(--inaya-text-muted)]";
const PROBLEM = { BACKUP_FULL: "Your backup is full (20 MB). New messages stay on this device only.", POLICY: "Your organization turned chat backups off, so nothing new is saved.", BACKUP_KEY: "The backup was started again on another device. Type its passphrase to go on.", RATE_LIMITED: "Saving takes a short break and continues by itself.", OFFLINE: "The last save didn't get through. It tries again by itself." };

export function BackupBanner({ state, onOpen }) {
  if (state?.state !== "locked") return null;
  return <div className="mb-2 rounded-lg border border-amber-400/50 p-2 text-xs space-y-2" role="status"><p>You have a chat backup. Open it to bring your messages to this device.</p><button className={btn} onClick={onOpen}>Bring back my messages</button></div>;
}

export default function ChatBackup({ client, state, onClose }) {
  const [s, setS] = useState(state); const [pass, setPass] = useState(""); const [again, setAgain] = useState(""); const [show, setShow] = useState(false); const [mode, setMode] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [done, setDone] = useState(""); const [changed, setChanged] = useState(false);
  const what = mode || s?.state; const fresh = what === "off" || what === "replace" || what === "change";
  async function act(fn, text) {
    setBusy(true); setErr(""); setDone("");
    try { const r = await fn(); setS(await client.backup.status()); setPass(""); setAgain(""); setMode(null); setChanged(true); setDone(typeof text === "function" ? text(r) : text); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  const go = (e) => {
    e.preventDefault(); if (fresh && pass !== again) { setErr("The two passphrases are not the same."); return; }
    if (what === "locked") act(() => client.backup.unlock(pass), (r) => (r.failed ? "Some messages couldn't be brought back yet. Open Backup again later to retry." : r.conversations ? `Your messages are back in ${r.conversations} chat${r.conversations === 1 ? "" : "s"}.` : "Your backup is open on this device. There were no messages to bring back yet."));
    else if (what === "change") act(() => client.backup.changePassphrase(pass), "Passphrase changed. Your other devices keep working.");
    else act(() => client.backup.create(pass, { replace: what === "replace" }), "Chat backup is on. New messages are saved about once a minute while Secure Chat is open.");
  };
  return createPortal(
    <div className="fixed inset-0 z-[1000] bg-black/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Chat backup">
      <div className="bg-[var(--inaya-surface)] text-[var(--inaya-text-primary)] border border-[var(--inaya-overlay-15)] rounded-lg w-full max-w-md p-5 max-h-[85vh] overflow-auto space-y-3">
        <div className="flex justify-between items-center"><h3 className="text-sm font-bold">Chat backup</h3><button className={btn} onClick={() => onClose(changed)}>Close</button></div>
        {what === "on" ? <p className="text-sm">On. {s.savedAt ? `Last saved ${new Date(s.savedAt).toLocaleString()}.` : "Nothing saved yet."} On a new browser or laptop, open Secure Chat, press Backup and type your passphrase.</p>
          : what === "locked" ? <p className="text-sm">Type your backup passphrase to bring your messages to this device.</p>
            : what === "change" ? <p className="text-sm">Choose a new passphrase.</p>
              : what === "replace" ? <p className="text-sm">This erases the old backup and starts a new one with the messages on this device.</p>
                : <p className="text-sm">Keep your messages when you change your browser or laptop. They are encrypted on this device with a passphrase only you know.</p>}
        {s?.problem && PROBLEM[s.problem] && <p className="text-xs text-amber-400">{PROBLEM[s.problem]}</p>}
        {s && !s.allowed && what === "off" ? <p className="text-xs text-amber-400">Your organization has turned chat backups off.</p> : what !== "on" && s && (
          <form onSubmit={go} className="space-y-2">
            <label className="block text-xs">{fresh ? "New passphrase (at least 10 characters)" : "Backup passphrase"}<input type={show ? "text" : "password"} value={pass} onChange={(e) => setPass(e.target.value)} autoComplete={fresh ? "new-password" : "current-password"} className={input} /></label>
            {fresh && <label className="block text-xs">Type it again<input type={show ? "text" : "password"} value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" className={input} /></label>}
            <label className="text-xs flex items-center gap-2"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />Show</label>
            {fresh && <p className={`text-xs ${muted}`}>Write it down somewhere safe. We can&apos;t see it or reset it. Anyone who has it and can sign in as you can read your saved messages.</p>}
            <div className="flex gap-2 flex-wrap"><button type="submit" className={accentBtn} disabled={busy || pass.length < (fresh ? 10 : 1)}>{busy ? "Working…" : what === "locked" ? "Bring back my messages" : what === "change" ? "Change passphrase" : what === "replace" ? "Erase and start again" : "Turn on backup"}</button>
              {mode && <button type="button" className={btn} onClick={() => { setMode(null); setErr(""); }}>Back</button>}
              {what === "locked" && s.allowed && <button type="button" className={btn} onClick={() => { setMode("replace"); setPass(""); setErr(""); }}>I forgot it</button>}</div>
          </form>)}
        {what === "on" && <div className="flex gap-2 flex-wrap"><button className={btn} disabled={busy} onClick={() => act(() => client.backup.save(), "Saved.")}>Save now</button><button className={btn} onClick={() => { setMode("change"); setDone(""); }}>Change passphrase</button>
          <button className={btn} disabled={busy} onClick={() => { if (window.confirm("Turn off and erase your chat backup? The messages on this device stay.")) act(() => client.backup.remove(), "Backup erased."); }}>Turn off and erase</button></div>}
        {err && <p className="text-xs text-red-400" role="alert">{err}</p>}{done && <p className="text-xs text-emerald-500" role="status">{done}</p>}
      </div>
    </div>, document.body);
}
