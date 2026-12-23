"use client";

// src/components/business/erx/OwnRules.js -- "Your rules": when a record looks like this, do that. For every module of the company.
//   OwnRules     the list and the form (what, when, then)
//   ThenChoice   the same steps for a check that Inaya already has ("What happens" under Settings)
// The server checks everything again; an answer of the form is data, never code.
import { useState, useEffect, useCallback } from "react";
import { actionsApi } from "../ActionInboxView";

const f = "w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-2 text-[13px] text-[var(--inaya-text-primary)] placeholder-[#8a96ab]";
const pbtn = "min-h-[40px] py-2 px-4 rounded-xl text-[13px] font-bold bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40";
const gbtn = "min-h-[40px] py-2 px-3.5 rounded-xl text-[13px] font-semibold bg-white/5 border border-white/10 text-[var(--inaya-text-primary)] disabled:opacity-40";
const box = "bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-4";
const muted = "text-[var(--inaya-text-muted)]"; const prim = "text-[var(--inaya-text-primary)]";
const L = ({ t, children, className = "" }) => <label className={`block text-[12px] ${muted} ${className}`}>{t}{children}</label>;
const HELP = {
  task: "One task for the person responsible, or for someone you choose.", notify: "A message in Inaya, once per record.", email: "To the customer or supplier on the record. You read and approve every email before it goes out.",
  whatif: "Inaya checks which linked records would be hit and saves the answer in What-If Studio. Nothing is changed.", automation: "Starts one of your own automations and gives it this record.",
};
const EMPTY = { name: "", source: "", conditions: [{ field: "", op: "", value: "" }], step: { type: "task", title: "", text: "", due: 1, person: "", priority: "MEDIUM" }, alone: false, perDay: 20, on: true };
/** Ready-made starts: a person changes them, nothing is saved until they press Save. */
const IDEAS = [
  { t: "New lead without an answer", source: "contacts", conditions: [{ field: "type", op: "is", value: "LEAD" }, { field: "updatedAt", op: "older", value: 2 }], step: { type: "task", title: "Call {record}", text: "{company} has a lead that nobody has contacted for two days.", due: 0, person: "", priority: "HIGH" } },
  { t: "Large expense", source: "expenses", conditions: [{ field: "amount", op: "more", value: 1000 }, { field: "status", op: "is", value: "PENDING_APPROVAL" }], step: { type: "notify", text: "{vendor}: {currency} {amount} is waiting.", to: [], owner: true } },
  { t: "Thank a customer for an order", source: "orders", conditions: [{ field: "status", op: "is", value: "FULFILLED" }, { field: "updatedAt", op: "recent", value: 2 }], step: { type: "email", subject: "Thank you for order {record}", text: "Hello {person},\n\nThank you for your order {record}. Is everything as you expected? Just reply to this email if anything is missing.\n\nKind regards,\n{company}" } },
  { t: "Supplier paused: what would be hit?", source: "suppliers", conditions: [{ field: "status", op: "is_not", value: "ACTIVE" }], step: { type: "whatif" } },
  { t: "Contract ends in 60 days", source: "contracts", conditions: [{ field: "expirationDate", op: "within", value: 60 }], step: { type: "task", title: "Renew or end: {record}", text: "It ends on {expirationDate}.", due: 7, person: "", priority: "HIGH" } },
  { t: "New employee starts next week", source: "employees", conditions: [{ field: "joiningDate", op: "within", value: 7 }], step: { type: "task", title: "Get ready for {record}", text: "Starts on {joiningDate}: laptop, accounts, first-day plan.", due: 2, person: "", priority: "MEDIUM" } },
];

