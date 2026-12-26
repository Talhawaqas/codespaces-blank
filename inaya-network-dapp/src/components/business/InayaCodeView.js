"use client";

// src/components/business/InayaCodeView.js -- Inaya Code, private mode (always on).
//
// Everything secret happens in this browser: keys are made here, backup files are made and checked here, project names and
// code are opened here. The server gets encrypted data only (lib/code/private/core.js lists what it can and can't see).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import EmptyState from "../EmptyState";
import OpenInayaCode from "./OpenInayaCode";
import { CODE_HOST } from "../../lib/code/private/host.js";
import { TellErx } from "./InayaCodeErx";
import ConfirmButton from "./ConfirmButton";
import InayaCodeProject from "./InayaCodeProject";
import InayaCodeStorage from "./InayaCodeStorage";
import InayaCodeAi from "./InayaCodeAi";
import InayaCodeLevel, { mayStart, Space } from "./InayaCodeLevel";
import { btn, danger, field, ghost, muted, panel, sizeText } from "./inayaCodeStyles";
import { refreshMachines } from "../../lib/code/private/pipeline.js";
import { createProject, deleteProject, epochOf, invite, makeBackup, openBackup, openInvitation, openProjects, parseInvite, prepareVault, recover, rehearse, rotate, switchOn, unlock } from "../../lib/code/private/client.js";
import { forgetKeys, loadKeys, savePin, saveKeys, trustPin } from "../../lib/code/private/device.js";
import { changeTrust, mySigner, recoverTrust, reviewTrust, startTrust, verifyTrust } from "../../lib/code/private/trust.js";

const day = (d) => (d ? new Date(d).toLocaleDateString() : "");
function saveText(text, name) { const url = URL.createObjectURL(new Blob([text], { type: "application/octet-stream" })); const a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000); }
const fileName = (s) => `${s.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60)}.inayakey`;

// The same screens serve a company (Business OS) and a person or small team (the dApp, /code). Only the word and the address differ.
/** Checks who signs with which key and brings the list up to date where that needs no decision. Works only while signing is on. */
async function openTrust(call, ring, s, mine) {
  if (!s.signing) return null; const signer = await mySigner(call, ring, s, mine.identity, { make: true }); let known = (await trustPin(ring.vaultId)) || (mine.root ? { root: mine.root } : {}); const me = { id: s.memberId, signer };
  let list = await call("trust.get"); if (mine.recovery && list.chain.length) list = await recoverTrust(call, ring, s, mine.recovery, signer, known);
  if (!list.chain.length && !known.root) { if (!s.canManage) return { me, list }; list = await startTrust(call, ring, s, signer); }
  let trust = await verifyTrust(ring, list, known); const isManager = () => trust.managers.get(me.id) === signer.pub; let review = await reviewTrust(ring, list, trust);
  if (s.canManage && isManager() && (review.safe.add.length || review.safe.left.length)) { known = trust.pin; try { await changeTrust(call, ring, signer, trust, review.safe); list = await call("trust.get"); } catch (e) { if (e.code !== "CONFLICT") throw e; list = await call("trust.get"); } trust = await verifyTrust(ring, list, known); review = await reviewTrust(ring, list, trust); }
  await savePin(ring.vaultId, trust.pin); return { me, trust, list, review, root: trust.root, manager: s.canManage && isManager() };
}

const Word = createContext("company"); const useWord = () => useContext(Word);
const forWord = (t, w) => (w === "company" ? t : String(t).replace(/\bcompany/g, w).replace(/\bCompany/g, w[0].toUpperCase() + w.slice(1)).replace(/\b(your|an) admin\b/g, "the owner"));

