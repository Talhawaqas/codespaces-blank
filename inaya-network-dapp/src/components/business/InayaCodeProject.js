"use client";

// src/components/business/InayaCodeProject.js -- one Inaya Code project in the browser: files, history, compare, search.
// The encrypted parts are downloaded and opened here, on the person's own device. The server is never asked a question
// about the content: it can't answer one.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getObject, goBack, openVersion, readHead } from "../../lib/code/private/client.js";
import { lookForBigFiles } from "../../lib/code/private/bigfiles.js";
import { GitObjects, diffLines, hunks, isBinary, lfsPointer, textOf } from "../../lib/code/private/gitread.js";
import { checkCode } from "../../lib/code/private/trust.js";
import { remember, seen } from "../../lib/code/private/device.js";
import { Dates } from "./InayaCodeErx";
import { Builds } from "./InayaCodeBuilds";
import { Access, Items, Protection, findNumber } from "./InayaCodeTogether";
import { mayStart } from "./InayaCodeLevel";
import { btn, danger, field, ghost, muted, panel, sizeText } from "./inayaCodeStyles";

const BROWSER_MAX = 250 * 1024 * 1024;
const when = (t) => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
function save(parts, name) { const url = URL.createObjectURL(new Blob(parts, { type: "application/octet-stream" })); const a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000); }

