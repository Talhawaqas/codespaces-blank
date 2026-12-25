"use client";

// A company's own web form. It can also be placed on the company's website (add ?embed=1 inside a frame).

import { useEffect, useRef, useState } from "react";
import { Card, Field, Note, Shell, Waiting, btn, call, input, newKey, usePage, useSend } from "./ui.js";

const TYPE = { text: "text", email: "email", tel: "tel", num: "number", date: "date" };
export default function FormPage({ token }) {
  const { data: d, error, load } = usePage("form", token); const s = useSend(); const [a, setA] = useState({}); const [trap, setTrap] = useState(""); const [thanks, setThanks] = useState(null); const key = useRef(null); const [bare, setBare] = useState(false);
  useEffect(() => { setBare(new URLSearchParams(window.location.search).get("embed") === "1"); }, []); if (!key.current) key.current = newKey();
  if (!d) return <Waiting error={error} retry={load} />; const put = (k, v) => setA((x) => ({ ...x, [k]: v }));
  if (thanks !== null) return <Shell bare={bare} company={d.company} title="Thank you"><Card><p role="status" className="text-sm whitespace-pre-wrap">{thanks || "We received your answer."}</p></Card></Shell>;
  const box = (f) => { const c = { className: input, required: f.required, value: a[f.key] ?? "", onChange: (e) => put(f.key, e.target.value) }; return f.kind === "long" ? <textarea rows={4} maxLength={5000} {...c} /> : f.kind === "sel" ? <select {...c}><option value="">Choose…</option>{f.choices.map((x) => <option key={x}>{x}</option>)}</select> : f.kind === "bool" ? <select {...c}><option value="">Choose…</option><option value="true">Yes</option><option value="false">No</option></select> : <input type={TYPE[f.kind] || "text"} step={f.kind === "num" ? "any" : undefined} {...c} />; };
  return (
    <Shell bare={bare} company={d.company} title={d.title} sub={d.intro}>
      <Card><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); s.send(async () => { const r = await call("form", token, "", { answers: a, key: key.current, website: trap }); setThanks(r.thanks || ""); }); }}>
        {d.fields.map((f) => <Field key={f.key} label={f.label} required={f.required}>{box(f)}</Field>)}
        <div aria-hidden="true" style={{ position: "absolute", left: "-9999px" }}><label>Website<input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} /></label></div>
        <Note error={s.error} /><button className={btn} disabled={s.busy}>{s.busy ? "Sending…" : "Send"}</button></form></Card>
    </Shell>);
}