export default function InayaCodeView(props) {
  const [away, setAway] = useState(CODE_HOST ? null : false); useEffect(() => { if (CODE_HOST) setAway(window.location.host !== CODE_HOST); }, []); const { orgId, endpoint = "/api/orgs/code/private", idField = "orgId" } = props;
  const enter = async () => { const r = await fetch(endpoint === "/api/code" ? endpoint : "/api/orgs/code/enter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [idField]: orgId, action: "enter" }) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "That didn't work. Try again."); return d.url; };
  return away === null ? null : away ? <OpenInayaCode orgId={orgId} enter={enter} saveText={saveText} /> : <CodeScreens {...props} />;
}
function CodeScreens({ orgId, endpoint = "/api/orgs/code/private", idField = "orgId", word = "company", onSignedOut, record = null }) {
  const [status, setStatus] = useState(null);
  const [keys, setKeys] = useState(undefined); // undefined = looking, null = none on this device
  const [projects, setProjects] = useState([]);
  const [sign, setSign] = useState(null); // signing keys: { me, trust, list, review }
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);
  const [done, setDone] = useState("");
  const wentTo = useRef(false); const focusId = /^[0-9a-f]{32}$/.test(record || "") ? record : null; const link = useMemo(() => { const q = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search); return { project: q.get("project") || focusId, item: q.get("item"), kind: q.get("kind") }; }, [focusId]); // links from the code editor: only ids, no names
  const [stepUp, setStepUp] = useState(null); // { ok, no } while a request waits for an authenticator code

  const call = useMemo(() => async function call(action, body = {}) {
    let res; try { res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, [idField]: orgId, action }) }); } catch { throw new Error("No connection. Check your internet and try again."); }
    const data = await res.json().catch(() => ({})); if (data.code === "SIGN_IN") onSignedOut?.(); if (data.code === "STEP_UP_REQUIRED") { await new Promise((ok, no) => setStepUp({ ok, no })); return call(action, body); /* the same request, after the code */ } if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status}).`), { code: data.code, status: res.status }); return data;
  }, [orgId, endpoint, idField, onSignedOut]);

  const load = useCallback(async (given) => {
    setError("");
    let s; try { s = await call("status"); } catch (e) { setStatus({ off: true, message: e.message }); return; }
    const mine = given || (await loadKeys(orgId));
    if (s.enabled && mine) {
      try { const ring = await unlock(s, mine); const k = { identity: mine.identity, ring }; await saveKeys(orgId, k); const signing = await openTrust(call, ring, s, mine); setSign(signing); setKeys(k); setProjects(await openProjects(ring, s.repos)); }
      catch (e) { if (e.code !== "NOT_MY_KEY") setError(e.message); setKeys(null); }
    } else setKeys(null);
    setStatus(s);
  }, [call, orgId]);
  useEffect(() => { setOpen(null); setKeys(undefined); load(); }, [load]);
  useEffect(() => { const p = !wentTo.current && projects.find((x) => x.id === link.project && !x.damaged); if (p) { wentTo.current = true; setOpen(p); } }, [projects, link]);

  /** Runs an action; if the server asks for an authenticator code first, asks for it and runs the action again. */
  const act = useCallback(async (fn) => { setError(""); try { return await fn(); } catch (e) { setError(e.message); return undefined; } }, []);

  if (!status || (!status.off && keys === undefined)) return <p className="text-sm text-[var(--inaya-text-muted)]">Loading...</p>;
  if (status.off) return <EmptyState title="Inaya Code" description={status.message} />;
  if (!status.configured) return <EmptyState title="Inaya Code" description="Inaya Code is not available yet. We'll let you know when it is." />;
  const team = word !== "company"; const shared = { status, call, act, load, orgId };
  return (
    <Word.Provider value={word}><Space.Provider value={!!status.space}><div className="space-y-4 text-[var(--inaya-text-primary)]">
      {error && <p className={danger} role="alert">{forWord(error, word)}</p>}
      {done && <p className="text-sm" role="status">{done}</p>}
      {stepUp && <StepUp orgId={orgId} onCancel={() => { stepUp.no(new Error("Nothing was changed: no code was given.")); setStepUp(null); }} onDone={() => { stepUp.ok(); setStepUp(null); }} />}
      {!status.enabled ? (status.canManage ? <Setup {...shared} /> : <EmptyState title="Inaya Code" description="Private code storage for your company. Ask your company owner or an admin to switch it on." />)
        : !keys ? <Unlock {...shared} />
          : open ? <InayaCodeProject orgId={orgId} status={status} reloadStatus={load} sign={sign} call={call} ring={open.ring} vaultId={status.vaultId} project={open} start={open.id === link.project && link.item ? link : null} canDelete={status.canManage} onDelete={async (typed) => { const r = await deleteProject(call, open, typed); setOpen(null); await load(); setDone(r.cleaned ? `"${open.name}" was deleted: its files are gone from our storage and its key was destroyed.` : `"${open.name}" was deleted and its key was destroyed. Some files are still being removed; we keep trying until none are left.`); }} onBack={() => setOpen(null)} onClone={() => { setOpen(null); setTimeout(() => document.getElementById("inaya-code-computer")?.scrollIntoView(), 50); }} />
            : <Home {...shared} sign={sign} keys={keys} projects={projects} onOpen={(p) => { setDone(""); setOpen(p); }} team={team} />}
    </div></Space.Provider></Word.Provider>
  );
}

function StepUp({ orgId, onDone, onCancel }) {
  const [code, setCode] = useState(""); const [error, setError] = useState("");
  const go = async (e) => { e.preventDefault(); const r = await fetch("/api/orgs/step-up", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, code }) }); if (r.ok) onDone(); else setError((await r.json().catch(() => ({}))).error || "That code didn't work."); };
  return <form className={panel} onSubmit={go}><p className="text-sm">Enter the code from your authenticator app to continue.</p><div className="flex flex-wrap gap-2"><input className={field} inputMode="numeric" autoComplete="one-time-code" aria-label="Authenticator code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} /><button className={btn}>Continue</button><button type="button" className={ghost} onClick={onCancel}>Cancel</button></div>{error && <p className={danger} role="alert">{error}</p>}</form>;
}

/** Makes one encrypted backup file and has the person open it again before going on. */
function BackupStep({ title, text, make, name, passwordLabel, onChecked }) {
  const [password, setPassword] = useState(""); const [again, setAgain] = useState(""); const [saved, setSaved] = useState(false); const [note, setNote] = useState(""); const [bad, setBad] = useState(""); const [busy, setBusy] = useState(false); const [check, setCheck] = useState("");
  const wrap = async (fn) => { setBusy(true); setBad(""); try { await fn(); } catch (e) { setBad(e.message); } finally { setBusy(false); } };
  const create = () => wrap(async () => { if (password.length < 10) throw new Error("Use at least 10 characters."); if (password !== again) throw new Error("The two passwords are not the same."); saveText(await make(password), name); setSaved(true); setPassword(""); setAgain(""); setNote("The file is in your downloads. Move it somewhere safe, away from this device if you can. Write the password down separately."); });
  const verify = (f) => f && wrap(async () => { await onChecked(await openBackup(await f.text(), check)); });
  return (
    <div className="space-y-3">
      <h3 className="font-semibold text-sm">{title}</h3><p className="text-sm">{text}</p>
      <div className="flex flex-wrap gap-2">
        <input className={field} type="password" autoComplete="new-password" placeholder="Password" aria-label={passwordLabel} value={password} onChange={(e) => setPassword(e.target.value)} />
        <input className={field} type="password" autoComplete="new-password" placeholder="The same password again" aria-label={`${passwordLabel}, again`} value={again} onChange={(e) => setAgain(e.target.value)} />
        <button type="button" className={btn} disabled={busy || !password} onClick={create}>{saved ? "Download again" : "Download the file"}</button>
      </div>
      {note && <p className="text-sm">{note}</p>}
      {saved && <div className="rounded-lg border border-[var(--inaya-border)] p-3 space-y-2"><p className="text-sm font-medium">Now check that it works. Type the password again and choose the file you just saved.</p><div className="flex flex-wrap gap-2 items-center"><input className={field} type="password" autoComplete="off" placeholder="Password" aria-label="Password to check the file" value={check} onChange={(e) => setCheck(e.target.value)} /><PickFile label="Choose the file" disabled={busy || !check} onFile={verify} /></div></div>}
      {busy && <p className={muted} role="status">Working on this device...</p>}{bad && <p className={danger} role="alert">{bad}</p>}
    </div>
  );
}
function PickFile({ label, onFile, disabled }) { const ref = useRef(null); return <><input ref={ref} type="file" accept=".inayakey" className="sr-only" tabIndex={-1} aria-label={label} onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; onFile(f); }} /><button type="button" className={ghost} disabled={disabled} onClick={() => ref.current.click()}>{label}</button></>; }

function Facts() {
  const w = useWord();
  return <div className="grid gap-3 sm:grid-cols-2 text-sm"><div className="rounded-lg border border-[var(--inaya-overlay-10)] p-3"><p className="font-medium">What Inaya can&apos;t see</p><p>Your code, file names, project names, branches, change notes and big files. They are encrypted on your device and we don&apos;t have the key.</p></div><div className="rounded-lg border border-[var(--inaya-overlay-10)] p-3"><p className="font-medium">What Inaya can see</p><p>{w === "company" ? "Your company and user names" : "Your space's name and the email or wallet address of each person"}, how many projects you have, how much storage you use, and when changes are saved, by whom and how big they are.</p></div></div>;
}

function Setup({ status, call, act, load }) {
  const w = useWord(); const [vault, setVault] = useState(null); const [step, setStep] = useState(0); const [busy, setBusy] = useState(false);
  const same = (b, role, id) => { if (b.role !== role || b.identity.priv !== id.priv) throw new Error("That's a different file. Choose the one you just saved."); };
  const finish = async () => { setBusy(true); await act(async () => { await switchOn(call, status.memberId, vault); await load({ identity: vault.identity, ring: vault.ring }); }); setBusy(false); };
  return (
    <div className={panel}>
      <h2 className="font-semibold">Inaya Code</h2><p className="text-sm">Private storage for your code, with full history. Everything is encrypted on your own devices before it reaches us.</p><Facts />
      {step > 0 && <p className={muted}>Step {Math.min(step, 3)} of 3</p>}
      {step === 0 && <><p className="text-sm rounded-lg border border-amber-400 bg-amber-400/10 p-3"><b>Please read this first.</b> Because we don&apos;t have your key, we can&apos;t reset it. If {w === "company" ? "everyone loses their backup file" : "you lose your backup file"} and the {w} recovery file, nobody can open the code again, and that includes us.</p><button type="button" className={btn} onClick={async () => { setVault(await prepareVault()); setStep(1); }}>Start</button></>}
      {step === 1 && <BackupStep key="me" title="Your own backup file" text="This file lets you use Inaya Code on another computer, or if this browser is cleared. Only you should have it." name={fileName(`inaya-code-my-key`)} passwordLabel="A password for this file" make={(p) => makeBackup({ role: "member", identity: vault.identity, ring: vault.ring }, p)} onChecked={(b) => { same(b, "member", vault.identity); setStep(2); }} />}
      {step === 2 && <BackupStep key="co" title={`The ${w} recovery file`} text="This one is for emergencies: if your own file is lost, this one brings everything back. Give a copy to a second person you trust, and keep it away from everyday computers." name={fileName(`inaya-code-${w}-recovery`)} passwordLabel="A different password for this file" make={(p) => makeBackup({ role: "recovery", identity: vault.recovery, ring: vault.ring }, p)} onChecked={(b) => { same(b, "recovery", vault.recovery); setStep(3); }} />}
      {step === 3 && <><p className="text-sm">Both files work. You can now switch on Inaya Code.</p><button type="button" className={btn} disabled={busy} onClick={finish}>Switch on Inaya Code</button></>}
    </div>
  );
}

function Unlock({ status, call, act, load }) {
  const w = useWord(); const [password, setPassword] = useState(""); const [code, setCode] = useState(""); const [busy, setBusy] = useState(false); const [fresh, setFresh] = useState(null); const [mode, setMode] = useState(status.me ? "file" : "invite");
  const wrap = async (fn) => { setBusy(true); await act(fn); setBusy(false); }; const carry = (x) => ({ identity: x.identity, ring: x.ring, ...(x.root ? { root: x.root } : {}), ...(x.recovery ? { recovery: x.recovery } : {}) });
  const fromFile = (f) => f && wrap(async () => { const b = await openBackup(await f.text(), password); if (b.role !== "member") throw new Error("This is the recovery file. Choose your own backup file, or use the \"Recover\" button."); await unlock(status, b); await load(b); });
  const fromCompany = (f) => f && wrap(async () => { setFresh(await recover(call, await openBackup(await f.text(), password))); });
  const fromInvite = () => wrap(async () => { const p = parseInvite(code); if (!p) throw new Error("Paste the whole invite code from your admin. It starts with inaya-invite-"); setFresh(await openInvitation(call, p)); setCode(""); });
  if (fresh) return <div className={panel}><h2 className="font-semibold">Save your own backup file</h2><BackupStep title="Your key was just made on this device" text="Save a backup now. You need it on other computers, and if this browser is cleared." name={fileName(`inaya-code-my-key`)} passwordLabel="A password for this file" make={(p) => makeBackup({ role: "member", identity: fresh.identity, ring: fresh.ring, root: fresh.root }, p)} onChecked={async (b) => { if (b.identity.priv !== fresh.identity.priv) throw new Error("That's a different file. Choose the one you just saved."); await act(async () => { await fresh.finish(); await load(carry(fresh)); }); }} /></div>;
  const tab = (k, l) => <button type="button" className={`${ghost} ${mode === k ? "!border-[var(--inaya-accent)] font-semibold" : ""}`} aria-pressed={mode === k} onClick={() => { setMode(k); setPassword(""); }}>{l}</button>;
  return (
    <div className={panel}>
      <h2 className="font-semibold">Open Inaya Code on this device</h2><p className="text-sm">The code is encrypted, and this browser doesn&apos;t have your key yet.</p>
      <div className="flex flex-wrap gap-2">{status.me && tab("file", "Use my backup file")}{tab("invite", "I have an invite code")}{status.canManage && tab("company", `Recover with the ${w} file`)}</div>
      {mode === "invite" ? <div className="space-y-2"><label className="block text-sm">Invite code<textarea className={`${field} w-full`} rows={3} value={code} onChange={(e) => setCode(e.target.value)} placeholder="inaya-invite-..." spellCheck={false} autoComplete="off" /></label><button type="button" className={btn} disabled={busy || !code.trim()} onClick={fromInvite}>Join</button><p className={muted}>{status.me ? "Lost your backup file? Ask the owner for a new invite code." : "No code yet? Ask the owner to invite you."}</p></div>
        : <div className="space-y-2"><p className="text-sm">{mode === "file" ? "Type the password of your backup file, then choose the file." : "Type the password of the recovery file, then choose the file. You will get a new key of your own."}</p><div className="flex flex-wrap gap-2"><input className={field} type="password" autoComplete="off" placeholder="Password" aria-label="Backup password" value={password} onChange={(e) => setPassword(e.target.value)} /><PickFile label="Choose the file" disabled={busy || !password} onFile={mode === "file" ? fromFile : fromCompany} /></div><p className={muted}>The file and password are opened on this device. They are not sent to us.</p></div>}
      {busy && <p className={muted} role="status">Working on this device...</p>}
    </div>
  );
}

function Home({ status, call, act, load, orgId, keys, sign, projects, onOpen, team }) {
  const w = useWord(); const { ring } = keys; const [name, setName] = useState(""); const [about, setAbout] = useState(""); const [busy, setBusy] = useState(false); const { usedBytes, limitBytes } = status.storage;
  const run = async (fn) => { setBusy(true); const r = await act(fn); setBusy(false); return r; }; const kit = { status, call, load, orgId, keys, sign, run, busy };
  return (
    <>
      {status.leavers > 0 && <div className={`${panel} border-amber-400`}><p className="font-medium">Someone with the {w} key has left</p><p className="text-sm">Their access ended already. Change the {w} key so anything saved from now on can&apos;t be opened with the key they had.</p><RotateButton {...kit} /></div>}
      {sign?.review && <Signers {...kit} />}
      <section className={panel}>
        <h2 className="font-semibold">Projects ({projects.length}/{status.maxRepos})</h2>
        <div><p className={muted}>Encrypted storage: {sizeText(usedBytes)} of {sizeText(limitBytes)} used</p><div className="mt-1 w-full h-2 rounded-full bg-[var(--inaya-overlay-10)] overflow-hidden" role="progressbar" aria-label="Code storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round((100 * usedBytes) / limitBytes))}><div className="h-full bg-[var(--inaya-accent)]" style={{ width: `${Math.min(100, Math.max(1, (100 * usedBytes) / limitBytes))}%` }} /></div>{usedBytes >= limitBytes * 0.9 && <p className="text-sm text-[var(--inaya-warning)]">Your code storage is almost full. New uploads stop when it is full. You can always read your code.{status.prices ? " You can get more under Storage below." : ""}</p>}</div>
        {projects.length === 0 && <p className="text-sm">No projects yet.{status.canManage ? " Create the first one below." : ""}</p>}
        <ul className="divide-y divide-[var(--inaya-overlay-10)]">{projects.map((p) => (
          <li key={p.id} className="py-3 flex flex-wrap items-center gap-2 justify-between"><div className="min-w-0"><button type="button" className="font-medium underline text-left break-all" disabled={p.damaged} onClick={() => onOpen(p)}>{p.name}</button>{p.archived && <span className={muted}> (archived, read only)</span>}{p.description && <p className="text-sm break-words">{p.description}</p>}<p className={muted}>{p.savedAt ? `Last saved ${new Date(p.savedAt).toLocaleString()}` : "Nothing saved yet"}</p></div>{status.canManage && <button type="button" className="text-sm underline" disabled={busy} onClick={() => run(async () => { await call("repo.archive", { repoId: p.id, archived: !p.archived }); await load(); })}>{p.archived ? "Restore" : "Archive"}</button>}</li>))}</ul>
        {status.canManage && <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); run(async () => { await createProject(call, ring, projects, { name: name.trim(), description: about.trim() }); setName(""); setAbout(""); await load(); }); }}><input className={field} placeholder="Project name" aria-label="Project name" value={name} onChange={(e) => setName(e.target.value)} /><input className={field} placeholder="Description (optional)" aria-label="Description" value={about} onChange={(e) => setAbout(e.target.value)} /><button className={btn} disabled={busy || !name.trim()}>Create project</button></form>}
      </section>
      <Computer {...kit} projects={projects} />
      {status.canManage && <People {...kit} team={team} />}
      <InayaCodeLevel {...kit} />
      <InayaCodeAi {...kit} projects={projects} />
      {status.prices && <InayaCodeStorage status={status} call={call} run={run} busy={busy} load={load} />}
      <Keys {...kit} />
      <section className={panel}><h2 className="font-semibold">Who can see what</h2><Facts /><p className={muted}>{team ? "Your encrypted files are stored on IPFS, where anyone with a file's address could fetch the scrambled copy but not open it. Each project also has its own key part, which we keep apart from the files and destroy when you delete the project. Our own database backups are kept for 14 days." : "The AI help in Inaya Business OS has no access to your code."}</p><p className={muted}>{status.ai?.on ? "AI help is on. When someone presses Send in the app, the files they picked go to that AI in readable form: with Inaya's AI through our server to Google, without us keeping them, and with your own AI account straight from the computer. Everything else stays encrypted." : "No AI reads your code. Your owner decides if AI help is ever switched on."}</p></section>
    </>
  );
}

function Computer({ status, call, run, busy, projects }) {
  const [only, setOnly] = useState("");
  const [codes, setCodes] = useState([]); const [made, setMade] = useState(null); const [label, setLabel] = useState(""); const [scope, setScope] = useState("write"); const [days, setDays] = useState(90);
  const refresh = useCallback(async () => { try { setCodes((await call("token.list")).tokens); } catch { /* shown when an action fails */ } }, [call]); useEffect(() => { refresh(); }, [refresh]); const now = new Date().toISOString(); const active = codes.filter((t) => !t.revokedAt && t.expiresAt > now);
  return (
    <section className={panel} id="inaya-code-computer">
      <h2 className="font-semibold">Use it on your computer</h2>
      <ol className="text-sm list-decimal pl-5 space-y-1"><li>Get the Inaya Code app for Windows, Mac or Linux from the <a className="underline" href="https://www.inayanetwork.com/download#inaya-code">download page</a>. If you prefer a terminal, there is a command line too.</li><li>Create an access code below and paste it into the app.</li><li>Choose your own backup file and type its password. The app opens it on your computer.</li></ol>
      {made && <div className="rounded-lg border border-amber-400 bg-amber-400/10 p-3 text-sm space-y-2"><p className="font-medium">Copy this access code now. It won&apos;t be shown again.</p><code className="block break-all">{made.token}</code><div className="flex gap-3"><Copy text={made.token} /><button type="button" className="underline" onClick={() => setMade(null)}>Done</button></div><p>It works until {day(made.expiresAt)}. On its own it opens nothing: your backup file is needed too.</p></div>}
      <div className="flex flex-wrap gap-2"><input className={field} placeholder="Name, e.g. office laptop" aria-label="Name of this computer" value={label} onChange={(e) => setLabel(e.target.value)} /><select className={field} aria-label="Access" value={scope} onChange={(e) => setScope(e.target.value)}><option value="write">Read and write</option><option value="read">Read only</option></select><select className={field} aria-label="Works for" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option></select>{status.reviews && projects.length > 1 && <select className={field} aria-label="Projects" value={only} onChange={(e) => setOnly(e.target.value)}><option value="">All my projects</option>{projects.filter((p) => !p.damaged).map((p) => <option key={p.id} value={p.id}>Only {p.name}</option>)}</select>}<button type="button" className={btn} disabled={busy} onClick={() => run(async () => { setMade(await call("token.create", { label, scope, days, ...(only ? { repos: [only] } : {}) })); setLabel(""); await refresh(); })}>Create an access code</button></div>
      <ul className="divide-y divide-[var(--inaya-overlay-10)]">{active.map((t) => <li key={t.tokenId} className="py-2 flex justify-between gap-2 text-sm"><span>{t.label}: {t.scope === "read" ? "read only" : "read and write"}{t.repos ? `, only ${t.repos.map((id) => projects.find((p) => p.id === id)?.name || "a project you can't open").join(", ")}` : ""}, until {day(t.expiresAt)}</span><ConfirmButton onConfirm={() => run(async () => { await call("token.revoke", { tokenId: t.tokenId }); await refresh(); })}>Remove</ConfirmButton></li>)}</ul>
    </section>
  );
}
function Copy({ text }) { const [done, setDone] = useState(false); return <button type="button" className="underline" onClick={async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 2000); } catch { /* select and copy by hand */ } }}>{done ? "Copied" : "Copy"}</button>; }

/** Questions about signing keys that only a person can answer. Shows nothing when there is nothing to decide. */
function Signers({ sign, call, load, keys, run, busy }) {
  const w = useWord(); const { review, trust, me, manager } = sign; const { ask } = review; const go = (change) => run(async () => { await changeTrust(call, keys.ring, me.signer, trust, change); await load(); });
  if (!manager) return trust.people.get(me.id)?.pub === me.signer.pub ? null : <p className={`${panel} text-sm`}>Your signing key is new. The owner or an admin confirms it the next time they open Inaya Code. Until then your saves are shown as &quot;not confirmed&quot;.</p>;
  const rows = [...ask.keys.map((x) => ({ x, text: `${x.name} has a new signing key. Ask them, not by a message in here, if they set up Inaya Code again. If they didn't, don't confirm it.`, yes: "Confirm the new key", change: { add: [x] } })), ...ask.managers.map((x) => ({ x, text: `${x.name} is an admin now. Should they be able to confirm other people's signing keys?`, yes: "Allow", change: { managers: [x] } })), ...ask.unmanagers.map((x) => ({ x, text: `${x.name} is no longer an admin, but can still confirm signing keys.`, yes: "Take this away", change: { unmanagers: [x] } }))];
  if (!rows.length) return null;
  return <section className={`${panel} border-amber-400`}><h2 className="font-semibold">Please check</h2><p className={muted}>Signing keys show who saved a change in your {w}.</p><ul className="divide-y divide-[var(--inaya-overlay-10)]">{rows.map((r) => <li key={r.yes + r.x.id} className="py-2 flex flex-wrap gap-2 justify-between items-center text-sm"><span className="flex-1 min-w-[14rem] [overflow-wrap:anywhere]">{r.text}</span><ConfirmButton className={ghost} disabled={busy} onConfirm={() => go(r.change)}>{r.yes}</ConfirmButton></li>)}</ul></section>;
}