export default function InayaCodeProject({ orgId, sign, call, ring, vaultId, project, onBack, onClone, canDelete, onDelete, status, reloadStatus, start }) {
  const [state, setState] = useState({ note: "Getting the encrypted project..." });
  const [ref, setRef] = useState("");
  const [tab, setTab] = useState(start ? (["issues", "builds"].includes(start.kind) ? start.kind : "reviews") : "files");
  const [file, setFile] = useState(null);
  const [commit, setCommit] = useState(null);
  const [again, setAgain] = useState(0);
  const parts = useRef({ git: new GitObjects(), done: new Set() }); const [item, setItem] = useState(start?.item || null);
  const [saved, setSaved] = useState(null); // who saved the newest version
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const head = await readHead(call, ring, project.id, await seen(vaultId, project.id), sign?.trust); await remember(vaultId, project.id, head); if (live && head.gen) setSaved({ ...head.saved, code: await checkCode(project.id, head.gen, head.hash) });
        const { refs, packs, head: main } = head.manifest; if (!Object.keys(refs).length) { if (live) setState({ empty: true }); return; }
        const all = packs.reduce((n, p) => n + p.size, 0); if (all > BROWSER_MAX) { if (live) setState({ error: `This project is ${sizeText(all)}, which is too big to open in a browser. Use the Inaya Code app instead.` }); return; }
        const { git, done } = parts.current; const todo = packs.filter((p) => !done.has(p.id)); const total = todo.reduce((n, p) => n + p.size, 0); let got = 0; // what this page already has isn't fetched twice
        for (const p of todo) { const all = new Uint8Array(p.size); let at = 0; await getObject(call, ring, project.id, { id: p.id }, (b) => { all.set(b, at); at += b.length; got += b.length; if (live) setState({ note: `Getting and opening on this device: ${Math.round((100 * got) / total)}%` }); }); if (!live) return; await git.addPack(all); done.add(p.id); }
        if (live) { setState({ git, refs, head }); setRef((r) => (refs[r] ? r : refs[main] ? main : Object.keys(refs)[0])); }
      } catch (e) { if (live) setState({ error: e.message }); }
    })();
    return () => { live = false; };
  }, [call, ring, vaultId, project.id, again, sign]);

  const { git, refs } = state; const tip = useMemo(() => (git && ref ? git.commit(refs[ref]) : null), [git, refs, ref]);
  const names = refs ? Object.keys(refs).sort() : []; const short = (r) => r.replace(/^refs\/(heads|tags)\//, "");
  const go = (t) => { setTab(t); setFile(null); setCommit(null); setItem(null); }; const together = !!(status?.reviews && sign?.me && sign.trust && state.head);
  const refresh = useCallback(async () => { const head = await readHead(call, ring, project.id, await seen(vaultId, project.id), sign?.trust); await remember(vaultId, project.id, head); if (head.manifest.packs.every((p) => parts.current.done.has(p.id))) setState((s) => ({ ...s, head, refs: head.manifest.refs })); else setAgain((n) => n + 1); }, [call, ring, vaultId, project.id, sign]);
  const k = { team: mayStart(status, "team"), devops: mayStart(status, "devops"), builds: !!(together && status?.runners), call, ring, project, sign, git, head: state.head, refresh, reloadStatus, Changes, item, openItem: setItem, canWrite: project.access !== "read" && !project.archived, canManage: !!status?.canManage, owner: !!status?.owner, goTo: async (n) => { try { const f = await findNumber(call, project.id, n); if (f) { setTab(f.type === "review" ? "reviews" : "issues"); setItem(f.id); } } catch { /* stays where it is */ } } };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 justify-between">
        <div className="min-w-0"><button type="button" className="text-sm underline" onClick={onBack}>All projects</button><h2 className="font-semibold text-lg break-words">{project.name}</h2>{project.description && <p className={muted}>{project.description}</p>}</div>
        <button type="button" className={ghost} onClick={onClone}>Work on this project</button>
      </div>
      {sign?.trust && saved && <SavedBy saved={saved} sign={sign} />}
      {state.note && <p className={muted} role="status">{state.note}</p>}
      {state.error && <p className={danger} role="alert">{state.error}{canDelete && !git && !project.archived && " If this version was damaged, you can go back to an earlier one below."}</p>}
      {state.empty && <div className={panel}><p>Nothing here yet.</p><p className={muted}>Send your first version from the Inaya Code app: choose &quot;Get on this computer&quot;, add your files, then &quot;Save and send&quot;.</p></div>}
      {tip && (
        <>
          <div className="flex flex-wrap gap-2 items-center">
            <select className={field} aria-label="Branch or version" value={ref} onChange={(e) => { setRef(e.target.value); setFile(null); setCommit(null); }}>{names.map((r) => <option key={r} value={r}>{short(r)}{r.startsWith("refs/tags/") ? " (version)" : ""}</option>)}</select>
            <div role="tablist" className="flex flex-wrap gap-1">{[["files", "Files"], ["history", "History"], ["compare", "Compare"], ["search", "Search"], ...(together ? [["reviews", "Reviews"], ["issues", "Issues"]] : []), ...(together && status?.runners ? [["builds", "Builds"]] : [])].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`${ghost} ${tab === k ? "!border-[var(--inaya-accent)] font-semibold" : ""}`} onClick={() => go(k)}>{l}</button>)}</div>
          </div>
          {together && (tab === "reviews" || tab === "issues") ? <Items key={tab} k={k} type={tab === "reviews" ? "review" : "issue"} />
            : k.builds && tab === "builds" ? <Builds k={k} tip={tip} at={ref} />
            : file ? <FileView git={git} file={file} onBack={() => setFile(null)} call={call} ring={ring} repoId={project.id} />
            : commit ? <Changes git={git} from={commit.parents[0] && git.has(commit.parents[0]) ? git.commit(commit.parents[0]).tree : null} to={commit.tree} title={commit.message.split("\n")[0]} sub={`${commit.author}, ${when(commit.at)}`} rest={commit.message.split("\n").slice(1).join("\n").trim()} onBack={() => setCommit(null)} />
              : tab === "files" ? <Tree key={tip.oid} git={git} tip={tip} onOpen={setFile} />
                : tab === "history" ? <History git={git} tip={tip} onOpen={setCommit} />
                  : tab === "compare" ? <Compare git={git} refs={refs} names={names} short={short} current={ref} />
                    : <Search git={git} tip={tip} onOpen={setFile} />}
        </>
      )}
      {together && status?.erx && <Dates k={k} orgId={orgId} />}
      {together && canDelete && !project.archived && sign.manager && <Protection k={k} />}
      {status?.reviews && canDelete && sign && <Access k={k} />}
      {canDelete && !project.archived && !state.empty && <Versions trust={sign?.trust} me={sign?.me} call={call} ring={ring} repoId={project.id} onDone={() => { setState({ note: "Getting the encrypted project..." }); setFile(null); setCommit(null); setAgain((n) => n + 1); }} />}
      {canDelete && !project.archived && !state.empty && <BigFiles call={call} ring={ring} vaultId={vaultId} project={project} trust={sign?.trust} />}
      {canDelete && <Delete name={project.name} onDelete={onDelete} />}
    </div>
  );
}

