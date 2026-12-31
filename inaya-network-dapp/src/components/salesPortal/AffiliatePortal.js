"use client";
// Inaya Affiliate Portal (/affiliates/portal): terms acceptance, referral link and code, referrals, commissions,
// payouts, resources and support. Shows only the signed-in affiliate's own records.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, money, date, label, Shell, Card, Btn, Input, Text, Field, Badge, tone, Empty, Stat, Table, useMsg, Msg, SignIn } from "./ui";
import { AFFILIATE_TERMS } from "../../lib/salesPortal/affiliateTerms.js";
import { Assistant } from "./SalesPortal";

const STARTERS = ["How do I earn commission?", "Write a YouTube description with my link and a disclosure", "When will I get paid?", "Which businesses should I target?"];

const totals = (o) => Object.entries(o || {}).map(([c, v]) => money(v, c)).join(" · ") || money(0, "USD");
const CSTATUS = { pending_hold: ["Held 30 days", "amber"], eligible: ["Awaiting approval", "blue"], approved: ["Approved", "green"], paid: ["Paid", "green"], not_eligible: ["Not eligible", "slate"] };

export default function AffiliatePortal() {
  const [d, setD] = useState(null); const [err, setErr] = useState(null); const [tab, setTab] = useState("overview"); const [m, say] = useMsg();
  const load = useCallback(async () => { try { setD(await api("/api/affiliates")); setErr(null); } catch (e) { setErr(e); } }, []);
  useEffect(() => { load(); }, [load]);
  const act = async (url, body, okText) => { try { const r = await api(url, { method: "POST", body: JSON.stringify(body || {}) }); if (okText || r.notice) say(r.notice || okText); await load(); return r; } catch (e) { say(e.message, true); return null; } };
  if (err?.status === 401) return <SignIn title="Inaya Affiliate Portal" returnTo="/affiliates/portal" note="Sign in with the email you applied with. Approved affiliates get a secure, one-time sign-in link." />;
  if (err) return <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6"><Card title="Access not available"><p className="text-sm text-slate-600">{err.message}</p><p className="text-sm mt-3"><Link className="underline" href="/affiliates">Affiliate & Partner Program</Link></p></Card></div>;
  if (!d) return <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">Loading…</div>;
  const signOut = async () => { await fetch("/api/orgs/logout", { method: "POST", credentials: "include" }).catch(() => {}); location.reload(); };
  if (d.needsTerms) return <Terms d={d} act={act} m={m} signOut={signOut} />;
  const nav = [["overview", "Overview"], ["referrals", "Referrals"], ["commissions", "Commissions & payouts"], ["resources", "Resources"], ["support", "Support"], ["assistant", "Assistant"]];
  const P = { d, act, say, setTab };
  return (
    <Shell title="Inaya Affiliate Portal" subtitle="Affiliate & Partner Program" nav={nav} tab={tab} setTab={setTab} user={`${d.affiliate.name} · ${label(d.affiliate.status)}`} onSignOut={signOut}>
      {tab === "overview" && <Overview {...P} />}
      {tab === "referrals" && <Referrals {...P} />}
      {tab === "commissions" && <Commissions {...P} />}
      {tab === "resources" && <Resources {...P} />}
      {tab === "support" && <Support {...P} />}
      {tab === "assistant" && <Assistant base="/api/affiliates" starters={STARTERS} title="Assistant" intro="Ask how the program works, how to use this portal, when you get paid, or get help writing a post or video description with your link. It knows your own referrals and commissions as counts only. It can't see business details or change anything." placeholder="e.g. Why is my commission held for 30 days?" footer="AI answers can be wrong. The Affiliate Terms always win. Ask Inaya through Support before promising anything." />}
      <Msg m={m} />
    </Shell>
  );
}

function Terms({ d, act, m, signOut }) {
  const [ok, setOk] = useState(false);
  return (
    <Shell title="Inaya Affiliate Portal" subtitle="Affiliate Terms" user={d.affiliate.email} onSignOut={signOut}>
      <Card title={`Affiliate Terms, version ${d.termsVersion}`}>
        <p className="text-sm text-slate-600 mb-4">Your application is approved. Please read and accept the terms to get your referral link.</p>
        <div className="max-h-[55vh] overflow-y-auto border border-slate-200 rounded-md p-4 space-y-4 bg-slate-50">{AFFILIATE_TERMS.map(([h, p]) => <section key={h}><p className="font-medium text-sm">{h}</p><p className="text-sm text-slate-700 mt-1 leading-relaxed whitespace-pre-line">{p}</p></section>)}</div>
        <label className="flex items-start gap-2 text-sm mt-4"><input type="checkbox" className="mt-1" checked={ok} onChange={(e) => setOk(e.target.checked)} /><span>I have read and accept the Affiliate Terms, version {d.termsVersion}.</span></label>
        <Btn className="mt-3" disabled={!ok} onClick={() => act("/api/affiliates/terms", { version: d.termsVersion, accept: true }, "Welcome to the program.")}>Accept and continue</Btn>
      </Card>
      <Msg m={m} />
    </Shell>
  );
}

