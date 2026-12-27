"use client";

// src/components/business/SecurityReview.js -- the Security Score page (src/lib/securityReview.js): the score and what to do next, people
// who left, roles that should be apart, keys and connected apps, outside accountants, who sees costs, and from where the company opens.
import { useCallback, useEffect, useState } from "react";

const card = "rounded-2xl border border-[var(--inaya-overlay-10)] p-4 space-y-3";
const small = "min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold border border-[var(--inaya-overlay-15)] text-[var(--inaya-text-primary)] disabled:opacity-40";
const main = "min-h-[40px] px-4 py-2 rounded-lg text-sm font-bold bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40";
const field = "min-h-[40px] rounded-lg border border-[var(--inaya-overlay-15)] bg-transparent px-3 py-2 text-sm text-[var(--inaya-text-primary)]";
const muted = "text-xs text-[var(--inaya-text-muted)]"; const head = "text-[var(--inaya-text-primary)] font-bold text-sm";
const row = "flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--inaya-overlay-10)] px-3 py-2 text-sm text-[var(--inaya-text-primary)]";
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : null);
const MARK = { good: ["✓", "text-emerald-400", "Good"], some: ["!", "text-amber-400", "Could be better"], bad: ["✕", "text-red-400", "Needs work"] };
const STATE = { invited: "Invited, not joined yet", active: "Has access", ended: "Ended" };