/** Earlier versions, for the owner and admins. Going back saves the old version again as the newest, so it can be undone too. */
function Versions({ me, trust, call, ring, repoId, onDone }) {
  const [list, setList] = useState(null); const [info, setInfo] = useState({}); const [n, setN] = useState(10); const [pick, setPick] = useState(null); const [note, setNote] = useState(""); const [bad, setBad] = useState(""); const [busy, setBusy] = useState(false);
  const exact = (t) => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
  // Which versions are good is checked here, on this device: the server can't tell.
  useEffect(() => { let live = true; (async () => { for (const v of (list || []).slice(0, n)) { if (!live) return; let r; try { const m = await openVersion(call, ring, repoId, v.gen); r = { branches: Object.keys(m.refs).filter((x) => x.startsWith("refs/heads/")).length }; } catch { r = { broken: true }; } if (live) setInfo((x) => ({ ...x, [v.gen]: r })); } })(); return () => { live = false; }; }, [list, n, call, ring, repoId]);
  const load = async () => { setBad(""); try { setList((await call("versions", { repoId })).versions); } catch (e) { setBad(e.message); } };
  const go = async () => { setBusy(true); setBad(""); setNote(""); try { await goBack(call, ring, repoId, pick, me, trust); setPick(null); setNote("Done. The project is back to that version."); onDone(); await load(); } catch (e) { setBad(e.message); } setBusy(false); };
  return (
    <details className={panel} onToggle={(e) => { if (e.currentTarget.open && !list) load(); }}><summary className="text-sm cursor-pointer">Earlier versions</summary>
      <div className="space-y-2 pt-2">
        <p className="text-sm">If something was overwritten or removed by mistake, you can go back. Versions from the last 30 days are kept. In a very busy project some may be removed sooner. They don&apos;t count towards your storage.</p>
        {!list && !bad && <p className={muted} role="status">Loading...</p>}
        {list?.length === 0 && <p className={muted}>No earlier versions yet.</p>}
        {list?.length > 0 && <ul className="divide-y divide-[var(--inaya-overlay-10)] max-h-80 overflow-y-auto">{list.slice(0, n).map((v) => <li key={v.gen} className="py-2 flex flex-wrap gap-2 items-center justify-between"><span className="text-sm">In use until {exact(v.until)}<span className={`${muted} block`}>{!info[v.gen] ? "Checking..." : info[v.gen].broken ? "Damaged: this one can't be opened" : `Good, ${info[v.gen].branches} ${info[v.gen].branches === 1 ? "branch" : "branches"}`}{v.savedAt && `, saved ${exact(v.savedAt)}`}</span></span>{!info[v.gen] || info[v.gen].broken ? null : pick === v.gen ? <span className="flex flex-wrap gap-2"><button type="button" className={btn} disabled={busy} onClick={go}>{busy ? "Going back..." : "Yes, go back"}</button><button type="button" className={ghost} disabled={busy} onClick={() => setPick(null)}>Cancel</button></span> : <button type="button" className={ghost} disabled={busy} onClick={() => { setPick(v.gen); setNote(""); }}>Go back to this version</button>}</li>)}</ul>}
        {list?.length > n && <button type="button" className={ghost} onClick={() => setN(n + 20)}>Show older versions</button>}
        {pick !== null && <p className="text-sm">All branches will be as they were then. Newer work stays in this list, so you can return to it. Tell your team first: they should get the project again before they continue.</p>}
        {note && <p className="text-sm" role="status">{note}</p>}{bad && <p className={danger} role="alert">{bad}</p>}
      </div>
    </details>
  );
}