function People({ status, call, load, keys, sign, run, busy, team }) {
  const [made, setMade] = useState(null); const [who, setWho] = useState("");
  return (
    <section className={panel}>
      <h2 className="font-semibold">People</h2><p className="text-sm">{team ? `Work with up to ${Math.max(10, status.covers || 0)} people. Add someone by email or wallet address, then invite them: the invite gives them the team key.` : "Being in your company is not enough to read the code: each person also needs the company key. Invite them here."}{status.covers ? ` Your package covers ${status.covers} developers.` : ""}</p>
      {team && <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); run(async () => { await call("person.add", { who }); setWho(""); await load(); }); }}><input className={`${field} flex-1 min-w-0`} placeholder="Email or wallet address (0x...)" aria-label="Email or wallet address" value={who} onChange={(e) => setWho(e.target.value)} autoComplete="off" /><button className={btn} disabled={busy || !who.trim()}>Add person</button></form>}
      {made && <div className="rounded-lg border border-amber-400 bg-amber-400/10 p-3 text-sm space-y-2 [overflow-wrap:anywhere]"><p className="font-medium">Send this code to {made.email} yourself, for example in a private message.</p><code className="block break-all">{made.code}</code><div className="flex gap-3"><Copy text={made.code} /><button type="button" className="underline" onClick={() => setMade(null)}>Done</button></div><p>We can&apos;t send it for you, because then we could read it. It works once, only for {made.email}, until {day(made.expiresAt)}. {team ? "They sign in at inayanetwork.com/code with that email or wallet and paste it." : "They sign in, open Inaya Code and paste it."}</p></div>}
      <ul className="divide-y divide-[var(--inaya-overlay-10)]">{(status.people || []).map((p) => <li key={p.memberId} className="py-2 flex flex-wrap justify-between items-center gap-2 text-sm"><span className="break-all">{p.email} <span className={muted}>{p.state === "joined" ? "Has the key" : p.state === "invited" ? "Invited, not joined yet" : "No access to the code"}</span></span>{p.memberId !== status.memberId && <span className="flex gap-3 items-center">{team && <ConfirmButton onConfirm={() => run(async () => { await call("person.remove", { memberId: p.memberId }); await load(); })}>Remove</ConfirmButton>}<button type="button" className="underline" disabled={busy} onClick={() => run(async () => { setMade({ ...(await invite(call, keys.ring, p.memberId, sign?.root)), email: p.email }); await load(); })}>{p.state === "none" ? "Invite" : "New invite"}</button></span>}</li>)}</ul>
    </section>
  );
}
/** Build machines get the new key of their project right away. One that is missed gets it when an admin opens Builds. */
async function refreshAll(call, ring, trust) { try { const st = await call("status"); if (!st.runners || !trust) return; for (const p of await openProjects(ring, st.repos)) if (p.ring && !p.archived) await refreshMachines(call, p.ring, p.id, trust); } catch { /* Builds does it later */ } }
function RotateButton({ call, load, keys, run, busy, orgId, sign }) {
  const w = useWord(); const [done, setDone] = useState("");
  return <div className="space-y-2"><ConfirmButton className={ghost} disabled={busy} onConfirm={() => run(async () => { const r = await rotate(call, keys.ring); const k = { identity: keys.identity, ring: r.ring }; await saveKeys(orgId, k); await refreshAll(call, r.ring, sign?.trust); setDone(r.skipped.length ? `The key was changed. ${r.skipped.length} ${r.skipped.length === 1 ? "person needs" : "people need"} a new invite.` : `The ${w} key was changed. Everyone else carries on as before.`); await load(k); })}>Change the {w} key</ConfirmButton>{done && <p className="text-sm" role="status">{done}</p>}</div>;
}
/** Would the backup really work? People find out here, not on the day they need it. Nothing is changed or replaced. */
function Rehearsal({ status, call, load }) {
  const w = useWord(); const [on, setOn] = useState(false); const [pw, setPw] = useState(""); const [file, setFile] = useState(null); const [note, setNote] = useState(""); const [bad, setBad] = useState(""); const [busy, setBusy] = useState(false); const b = status.backups || {};
  const day = (t) => new Date(t).toLocaleDateString(undefined, { dateStyle: "medium" }); const old = (t) => t && Date.now() - new Date(t) > 180 * 86400_000; const late = [old(b.mine) && "your own backup file", old(b.company) && `the ${w} recovery file`].filter(Boolean);
  const go = async (e) => { e.preventDefault(); setBusy(true); setBad(""); setNote(""); try { const r = await rehearse(call, await openBackup(await file.text(), pw), status); setNote(`${r.role === "member" ? "Your own backup file" : `The ${w} recovery file`} works. It opened the keys and ${r.projects} ${r.projects === 1 ? "project" : "projects"}. Nothing was changed.`); setPw(""); await load(); } catch (x) { setBad(x.message); } setBusy(false); };
  return (
    <div className="space-y-2">
      {late.length > 0 && <p className="text-sm rounded-lg border border-amber-400 p-3">You haven&apos;t tested {late.join(" or ")} for more than six months. It takes a minute, and it is the only way back if this device is lost.</p>}
      {b.mine && <p className={muted}>Own backup file last tested {day(b.mine)}.{b.company && ` ${w === "company" ? "Company" : "Team"} recovery file last tested ${day(b.company)}.`}</p>}
      <button type="button" className={ghost} onClick={() => { setOn(!on); setNote(""); setBad(""); }}>Test a backup file</button>
      {on && <form className="space-y-2" onSubmit={go}><p className="text-sm">Choose {status.canManage ? `your own backup file or the ${w} recovery file` : "your backup file"} and type its password. This device tries it out. The file isn&apos;t sent anywhere.</p><label className="block text-sm">Password of the file<input type="password" className={`${field} w-full mt-1`} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="off" /></label><label className="block text-sm">File to test<input type="file" className="block mt-1" accept=".inayakey" onChange={(e) => setFile(e.target.files?.[0] || null)} /></label><button className={btn} disabled={busy || !pw || !file}>{busy ? "Trying it out..." : "Test it"}</button></form>}
      {note && <p className="text-sm" role="status">{note}</p>}{bad && <p className={danger} role="alert">{bad}</p>}
    </div>
  );
}
function Keys(kit) {
  const w = useWord(); const { status, keys, orgId, load, sign } = kit; const [show, setShow] = useState(false); const [ok, setOk] = useState("");
  return (
    <section className={panel}>
      <h2 className="font-semibold">Your key</h2><p className="text-sm">Your key is saved in this browser only. Your backup file brings it back anywhere else.</p>
      <div className="flex flex-wrap gap-2"><button type="button" className={ghost} onClick={() => { setShow(!show); setOk(""); }}>Make a new backup file</button><ConfirmButton className={ghost} onConfirm={async () => { await forgetKeys(orgId); await load(); }}>Remove my key from this browser</ConfirmButton></div>
      {show && <BackupStep title="New backup file" text="Your older backup files keep working too." name={fileName("inaya-code-my-key")} passwordLabel="A password for this file" make={(p) => makeBackup({ role: "member", identity: keys.identity, ring: keys.ring, root: sign?.root }, p)} onChecked={(b) => { if (b.identity.priv !== keys.identity.priv) throw new Error("That's a different file. Choose the one you just saved."); setShow(false); setOk("Your new backup file works."); }} />}{ok && <p className="text-sm" role="status">{ok}</p>}
      <Rehearsal {...kit} />
      {status.erx && status.canManage && <TellErx {...kit} devops={mayStart(status, "devops")} />}
      {status.canManage && <details><summary className="text-sm cursor-pointer">{w === "company" ? "Company" : "Team"} key (changed {epochOf(keys.ring)} time{epochOf(keys.ring) === 1 ? "" : "s"})</summary><div className="pt-2 space-y-2"><p className="text-sm">Change it when someone leaves or a device is lost. What was saved before stays readable to anyone who already had a copy and the old key.</p><RotateButton {...kit} /></div></details>}
    </section>
  );
}