/** The part "then ...". `src` is missing for a built-in check, which writes its own text. */
function StepFields({ step, set, o, src }) {
  const words = src ? ["record", "company", ...(src.canEmail ? ["person"] : []), ...src.fields.map((x) => x.key)] : []; const people = o.people.map((p) => <option key={p.email} value={p.email}>{p.name ? `${p.name} (${p.email})` : p.email}</option>);
  return <div className="space-y-2">
    {step.type === "task" && src && <><L t="Task"><input className={f} maxLength={150} placeholder="Call {record}" value={step.title || ""} onChange={(e) => set({ ...step, title: e.target.value })} /></L><L t="Details (optional)"><textarea className={f} rows={2} maxLength={1000} value={step.text || ""} onChange={(e) => set({ ...step, text: e.target.value })} /></L>
      <div className="grid sm:grid-cols-3 gap-2"><L t="For"><select className={f} value={step.person || ""} onChange={(e) => set({ ...step, person: e.target.value })}><option value="">The person responsible</option>{people}</select></L><L t="Due in how many days"><input className={f} type="number" min={0} max={365} value={step.due ?? 1} onChange={(e) => set({ ...step, due: e.target.value === "" ? "" : Number(e.target.value) })} /></L><L t="Priority"><select className={f} value={step.priority || "MEDIUM"} onChange={(e) => set({ ...step, priority: e.target.value })}>{["LOW", "MEDIUM", "HIGH", "URGENT"].map((p) => <option key={p} value={p}>{p[0] + p.slice(1).toLowerCase()}</option>)}</select></L></div></>}
    {step.type === "notify" && <><L t="Message (optional)"><textarea className={f} rows={2} maxLength={800} value={step.text || ""} onChange={(e) => set({ ...step, text: e.target.value })} /></L>
      <label className={`flex items-center gap-2 min-h-[32px] text-[13px] ${prim}`}><input type="checkbox" checked={!!step.owner} onChange={(e) => set({ ...step, owner: e.target.checked })} />The person responsible for the record</label>
      <L t="Add someone"><select className={f} value="" onChange={(e) => e.target.value && set({ ...step, to: [...new Set([...(step.to || []), e.target.value])] })}><option value="">Choose…</option>{people}</select></L>{(step.to || []).length > 0 && <div className="flex flex-wrap gap-1.5">{step.to.map((e) => <button type="button" key={e} aria-label={`Remove ${e}`} className={`${gbtn} !min-h-[32px] !py-1`} onClick={() => set({ ...step, to: step.to.filter((x) => x !== e) })}>{e} ×</button>)}</div>}</>}
    {step.type === "email" && src && <><L t="Subject"><input className={f} maxLength={150} value={step.subject || ""} onChange={(e) => set({ ...step, subject: e.target.value })} /></L><L t="Message"><textarea className={f} rows={6} maxLength={3000} value={step.text || ""} onChange={(e) => set({ ...step, text: e.target.value })} /></L></>}
    {step.type === "automation" && <L t="Automation"><select className={f} value={step.automationId || ""} onChange={(e) => set({ ...step, automationId: e.target.value })}><option value="">Choose…</option>{o.automations.map((a) => <option key={a.id} value={a.id} disabled={!a.ready}>{a.name}{a.ready ? "" : " (publish it first)"}</option>)}</select>{!o.automations.length && <span>You have no automations yet. Make one under Automations.</span>}</L>}
    {src && ["task", "notify", "email"].includes(step.type) && <p className={`text-[12px] break-words ${muted}`}>You can use: {words.map((w) => `{${w}}`).join(" ")}</p>}
  </div>;
}