/** Big files nobody uses any more. Two looks, 30 days apart, both on this device, and a person's yes before anything goes. */
function BigFiles({ call, ring, vaultId, project, trust }) {
  const [found, setFound] = useState(null); const [idle, setIdle] = useState(project.idle || null); const [note, setNote] = useState(""); const [bad, setBad] = useState(""); const [busy, setBusy] = useState(false);
  const day = (t) => new Date(t).toLocaleDateString(undefined, { dateStyle: "medium" }); const readyOn = (t) => new Date(+new Date(t) + 30 * 86400_000); const count = (n) => `${n} big ${n === 1 ? "file" : "files"}`; const bytes = (l) => sizeText(l.reduce((n, f) => n + f.size, 0));
  const run = async (fn) => { setBusy(true); setBad(""); try { await fn(); } catch (e) { setNote(""); setBad(e.message); } setBusy(false); };
  const look = () => run(async () => { setFound(null); setNote("Looking through the project on this device..."); setFound(await lookForBigFiles(call, ring, project.id, { seen: await seen(vaultId, project.id), trust, onProgress: (x) => setNote(`Looking through the project on this device: ${Math.round(100 * x)}%`) })); setNote(""); });
  const send = (action) => run(async () => { const r = await call(action, { repoId: project.id, gen: found.gen, unused: found.unused.map((f) => f.alias) }); setIdle(r.idle); setFound(null); setNote(action === "big.remove" ? `Removed ${count(r.files)} (${sizeText(r.bytes)}).` : "Noted. Nothing was removed yet."); });
  const ready = found?.unused.filter((f) => f.idle && readyOn(f.idle) <= new Date()) || []; const fresh = found?.unused.filter((f) => !f.idle) || []; const waiting = (found?.unused.length || 0) - ready.length - fresh.length;
  return (
    <details className={panel}><summary className="text-sm cursor-pointer">Big files nobody uses{idle ? ` (${count(idle.n)} noted, ${sizeText(idle.bytes)})` : ""}</summary>
      <div className="space-y-2 pt-2">
        <p className="text-sm">Big files stay stored after they were deleted from the project, because older versions may need them. Here you can remove the ones that no branch and no earlier version uses. We can&apos;t see which ones those are, so this device looks. They are removed only after 30 days and a second look.</p>
        {idle && <p className="text-sm">{count(idle.n)} noted as unused. {readyOn(idle.since) <= new Date() ? "Look again now to remove the ones that waited 30 days." : `Come back on ${day(readyOn(idle.since))} to remove them.`}</p>}
        <button type="button" className={ghost} disabled={busy} onClick={look}>{busy && !found ? "Looking..." : "Look for unused big files"}</button>
        {found && <p className="text-sm" role="status">{count(found.files.length)} stored ({bytes(found.files)}). {found.unused.length ? `${found.unused.length} not used any more (${bytes(found.unused)}).` : "All of them are in use."}{waiting > 0 && ` ${waiting} still waiting for the 30 days.`}{found.missing > 0 && ` ${count(found.missing)} that the project mentions ${found.missing === 1 ? "was" : "were"} never sent here. Ask the person who added ${found.missing === 1 ? "it" : "them"} to send again.`}</p>}
        {fresh.length > 0 && <button type="button" className={btn} disabled={busy} onClick={() => send("big.mark")}>Note {count(fresh.length)} as unused</button>}
        {ready.length > 0 && <div className="space-y-2"><p className="text-sm">{count(ready.length)} ({bytes(ready)}) waited 30 days and {ready.length === 1 ? "is" : "are"} still not used. Removed files can&apos;t be brought back.</p><button type="button" className="px-4 py-2 min-h-[40px] rounded-lg bg-red-700 text-white text-sm font-medium disabled:opacity-50" disabled={busy} onClick={() => send("big.remove")}>Remove {count(ready.length)} for good</button></div>}
        {note && <p className="text-sm" role="status">{note}</p>}{bad && <p className={danger} role="alert">{bad}</p>}
      </div>
    </details>
  );
}