export default function SecurityReview({ orgId, onNavigate }) {
  const [d, setD] = useState(null); const [error, setError] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState(false); const [sure, setSure] = useState(null);
  const [inv, setInv] = useState({ email: "", kind: "accountant", days: 30 }); const [places, setPlaces] = useState(null);
  const load = useCallback(async (fresh) => { const r = await fetch(`/api/orgs/security-review?orgId=${orgId}`); const x = await r.json().catch(() => ({})); if (!r.ok) { setError(x.error || "Couldn't load this."); return; } setD(x); setPlaces((p) => p && !fresh ? p : { on: x.places.on, countries: x.places.countries.join(", "), networks: x.places.networks.join(", ") }); }, [orgId]);
  useEffect(() => { setD(null); load(true); }, [load]);
  async function act(body, done) {
    setBusy(true); setError(""); setNote(""); setSure(null);
    try { const r = await fetch("/api/orgs/security-review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, ...body }) }); const x = await r.json().catch(() => ({})); if (!r.ok) throw new Error(x.error || "That didn't work."); setNote(typeof done === "function" ? done(x) : done); await load(body.action === "places"); return true; } catch (e) { setError(e.message); return false; } finally { setBusy(false); }
  }
  if (!d) return error ? <p className="text-red-400 text-sm" role="alert">{error}</p> : <p className={muted}>Checking your company…</p>;
  const list = (t) => t.split(/[\s,;]+/).filter(Boolean); const before = d.history.length > 1 ? d.history.at(-2).score : null; const todo = d.checks.filter((c) => c.todo);
  const ask = (id, label, go) => (sure === id ? <span className="flex gap-2"><button type="button" disabled={busy} className={`${small} text-red-400`} onClick={go}>Yes, {label.toLowerCase()}</button><button type="button" className={small} onClick={() => setSure(null)}>No</button></span> : <button type="button" disabled={busy} className={small} onClick={() => setSure(id)}>{label}</button>);
  return (
    <div className="space-y-5 max-w-3xl">
      <div aria-live="polite" className="fixed z-50 inset-x-4 bottom-24 sm:left-auto sm:right-6 sm:bottom-24 sm:w-96 pointer-events-none">{(error || note) && <div className="pointer-events-auto flex items-start gap-3 rounded-xl border border-[var(--inaya-border)] bg-[var(--inaya-surface)] px-4 py-3 text-sm text-[var(--inaya-text-primary)] shadow-lg"><span className="flex-1">{error || note}</span><button type="button" aria-label="Close message" className="font-bold px-1" onClick={() => { setError(""); setNote(""); }}>✕</button></div>}</div>

      <section className={card} aria-label="Score">
        <div className="flex flex-wrap items-center gap-5">
          <div className="text-[var(--inaya-text-primary)]"><span className="text-5xl font-extrabold">{d.score}</span><span className={muted}> of 100</span></div>
          <div className="flex-1 min-w-[220px]">
            <p className={head}>{todo.length ? `${todo.length} thing${todo.length === 1 ? "" : "s"} to improve` : "Nothing to do right now"}</p>
            <p className={`${muted} mt-1`}>The score measures how your own company is set up in Inaya. It is not a certificate.{before !== null && before !== d.score ? ` Last week it was ${before}.` : ""}</p>
          </div>
        </div>
        <ul className="space-y-2">{d.checks.map((c) => <li key={c.id} className={row}><span className="flex gap-3 min-w-0 flex-1"><b className={MARK[c.state][1]} aria-label={MARK[c.state][2]}>{MARK[c.state][0]}</b><span className="min-w-0">{c.title}<span className={`block ${muted}`}>{c.text}{c.todo ? ` ${c.todo}` : ""}</span></span></span><span className="flex items-center gap-2"><span className={muted}>{c.points} / {c.of}</span>{c.todo && c.view && <button type="button" className={small} onClick={() => onNavigate?.(c.view)}>Open</button>}</span></li>)}</ul>
        {d.backup && <p className={muted}>Inaya&apos;s own backup: last made on {day(d.backup.at)}{d.backup.readBack === true ? ". It was read back, rebuilt and compared: every record was there." : d.backup.readBack === false ? ". The test of reading it back did not pass; Inaya has been told." : "."}</p>}
        <label className="flex items-center gap-2 text-sm text-[var(--inaya-text-primary)]"><input type="checkbox" checked={d.weekly} disabled={!d.isOwner || busy} onChange={(e) => act({ action: "weekly", on: e.target.checked }, e.target.checked ? "You will get an email every Monday." : "The Monday email is off.")} />Email the owner this score every Monday{!d.isOwner && <span className={muted}>(only the owner can change this)</span>}</label>
      </section>

      <section className={card} aria-label="People who left">
        <h3 className={head}>People who left</h3>
        {d.leavers.length === 0 ? <p className={muted}>Nobody who left has anything open. People are found here when HR marks them as left, or when their access ended.</p> : d.leavers.map((p) => <div key={p.email} className={row}><span className="min-w-0 break-words">{p.name || p.email}<span className={`block ${muted}`}>{p.name ? `${p.email}. ` : ""}{p.items.join(". ")}.</span></span>{p.canClose && ask(`left:${p.email}`, "Close access", () => act({ action: "close-leaver", email: p.email }, "Access closed: signed out, keys and shared links ended."))}</div>)}
      </section>

      <section className={card} aria-label="Roles that should be apart">
        <h3 className={head}>Roles that should be apart</h3>
        {d.conflicts.length === 0 ? <p className={muted}>Nobody holds two roles that should be with two people. Owners and admins hold every role, so keep them few.</p> : d.conflicts.map((c) => <div key={c.email + c.id} className={row}><span className="min-w-0">{c.email}<span className="block text-xs text-amber-400">{c.title}</span><span className={`block ${muted}`}>{c.risk} {c.fix}</span></span></div>)}
      </section>

      <section className={card} aria-label="Keys and connected apps">
        <h3 className={head}>Keys and connected apps</h3>
        <p className={muted}>Everything that can reach your company&apos;s data without a person signing in. The keys themselves are never shown.</p>
        {d.connections.length === 0 && <p className={muted}>There are none.</p>}
        <div className="space-y-2 max-h-[30rem] overflow-y-auto">{d.connections.map((c) => <div key={c.id} className={row}><span className="min-w-0 break-words flex-1">{c.name}<span className={`block ${muted}`}>{c.type}{c.by ? `, by ${c.by}` : ""}{c.at ? `, ${day(c.at)}` : ""}. {c.canWrite === true ? "Can change data. " : c.canWrite === false ? "Only reads or sends. " : ""}{c.lastUsed ? `Last used ${day(c.lastUsed)}. ` : c.tracksUse ? "Not used yet. " : ""}{c.expires ? `Ends ${day(c.expires)}.` : ""}</span>{c.warn && <span className="block text-xs text-amber-400">{c.warn}</span>}</span>{c.end ? ask(c.id, "End it", () => act({ action: "end-connection", id: c.id }, "Ended. It can't be used any more.")) : <button type="button" className={small} onClick={() => onNavigate?.("infrastructure")}>Open</button>}</div>)}</div>
      </section>

      <section className={card} aria-label="Accountant or auditor from outside">
        <h3 className={head}>Accountant or auditor from outside</h3>
        <p className={muted}>They see your books and reports and nothing else, and their access ends by itself. An accountant can prepare entries but never approve or pay. An auditor only reads. They count as one user while they are in.</p>
        <form className="flex flex-wrap gap-2" onSubmit={async (e) => { e.preventDefault(); if (await act({ action: "invite", ...inv }, (x) => (x.emailSent ? `Invitation sent. Access ends on ${day(x.endsAt)}.` : "Invited, but the email could not be sent. Try again in a moment."))) setInv({ ...inv, email: "" }); }}>
          <input type="email" required placeholder="name@theirfirm.com" aria-label="Their email" value={inv.email} onChange={(e) => setInv({ ...inv, email: e.target.value })} className={`${field} flex-1 min-w-[200px]`} />
          <select aria-label="What they do" value={inv.kind} onChange={(e) => setInv({ ...inv, kind: e.target.value })} className={field}><option value="accountant">Accountant</option><option value="auditor">Auditor</option></select>
          <select aria-label="For how long" value={inv.days} onChange={(e) => setInv({ ...inv, days: Number(e.target.value) })} className={field}>{d.days.map((n) => <option key={n} value={n}>{n} days</option>)}</select>
          <button type="submit" disabled={busy} className={main}>Invite</button>
        </form>
        {d.outside.map((p) => <div key={p.email} className={row}><span className="min-w-0 break-words">{p.email}<span className={`block ${muted}`}>{p.kind === "auditor" ? "Auditor" : "Accountant"}. {STATE[p.state]}{p.state === "ended" ? "" : `, until ${day(p.endsAt)}`}.</span></span>{p.state !== "ended" && <span className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={small} onClick={() => act({ action: "extend", email: p.email, days: inv.days }, (x) => `Access now ends on ${day(x.endsAt)}.`)}>{inv.days} days from today</button>{ask(`out:${p.email}`, "End now", () => act({ action: "end-outside", email: p.email }, "Access ended."))}</span>}</div>)}
      </section>

      <section className={card} aria-label="Who sees what things cost">
        <h3 className={head}>Who sees what things cost</h3>
        <label className="flex items-start gap-2 text-sm text-[var(--inaya-text-primary)]"><input type="checkbox" className="mt-1" checked={d.costs.hide} disabled={!d.isOwner || busy} onChange={(e) => act({ action: "costs", hide: e.target.checked, shopManagers: d.costs.shopManagers }, e.target.checked ? "Costs and margins are hidden from everyone else." : "Everyone sees what their role showed before.")} /><span>Hide cost prices and margins<span className={`block ${muted}`}>Only the owner, admins, finance and department managers see them, on products, stock, manufacturing, shop reports and Power BI. Purchase orders, supplier quotes, restaurant recipes and repair jobs keep their costs for the people who work with them.</span></span></label>
        {d.costs.hide && <label className="flex items-center gap-2 text-sm text-[var(--inaya-text-primary)]"><input type="checkbox" checked={d.costs.shopManagers} disabled={!d.isOwner || busy} onChange={(e) => act({ action: "costs", hide: true, shopManagers: e.target.checked }, "Saved.")} />Shop managers may see them too</label>}
        {!d.isOwner && <p className={muted}>Only the owner can change this.</p>}
      </section>

      {places && <section className={card} aria-label="Where the company may be opened">
        <h3 className={head}>Where the company may be opened</h3>
        <p className={muted}>Let people in only from certain countries, or from your office&apos;s internet address. Everyone else is refused, even with the right password. Owners are never locked out. Keys and connected apps are not covered; end those above.{d.places.here.country || d.places.here.ip ? ` You are now in ${d.places.here.countryName || "an unknown country"}${d.places.here.ip ? `, internet address ${d.places.here.ip}` : ""}.` : ""}</p>
        <div className="grid sm:grid-cols-2 gap-2">
          <label className={muted}>Countries (two letters, for example PK, US)<input value={places.countries} disabled={!d.isOwner} onChange={(e) => setPlaces({ ...places, countries: e.target.value })} className={`${field} w-full mt-1`} /></label>
          <label className={muted}>Office internet addresses<input value={places.networks} disabled={!d.isOwner} placeholder="203.0.113.7" onChange={(e) => setPlaces({ ...places, networks: e.target.value })} className={`${field} w-full mt-1`} /></label>
        </div>
        {d.isOwner ? <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={main} onClick={() => act({ action: "places", on: true, countries: list(places.countries), networks: list(places.networks) }, "Saved. It works from now on.")}>{d.places.on ? "Save" : "Switch on"}</button>{d.places.on && <button type="button" disabled={busy} className={small} onClick={() => act({ action: "places", on: false }, "Switched off: the company opens from everywhere.")}>Switch off</button>}</div> : <p className={muted}>Only the owner can change this.</p>}
      </section>}
    </div>
  );
}

/** Shown instead of the workspace when the company can't be opened from here (the server refuses every request too). */
export function PlaceBlockedScreen({ orgName, orgs, orgId, onSwitchOrg, onLogout }) {
  return (
    <div className="max-w-lg mx-auto w-full px-4 py-10 space-y-5">
      <h1 className="text-2xl font-extrabold text-[var(--inaya-text-primary)]">{orgName} can&apos;t be opened from here</h1>
      <p className="text-sm text-[var(--inaya-text-muted)]">The company only allows certain countries or offices, and this isn&apos;t one of them. If you should have access from here, ask the owner.</p>
      <div className="flex flex-wrap items-center gap-3">
        {orgs.length > 1 && <label className={muted}>Another company: <select value={orgId} onChange={(e) => onSwitchOrg(e.target.value)} className={`ml-1 ${field}`}>{orgs.map((o) => <option key={o.orgId} value={o.orgId}>{o.orgName}</option>)}</select></label>}
        <button type="button" onClick={onLogout} className={small}>Sign out</button>
      </div>
    </div>
  );
}