function Condition({ orgId, c, src, ops, set, remove }) {
  const field = src.fields.find((x) => x.key === c.field); const fit = field ? ops.filter((o) => o.types.includes(field.type)) : []; const op = fit.find((o) => o.key === c.op); const [more, setMore] = useState(null);
  useEffect(() => { setMore(null); if (field?.type !== "choice" || field.own) return undefined; let live = true; actionsApi(`own/values?source=${src.key}&field=${field.key}`, { orgId }).then((d) => live && setMore(d.options)).catch(() => {}); return () => { live = false; }; }, [orgId, src.key, field?.key, field?.type, field?.own]);
  const options = more || field?.options || [];
  return <div className="grid sm:grid-cols-[1fr_1fr_1fr_auto] gap-2 items-end">
    <L t="Field"><select className={f} value={c.field} onChange={(e) => set({ field: e.target.value, op: "", value: "" })}><option value="">Choose…</option>{src.fields.map((x) => <option key={x.key} value={x.key}>{x.label}{x.own ? " (your field)" : ""}</option>)}</select></L>
    <L t="Is"><select className={f} disabled={!field} value={c.op} onChange={(e) => set({ ...c, op: e.target.value, value: "" })}><option value="">Choose…</option>{fit.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select></L>
    {op?.value ? <L t={op.value === "days" ? "Days" : "Value"}>{op.value === "text" && field.type === "choice" && options.length ? <select className={f} value={c.value ?? ""} onChange={(e) => set({ ...c, value: e.target.value })}><option value="">Choose…</option>{options.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}</select>
      : <input className={f} type={op.value === "text" ? "text" : "number"} step={op.value === "days" ? 1 : "any"} min={op.value === "days" ? 0 : undefined} value={c.value ?? ""} onChange={(e) => set({ ...c, value: e.target.value })} />}</L> : <span className="hidden sm:block" />}
    <button type="button" className={gbtn} aria-label="Remove this condition" disabled={!remove} onClick={remove || undefined}>×</button>
  </div>;
}

const fits = (o, s) => o.steps.filter((x) => (x.key !== "email" || s.canEmail) && (x.key !== "whatif" || s.canWhatIf) && (x.key !== "automation" || !s.noAutomation));
export default function OwnRules({ orgId }) {
  const [o, setO] = useState(null); const [err, setErr] = useState(""); const [ok, setOk] = useState(""); const [busy, setBusy] = useState(""); const [r, setR] = useState(null); const [test, setTest] = useState(null);
  const load = useCallback(() => actionsApi("own", { orgId }).then(setO).catch((e) => setErr(e.message)), [orgId]); useEffect(() => { load(); }, [load]);
  const edit = (v) => { setR(v); setTest(null); setErr(""); }; const send = async (key, path, body, msg) => { setBusy(key); setErr(""); setOk(""); try { const d = await actionsApi(path, { orgId, method: "POST", body }); setO(d); setR(null); setTest(null); setOk(d.note || msg); } catch (e) { setErr(e.message); } finally { setBusy(""); } };
  if (!o) return err ? <p role="alert" className="text-red-400 text-[13px]">{err}</p> : <p className={`${muted} text-[13px]`}>Loading…</p>;
  const src = r && o.sources.find((s) => s.key === r.source); const body = (x) => ({ source: x.source, name: x.name, conditions: x.conditions, step: x.step, alone: x.alone, perDay: Number(x.perDay) || 20, on: x.on }); const can = r && src && r.name.trim().length >= 3 && r.conditions.every((c) => c.field && c.op);
  const tryIt = async () => { setBusy("try"); setErr(""); try { setTest(await actionsApi("own/try", { orgId, method: "POST", body: body(r) })); } catch (e) { setTest(null); setErr(e.message); } finally { setBusy(""); } };
  const say = <>{err && <p role="alert" className="text-red-400 text-[13px]">{err}</p>}{ok && <p role="status" className="text-emerald-400 text-[13px]">{ok}</p>}</>;
  if (r) return <form className="space-y-4 max-w-3xl" onSubmit={(e) => { e.preventDefault(); send("save", r.id ? `own/${r.id}` : "own", body(r), "Saved. Inaya checks it in the next round, or press “Check now” in the inbox."); }}>
    <div className={`${box} space-y-3`}><L t="Name of the rule"><input className={f} required minLength={3} maxLength={80} placeholder="New lead without an answer" value={r.name} onChange={(e) => edit({ ...r, name: e.target.value })} /></L>
      <L t="About"><select className={f} required disabled={!!r.id} value={r.source} onChange={(e) => { const s = o.sources.find((x) => x.key === e.target.value); edit({ ...r, source: e.target.value, conditions: EMPTY.conditions, step: s && fits(o, s).some((x) => x.key === r.step.type) ? r.step : EMPTY.step }); }}><option value="">Choose what the rule is about…</option>{o.sources.map((s) => <option key={s.key} value={s.key}>{s.many}</option>)}</select></L></div>
    {src && <div className={`${box} space-y-3`}><h3 className={`text-[14px] font-bold ${prim}`}>When all of this is true</h3>{r.conditions.map((c, i) => <Condition key={i} orgId={orgId} c={c} src={src} ops={o.ops} set={(v) => edit({ ...r, conditions: r.conditions.map((x, j) => (j === i ? v : x)) })} remove={r.conditions.length > 1 ? () => edit({ ...r, conditions: r.conditions.filter((_, j) => j !== i) }) : null} />)}
      <div className="flex flex-wrap gap-2">{r.conditions.length < 4 && <button type="button" className={gbtn} onClick={() => edit({ ...r, conditions: [...r.conditions, { field: "", op: "", value: "" }] })}>Add a condition</button>}<button type="button" className={gbtn} disabled={!!busy || !r.conditions.every((c) => c.field && c.op)} onClick={tryIt}>{busy === "try" ? "Looking…" : "Try it"}</button></div>
      {test && <div role="status" className={`text-[13px] ${prim}`}><b>{test.count === 0 ? "No record matches right now." : `${test.more ? "More than 1,000" : test.count} ${test.count === 1 ? "record matches" : "records match"} right now.`}</b>{test.examples.length > 0 && <span className={`block ${muted}`}>For example: {test.examples.join(" · ")}</span>}{test.count > 100 && <span className="block text-amber-400">That is a lot. Add a condition so people only see what needs them.</span>}</div>}</div>}
    {src && <div className={`${box} space-y-3`}><h3 className={`text-[14px] font-bold ${prim}`}>Then</h3><L t="What happens"><select className={f} value={r.step.type} onChange={(e) => edit({ ...r, alone: e.target.value === "email" ? false : r.alone, step: e.target.value === "task" ? EMPTY.step : e.target.value === "notify" ? { type: "notify", text: "", to: [], owner: true } : { type: e.target.value } })}>{fits(o, src).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></L><p className={`text-[12px] ${muted}`}>{HELP[r.step.type]}</p><StepFields step={r.step} set={(step) => edit({ ...r, step })} o={o} src={src} /></div>}
    {src && <div className={`${box} space-y-2`}><h3 className={`text-[14px] font-bold ${prim}`}>Who decides</h3>
      <label className={`flex items-start gap-2 text-[13px] ${prim}`}><input type="radio" name="who" className="mt-1" checked={!r.alone} onChange={() => edit({ ...r, alone: false })} /><span>Ask me first<span className={`block text-[12px] ${muted}`}>It waits in the inbox until someone approves it.</span></span></label>
      <label className={`flex items-start gap-2 text-[13px] ${prim}`}><input type="radio" name="who" className="mt-1" disabled={r.step.type === "email" || !o.mayActAlone} checked={r.alone} onChange={() => edit({ ...r, alone: true })} /><span>Do it by itself<span className={`block text-[12px] ${muted}`}>{r.step.type === "email" ? "Not for emails: a person reads each one first." : !o.mayActAlone ? "Only the owner, or an admin the owner named, can allow this, and it needs ERX Plus." : "Up to your daily limit. Every run is listed, and “Stop everything” stops it."}</span></span></label>
      {r.alone && <L t="At most how many times a day" className="max-w-[220px]"><input className={f} type="number" min={1} max={50} value={r.perDay ?? 20} onChange={(e) => edit({ ...r, perDay: e.target.value })} /></L>}</div>}
    {say}<div className="flex flex-wrap gap-2"><button className={pbtn} disabled={!!busy || !can}>{busy === "save" ? "Saving…" : "Save the rule"}</button><button type="button" className={gbtn} onClick={() => { setR(null); setErr(""); }}>Cancel</button></div>
  </form>;
  const ideas = IDEAS.filter((i) => o.sources.some((s) => s.key === i.source));
  return <div className="space-y-4">
    <div className={`${box} flex flex-wrap items-center gap-3`}><div className="flex-1 min-w-[240px]"><p className={`font-bold text-[14px] ${prim}`}>Automate your own work</p><p className={`text-[13px] ${muted}`}>Say when, and say what should happen. For {o.sources.length} kinds of records in your modules, your own fields included.</p></div><button className={pbtn} disabled={o.rules.length >= o.max} onClick={() => { setOk(""); edit(EMPTY); }}>Make a rule</button></div>
    {say}
    {ideas.length > 0 && <div><p className={`text-[12px] font-bold mb-2 ${muted}`}>Start from an example</p><div className="flex flex-wrap gap-2">{ideas.map((i) => <button key={i.t} className={gbtn} onClick={() => { setOk(""); edit({ ...EMPTY, name: i.t, source: i.source, conditions: i.conditions, step: i.step }); }}>{i.t}</button>)}</div></div>}
    {!o.rules.length ? <div className={`${box} text-center py-8`}><p className={`font-semibold ${prim}`}>You haven&apos;t made a rule yet.</p></div> :
      <ul className="space-y-2">{o.rules.map((x) => <li key={x.id} className={`${box} flex flex-wrap items-start gap-3`}><div className="flex-1 min-w-[240px]"><p className={`font-bold text-[14px] ${prim}`}>{x.name} <span className={`font-normal text-[12px] ${x.on ? "text-emerald-400" : muted}`}>{x.on ? "On" : "Off"}</span></p><p className={`text-[13px] ${prim}`}>{x.sourceLabel}: {x.words}.</p><p className={`text-[13px] ${muted}`}>{x.stepLabel}{x.step.automationName ? `: ${x.step.automationName}` : ""} · {x.alone ? `by itself, at most ${x.perDay} a day` : "asks you first"}</p><p className={`text-[12px] mt-1 ${muted}`}>{x.waiting} waiting · {x.done} done</p></div>
        <div className="flex flex-wrap gap-2"><button className={gbtn} disabled={!!busy} onClick={() => { setOk(""); edit({ ...EMPTY, ...x, step: { ...x.step }, perDay: x.perDay || 20 }); }}>Change</button><button className={gbtn} disabled={!!busy} onClick={() => send(x.id, `own/${x.id}`, { ...body(x), on: !x.on }, x.on ? "Switched off." : "Switched on.")}>{x.on ? "Switch off" : "Switch on"}</button><button className={`${gbtn} !text-red-400`} disabled={!!busy} onClick={() => window.confirm(`Remove the rule "${x.name}"? Work it already did stays.`) && send(x.id, `own/${x.id}/remove`, {}, "Removed.")}>Remove</button></div></li>)}</ul>}
  </div>;
}

/** "What happens" of a built-in check. Choices that need an answer first (who, which automation) are saved with their own button. */
export function ThenChoice({ orgId, w, disabled, onSave }) {
  const cur = w.then || { type: "task" }; const [step, setStep] = useState(cur); const [o, setO] = useState(null); const [err, setErr] = useState(""); const asks = ["notify", "automation"].includes(step.type);
  useEffect(() => { setStep(w.then || { type: "task" }); }, [w.then]); useEffect(() => { if (asks && !o) actionsApi("own", { orgId }).then(setO).catch((e) => setErr(e.message)); }, [asks, o, orgId]);
  const pick = (type) => { const s = type === "notify" ? { type, text: "", to: [], owner: true } : { type }; setStep(s); if (!["notify", "automation"].includes(type)) onSave(s); };
  return <div className="space-y-2"><L t="What happens"><select className={f} disabled={disabled} value={step.type} onChange={(e) => pick(e.target.value)}>{w.choices.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></L>
    {asks && o && <><StepFields step={step} set={setStep} o={o} /><button className={`${gbtn} w-full`} disabled={disabled || JSON.stringify(step) === JSON.stringify(cur)} onClick={() => onSave(step)}>Save this choice</button></>}{err && <p role="alert" className="text-red-400 text-[12px]">{err}</p>}</div>;
}