/** Deleting needs the project's name typed in full: there is no way back, not even through us. */
function Delete({ name, onDelete }) {
  const [typed, setTyped] = useState(""); const [busy, setBusy] = useState(false); const [bad, setBad] = useState("");
  const go = async (e) => { e.preventDefault(); setBusy(true); setBad(""); try { await onDelete(typed); } catch (x) { setBad(x.message); setBusy(false); } };
  return (
    <details className={panel}><summary className="text-sm cursor-pointer">Delete this project</summary>
      <form className="space-y-2 pt-2" onSubmit={go}>
        <p className="text-sm">This removes every file of the project, earlier versions included, from our storage and destroys the project&apos;s key, so any copy left somewhere can&apos;t be opened again. <b>Nobody can bring it back, and that includes us.</b> Copies people already have on their own computers stay there. The key also disappears from our database backups within 14 days.</p>
        <label className="block text-sm">Type <b className="break-all">{name}</b> to confirm<input className={`${field} w-full mt-1`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} /></label>
        <button className="px-4 py-2 min-h-[40px] rounded-lg bg-red-700 text-white text-sm font-medium disabled:opacity-50" disabled={busy || typed.trim() !== name}>{busy ? "Deleting..." : "Delete for good"}</button>
        {bad && <p className={danger} role="alert">{bad}</p>}
      </form>
    </details>
  );
}

function Tree({ git, tip, onOpen }) {
  const [path, setPath] = useState([]); const last = git.commit(tip.oid);
  const oid = path.length ? path.at(-1).oid : tip.tree; const list = [...git.tree(oid)].sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
  return (
    <div className={panel}>
      <p className={muted}>Last change: {last.message.split("\n")[0]} ({last.author}, {when(last.at)})</p>
      <nav aria-label="Folder" className="text-sm break-words"><button type="button" className="underline" onClick={() => setPath([])}>Top folder</button>{path.map((p, i) => <span key={p.oid + i}> / <button type="button" className="underline" onClick={() => setPath(path.slice(0, i + 1))}>{p.name}</button></span>)}</nav>
      <ul className="divide-y divide-[var(--inaya-overlay-10)]">{list.map((e) => <li key={e.name}><button type="button" disabled={e.mode === "160000"} className="w-full text-left py-2 text-sm break-all hover:underline" onClick={() => (e.dir ? setPath([...path, e]) : onOpen({ path: [...path.map((p) => p.name), e.name].join("/"), oid: e.oid }))}><span aria-hidden="true">{e.dir ? "📁" : "📄"}</span> {e.name}{e.dir ? "/" : ""}</button></li>)}</ul>
    </div>
  );
}

function FileView({ git, file, onBack, call, ring, repoId }) {
  const [note, setNote] = useState(""); const data = useMemo(() => git.blob(file.oid), [git, file.oid]); const big = lfsPointer(data); const name = file.path.split("/").at(-1); const lineRef = useRef(null);
  useEffect(() => { lineRef.current?.scrollIntoView({ block: "center" }); }, [file]);
  const getBig = async () => { try { const parts = []; let n = 0; await getObject(call, ring, repoId, { oid: big.oid }, (b) => { parts.push(b); n += b.length; setNote(`Getting and opening on this device: ${Math.round((100 * n) / (big.size || 1))}%`); }); save(parts, name); setNote("Saved to your downloads."); } catch (e) { setNote(e.message); } };
  const lines = !big && !isBinary(data) && data.length < 3e6 ? textOf(data).split("\n") : null;
  return (
    <div className={panel}>
      <div className="flex flex-wrap gap-2 justify-between items-center"><div className="min-w-0"><button type="button" className="text-sm underline" onClick={onBack}>Back</button><p className="font-medium break-all">{file.path}</p><p className={muted}>{sizeText(big ? big.size : data.length)}</p></div><button type="button" className={ghost} onClick={() => (big ? getBig() : save([data], name))}>Download</button></div>
      {note && <p className={muted} role="status">{note}</p>}
      {lines ? <Code>{lines.slice(0, 5000).map((l, i) => <tr key={i} ref={file.line === i + 1 ? lineRef : null} className={file.line === i + 1 ? "bg-amber-400/20" : ""}><td className="select-none text-right pr-3 opacity-50 align-top">{i + 1}</td><td className="whitespace-pre-wrap break-all">{l || " "}</td></tr>)}</Code> : <p className={muted}>{big ? "This is a big file. Download it to open it." : "This file can't be shown as text. Download it to open it."}</p>}
      {lines?.length > 5000 && <p className={muted}>Showing the first 5,000 lines. Download the file to see the rest.</p>}
    </div>
  );
}
const Code = ({ children }) => <div className="overflow-x-auto rounded-lg border border-[var(--inaya-overlay-10)]"><table className="w-full text-xs font-mono leading-5"><tbody>{children}</tbody></table></div>;