function Overview({ d, say, setTab }) {
  const a = d.affiliate; const copy = (v) => { navigator.clipboard?.writeText(v).then(() => say("Copied.")).catch(() => say("Copy failed; select and copy it instead.", true)); };
  const converted = d.referrals.filter((r) => r.status === "converted").length;
  return (<>
    {a.status !== "active" && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Your account is <b>{label(a.status)}</b>. New referrals are paused; commission you already earned is not affected.</div>}
    <Card title="Your referral link">
      <div className="space-y-3">
        <div className="flex gap-2"><Input readOnly value={a.link || "–"} onFocus={(e) => e.target.select()} /><Btn kind="secondary" onClick={() => copy(a.link)}>Copy</Btn></div>
        <div className="flex items-center gap-2 text-sm"><span className="text-slate-500">Code:</span><span className="font-mono font-semibold tracking-wider">{a.code}</span><button className="underline text-slate-600" onClick={() => copy(a.code)}>copy</button></div>
        <p className="text-xs text-slate-500">A business can use your link, or type your code when it creates its company. Links are remembered for {d.rules.cookieDays} days on that device. On another device, <button className="underline" onClick={() => setTab("referrals")}>register the business</button> so the referral still counts.</p>
      </div>
    </Card>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Stat k="Link clicks" v={a.clicks} />
      <Stat k="Referrals" v={d.referrals.length} sub={`${converted} signed up`} />
      <Stat k="Held (30 days)" v={totals(d.totals.pendingHold)} />
      <Stat k="Paid to you" v={totals(d.totals.paid)} />
    </div>
    <Card title="How you earn"><ul className="text-sm text-slate-600 list-disc pl-5 space-y-1"><li>{Math.round(d.rules.rates.business * 100)}% of the first annual Business or Business ERP payment and {Math.round(d.rules.rates.enterprise * 100)}% of the first annual Enterprise or Elite payment Inaya collects from a business you referred. Once per customer.</li><li>Customers on monthly plans: {Math.round(d.rules.monthlyRates.business * 100)}% (Business and Business ERP) or {Math.round(d.rules.monthlyRates.enterprise * 100)}% (Enterprise and Elite) of their first {d.rules.months} monthly payments. Renewals and other packages earn nothing.</li><li>Held {d.rules.holdDays} days, then paid by the 15th of the next month after finance review. Under USD {d.rules.minPayout.USD} carries forward.</li><li>Refunds within {d.rules.refundWindowDays} days reverse the commission.</li></ul><p className="text-xs text-slate-500 mt-3">Terms accepted: version {a.agreement?.version}, {date(a.agreement?.acceptedAt)} · <Link className="underline" href="/affiliates/terms" target="_blank">Read the terms</Link></p></Card>
  </>);
}

function Referrals({ d, act }) {
  const [f, setF] = useState({ company: "", country: "", website: "", contactEmail: "", contactName: "", need: "" }); const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => { e.preventDefault(); const r = await act("/api/affiliates/referrals", f); if (r) setF({ company: "", country: "", website: "", contactEmail: "", contactName: "", need: "" }); };
  return (<>
    <Card title="Register a business you introduced">
      {d.affiliate.status !== "active" ? <Empty>New referrals are paused while your account is {label(d.affiliate.status)}.</Empty> :
      <form onSubmit={submit} className="grid sm:grid-cols-2 gap-3">
        <Field label="Company name *"><Input required value={f.company} onChange={set("company")} /></Field>
        <Field label="Country *"><Input required value={f.country} onChange={set("country")} /></Field>
        <Field label="Company website" hint="Website or business email is needed to check duplicates."><Input value={f.website} onChange={set("website")} placeholder="company.com" /></Field>
        <Field label="Business email of your contact"><Input type="email" value={f.contactEmail} onChange={set("contactEmail")} /></Field>
        <Field label="Contact name"><Input value={f.contactName} onChange={set("contactName")} /></Field>
        <Field label="What they need (optional)"><Input value={f.need} onChange={set("need")} /></Field>
        <p className="sm:col-span-2 text-xs text-slate-500">Only register businesses that agreed to be introduced to Inaya. Inaya reviews every registration; a business already claimed by someone else or already a customer can't be credited.</p>
        <div className="sm:col-span-2"><Btn type="submit">Register referral</Btn></div>
      </form>}
    </Card>
    <Card title="Your referrals">
      <Table cols={["Business", "How", "Status", "Registered", "Protected until"]} empty="No referrals yet. Share your link to get started." rows={d.referrals.map((r) => [r.company, r.source, <Badge key="s" tone={tone(r.status)}>{label(r.status)}</Badge>, date(r.submittedAt), r.protectedUntil ? date(r.protectedUntil) : "–"])} />
    </Card>
  </>);
}

