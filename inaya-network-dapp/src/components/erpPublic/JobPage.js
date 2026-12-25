"use client";

// One open position, with a short application form.

import { useState } from "react";
import { Card, Field, Note, Shell, Waiting, btn, call, input, money, usePage, useSend } from "./ui.js";

const TYPE = { FULL: "Full time", PART: "Part time", CONTRACT: "Contract", INTERN: "Internship" };
export default function JobPage({ token }) {
  const { data: d, error, load } = usePage("job", token); const s = useSend(); const [f, setF] = useState({ name: "", email: "", phone: "", cvUrl: "", note: "" }); const [sent, setSent] = useState(false); if (!d) return <Waiting error={error} retry={load} />; const c = (k) => ({ className: input, value: f[k], onChange: (e) => setF({ ...f, [k]: e.target.value }) });
  const pay = d.pay && [d.pay.from && money(d.pay.from, d.pay.currency), d.pay.to && money(d.pay.to, d.pay.currency)].filter(Boolean).join(" to ");
  return (
    <Shell company={d.company} title={d.title} sub={[d.department, d.location, TYPE[d.type] || d.type, pay, d.openings > 1 && `${d.openings} positions`].filter(Boolean).join(" · ")}>
      {d.description && <Card title="The job"><p className="text-sm whitespace-pre-wrap break-words">{d.description}</p></Card>}{d.requirements && <Card title="What you need"><p className="text-sm whitespace-pre-wrap break-words">{d.requirements}</p></Card>}
      <Card title="Apply">{sent ? <p role="status" className="text-sm">Thank you. {d.company} has your application and will contact you.</p> : <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); s.send(async () => { await call("job", token, "", { ...f, phone: f.phone || null, cvUrl: f.cvUrl || null }); setSent(true); }); }}>
        <Field label="Your name" required><input required maxLength={200} autoComplete="name" {...c("name")} /></Field><Field label="Email" required><input required type="email" autoComplete="email" {...c("email")} /></Field><Field label="Phone"><input type="tel" autoComplete="tel" maxLength={40} {...c("phone")} /></Field>
        <Field label="Link to your CV or LinkedIn"><input type="url" placeholder="https://" {...c("cvUrl")} /></Field><Field label="Why you?"><textarea rows={5} maxLength={5000} {...c("note")} /></Field>
        <p className="text-xs text-slate-500">{d.company} uses these details only to handle your application.</p><Note error={s.error} /><button className={btn} disabled={s.busy}>{s.busy ? "Sending…" : "Send application"}</button></form>}</Card>
    </Shell>);
}