function History({ git, tip, onOpen }) {
  const [n, setN] = useState(50); const list = useMemo(() => git.history(tip.oid, n + 1), [git, tip.oid, n]);
  return <div className={panel}><ul className="divide-y divide-[var(--inaya-overlay-10)]">{list.slice(0, n).map((c) => <li key={c.oid}><button type="button" className="w-full text-left py-2" onClick={() => onOpen(c)}><span className="block text-sm font-medium break-words">{c.message.split("\n")[0] || "(no message)"}</span><span className={muted}>{c.author}, {when(c.at)} · <code>{c.oid.slice(0, 8)}</code></span></button></li>)}</ul>{list.length > n && <button type="button" className={ghost} onClick={() => setN(n + 100)}>Show more</button>}</div>;
}

function Compare({ git, refs, names, short, current }) {
  const other = names.find((n) => n !== current) || current; const [a, setA] = useState(other); const [b, setB] = useState(current); const pick = (v, set, label) => <label className="text-sm">{label} <select className={field} value={v} onChange={(e) => set(e.target.value)}>{names.map((n) => <option key={n} value={n}>{short(n)}</option>)}</select></label>;
  return <div className="space-y-3"><div className="flex flex-wrap gap-3">{pick(a, setA, "From")}{pick(b, setB, "To")}</div>{a === b ? <p className={muted}>Choose two different branches or versions.</p> : <Changes key={a + b} git={git} from={git.commit(refs[a]).tree} to={git.commit(refs[b]).tree} title={`${short(a)} to ${short(b)}`} />}</div>;
}
function Changes({ git, from, to, title, sub, rest, onBack, talk }) {
  const list = useMemo(() => git.changes(from, to), [git, from, to]); const [n, setN] = useState(20);
  return (
    <div className="space-y-3">
      <div className={panel}>{onBack && <button type="button" className="text-sm underline" onClick={onBack}>Back</button>}<p className="font-medium break-words">{title}</p>{sub && <p className={muted}>{sub}</p>}{rest && <p className="text-sm whitespace-pre-wrap break-words">{rest}</p>}<p className={muted}>{list.length === 0 ? "No differences." : `${list.length} file${list.length === 1 ? "" : "s"} changed`}</p></div>
      {list.slice(0, n).map((c) => <FileChange key={c.path} git={git} c={c} talk={talk} />)}{list.length > n && <button type="button" className={ghost} onClick={() => setN(n + 50)}>Show more files</button>}
    </div>
  );
}
/** talk = { notes, add, busy, who }: comments next to a line, in reviews. */
function LineTalk({ talk, notes, onAdd, open, onClose }) {
  const [text, setText] = useState(""); if (!notes.length && !open) return null;
  return <tr><td colSpan={3} className="p-2 font-sans">{notes.map((n) => <div key={n.id} className="border-l-2 border-[var(--inaya-overlay-10)] pl-2 mb-2"><span className={muted}>{talk.who(n)}, {when(n.at)}</span><p className="text-sm whitespace-pre-wrap break-words">{n.said.text}</p></div>)}{open && <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); await onAdd(text); setText(""); onClose(); }}><label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Comment on this line</span><textarea autoFocus className={`${field} w-full`} aria-label="Comment on this line" value={text} onChange={(e) => setText(e.target.value)} /></label><div className="flex gap-2"><button className={btn} disabled={talk.busy || !text.trim()}>Comment</button><button type="button" className={ghost} onClick={onClose}>Cancel</button></div></form>}</td></tr>;
}
function FileChange({ git, c, talk }) {
  const [at, setAt] = useState(null); const side = (l) => (l.t === "-" ? "-" : "+"); const line = (l) => (l.t === "-" ? l.a : l.b); const on = (l) => (talk?.notes || []).filter((n) => n.said.path === c.path && n.said.side === side(l) && n.said.line === line(l));
  const rows = useMemo(() => { try { const [x, y] = [c.from ? git.blob(c.from) : new Uint8Array(), c.to ? git.blob(c.to) : new Uint8Array()]; if (isBinary(x) || isBinary(y) || x.length + y.length > 4e6 || lfsPointer(x) || lfsPointer(y)) return null; const d = diffLines(textOf(x), textOf(y)); return d && hunks(d); } catch { return null; } }, [git, c]);
  return <div className={panel}><p className="text-sm font-medium break-all">{c.path} <span className={muted}>({c.kind === "added" ? "new" : c.kind === "removed" ? "deleted" : "changed"})</span></p>{!rows ? <p className={muted}>These changes can&apos;t be shown as text.</p> : <Code>{rows.slice(0, 1500).map((l, i) => (l ? <Fragment key={i}><tr className={l.t === "+" ? "bg-green-500/15" : l.t === "-" ? "bg-red-500/15" : ""}><td className="select-none text-right pr-2 opacity-50 align-top">{l.a || ""}</td><td className="select-none text-right pr-2 opacity-50 align-top">{talk ? <button type="button" className="underline" aria-label={`Comment on line ${line(l)}`} onClick={() => setAt(i)}>{l.b || "+"}</button> : l.b || ""}</td><td className="whitespace-pre-wrap break-all">{l.t} {l.s}</td></tr>{talk && <LineTalk talk={talk} notes={on(l)} open={at === i} onClose={() => setAt(null)} onAdd={(text) => talk.add({ text, path: c.path, side: side(l), line: line(l) })} />}</Fragment> : <tr key={i}><td colSpan={3} className="opacity-50 text-center">...</td></tr>))}</Code>}{rows?.length > 1500 && <p className={muted}>Only the first part of this change is shown.</p>}</div>;
}
function Search({ git, tip, onOpen }) {
  const [q, setQ] = useState(""); const [found, setFound] = useState(null);
  return <div className={panel}><form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (q.trim()) setFound(git.search(tip.tree, q.trim())); }}><input className={`${field} flex-1 min-w-0`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find in this project" aria-label="Find in this project" /><button className={btn}>Search</button></form><p className={muted}>The search runs on this device. What you search for is not sent anywhere.</p>{found && (found.length === 0 ? <p className="text-sm">Nothing found.</p> : <><p className={muted}>{found.length >= 200 ? "First 200 results" : `${found.length} result${found.length === 1 ? "" : "s"}`}</p><ul className="divide-y divide-[var(--inaya-overlay-10)]">{found.map((f, i) => <li key={i}><button type="button" className="w-full text-left py-2 text-sm" onClick={() => onOpen({ path: f.path, oid: git.files(tip.tree).get(f.path).oid, line: f.line })}><span className="block break-all">{f.path}{f.line ? `, line ${f.line}` : ""}</span>{f.text && <code className={`${muted} break-all`}>{f.text.trim().slice(0, 160)}</code>}</button></li>)}</ul></>)}</div>;
}
function SavedBy({ saved, sign }) {
  const name = sign.list.signers.find((x) => x.memberId === saved.by)?.name || "someone who left"; const at = saved.at && new Date(saved.at).toLocaleString();
  return <details className="text-sm"><summary className="cursor-pointer">{saved.state === "signed" ? `Saved by ${name}, ${at}. Signature checked.` : saved.state === "unknown" ? "Not confirmed: the newest version was saved with a signing key that the owner or an admin hasn't confirmed." : "The newest version isn't signed. It was saved with an older app."}</summary><p className="pt-1">Check code: <code>{saved.code}</code></p><p className={muted}>On a new device, compare this code with a colleague by phone. The same code means you both have the same version.</p></details>;
}