function Commissions({ d }) {
  return (<>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3"><Stat k="Held (30 days)" v={totals(d.totals.pendingHold)} /><Stat k="Awaiting approval" v={totals(d.totals.eligible)} /><Stat k="Approved, not yet paid" v={totals(d.totals.approved)} /><Stat k="Paid" v={totals(d.totals.paid)} /></div>
    <Card title="Commission">
      <Table cols={["Customer", "Plan", "Payment", "Rate", "Commission", "Status", "Expected pay date"]} empty="No commission yet. Commission appears when a business you referred pays for an annual plan." rows={d.commissions.map((e) => [e.customer, `${label(e.package)} · ${e.billing}`, money(e.eligibleAmount, e.currency), `${Math.round((e.rate || 0) * 100)}%`, <span key="a" className={e.amount < 0 ? "text-red-700" : ""} title={e.explanation || ""}>{money(e.amount, e.currency)}</span>, <Badge key="s" tone={e.type === "reversal" ? "red" : (CSTATUS[e.status] || [0, tone(e.status)])[1]}>{e.type === "reversal" ? "Reversed" : (CSTATUS[e.status] || [label(e.status)])[0]}</Badge>, e.amount > 0 && e.status !== "paid" ? date(e.expectedPayDate) : "–"])} />
      <p className="text-xs text-slate-500 mt-2">Hover an amount to see how it was worked out.</p>
    </Card>
    <Card title="Payouts"><Table cols={["Paid on", "Amount", "Reference"]} empty="No payouts yet." rows={d.payouts.map((p) => [date(p.paidAt), money(p.amount, p.currency), p.reference || "–"])} /></Card>
  </>);
}

function SellerKit({ kit }) {
  if (!kit?.length) return null;
  return (<Card title="Seller kit for Pakistan">
    <p className="text-sm text-slate-600 mb-2">Ready-made material in Roman Urdu for introducing Inaya Business OS to businesses in Pakistan.</p>
    <ul className="divide-y divide-slate-100">{kit.map((f) => <li key={f.file} className="py-2.5 flex items-center justify-between gap-3 text-sm"><span className="font-medium">{f.title}</span><a className="underline shrink-0" href={`/api/affiliates/kit/${f.file}`} download aria-label={`Download: ${f.title}`}>Download</a></li>)}</ul>
  </Card>);
}

function Resources({ d }) {
  return (<><SellerKit kit={d.kit} /><Card title="Approved resources">
    {!d.materials.length ? !d.kit?.length && <Empty>Inaya hasn't published affiliate resources yet. Use only the wording on the program page until then.</Empty> :
      <ul className="divide-y divide-slate-100">{d.materials.map((x) => <li key={x.id} className="py-3"><p className="font-medium text-sm">{x.title} <span className="text-xs text-slate-400">v{x.version}</span></p>{x.description && <p className="text-sm text-slate-600">{x.description}</p>}{x.url && <a className="text-sm underline" href={x.url} target="_blank" rel="noreferrer">Open</a>}{x.body && <p className="text-sm text-slate-700 whitespace-pre-wrap mt-1">{x.body}</p>}</li>)}</ul>}
    <p className="text-xs text-slate-500 mt-3">Say you are an Inaya affiliate when you promote Inaya. Don't make claims that aren't in these resources, and never offer discounts.</p>
  </Card></>);
}

function Support({ d, act }) {
  const [f, setF] = useState({ subject: "", description: "" });
  return (<>
    <Card title="Ask Inaya"><form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await act("/api/affiliates/support", { ...f, category: "affiliate" }, "Sent. We'll reply here.")) setF({ subject: "", description: "" }); }}>
      <Field label="Subject"><Input required value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
      <Field label="Message"><Text required value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <Btn type="submit">Send</Btn></form></Card>
    <Card title="Your requests"><Table cols={["Subject", "Status", "Sent", "Last reply"]} empty="No requests yet." rows={(d.support || []).map((s) => [s.subject, <Badge key="s" tone={tone(s.status)}>{label(s.status)}</Badge>, date(s.createdAt), s.replies?.length ? s.replies[s.replies.length - 1].text : "–"])} /></Card>
  </>);
}
