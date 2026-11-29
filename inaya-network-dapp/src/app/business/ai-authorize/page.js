"use client";

// app/business/ai-authorize/page.js -- the Inaya AI Gateway consent page that ChatGPT, Claude or another MCP client opens when
// someone connects Inaya (OAuth 2.1 authorise step; src/lib/mcp/oauth.js). Sign-in is Inaya's own (passkey, company SSO, an
// email magic link or an emailed code); then the person sees which assistant is asking, chooses the company and what it may
// do, and allows or cancels. Only then does the assistant receive a one-time code.
import { useCallback, useEffect, useState } from "react";

async function api(path, options) {
  const res = await fetch(path, { credentials: "include", ...options, headers: { "Content-Type": "application/json", ...options?.headers } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error_description || data.error || `Request failed (${res.status}).`); e.status = res.status; throw e; }
  return data;
}
const input = "w-full bg-black/30 border border-[var(--inaya-overlay-15)] rounded-xl px-3 py-2.5 text-sm text-[var(--inaya-text-primary)]";
const btn = "w-full py-2.5 rounded-xl text-sm font-bold disabled:opacity-40";
const TIER_TEXT = { "inaya.read": "Read the company information you're allowed to see (sales, stock, finance, HR and so on, within your role and branches).", "inaya.draft": "Prepare drafts. Nothing is saved, sent or posted.", "inaya.approve": "Submit requests for approval. A person approves them inside Inaya; the assistant can't.", "inaya.change": "Make changes you confirm in the chat (tasks, CRM, documents, approvals, stock and work orders, within your role). Up to 100 a day; a manager or admin can undo any of them in Inaya." };

export default function AiAuthorize() {
  const [params, setParams] = useState(null); const [info, setInfo] = useState(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState("");
  const [email, setEmail] = useState(""); const [sent, setSent] = useState(""); const [code, setCode] = useState(""); const [mfa, setMfa] = useState(null); const [mfaCode, setMfaCode] = useState("");
  const [orgId, setOrgId] = useState(""); const [scopes, setScopes] = useState([]);
  const qs = typeof window !== "undefined" ? window.location.search : "";
  const load = useCallback(async () => {
    try { const d = await api(`/api/mcp/oauth/consent${qs}`); setInfo(d); setScopes(d.scopes.map((s) => s.id)); const first = d.companies.find((c) => c.ok); if (first) setOrgId(first.orgId); }
    catch (e) { setErr(e.message); setInfo(false); }
  }, [qs]);
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search); const q = {}; for (const k of new Set(sp.keys())) q[k] = sp.getAll(k).find((v) => v !== "") ?? ""; setParams(q);
    if (q.ssoError) setErr(String(q.ssoError).slice(0, 200)); load();
  }, [load]);
  const returnTo = `/business/ai-authorize${qs}`;

  async function passkey() {
    setBusy("passkey"); setErr("");
    try { const { startAuthentication } = await import("@simplewebauthn/browser"); const { options, requestToken } = await api("/api/orgs/login/passkey", { method: "POST", body: JSON.stringify({ step: "start" }) }); const response = await startAuthentication({ optionsJSON: options }); await api("/api/orgs/login/passkey", { method: "POST", body: JSON.stringify({ step: "finish", requestToken, response }) }); await load(); }
    catch (e) { setErr(e?.name === "NotAllowedError" ? "The passkey request was cancelled." : e.message); } finally { setBusy(""); }
  }
  async function sso() { setBusy("sso"); setErr(""); try { const { url } = await api("/api/orgs/login/sso/start", { method: "POST", body: JSON.stringify({ email, returnTo }) }); window.location.assign(url); } catch (e) { setErr(e.message); setBusy(""); } }
  async function magicLink() { setBusy("link"); setErr(""); try { await api("/api/orgs/login/request", { method: "POST", body: JSON.stringify({ email, returnTo }) }); setSent("link"); } catch (e) { setErr(e.message); } finally { setBusy(""); } }
  async function sendCode() { setBusy("send"); setErr(""); try { await api("/api/analytics/oauth/email-code", { method: "POST", body: JSON.stringify({ email }) }); setSent("code"); } catch (e) { setErr(e.message); } finally { setBusy(""); } }
  async function verifyCode() { setBusy("verify"); setErr(""); try { const r = await api("/api/analytics/oauth/email-code", { method: "POST", body: JSON.stringify({ email, code }) }); if (r.mfaRequired) setMfa(r.mfaPendingToken); else await load(); } catch (e) { setErr(e.message); } finally { setBusy(""); } }
  async function verifyMfa() { setBusy("mfa"); setErr(""); try { await api("/api/orgs/mfa/verify", { method: "POST", body: JSON.stringify({ mfaPendingToken: mfa, code: mfaCode }) }); setMfa(null); await load(); } catch (e) { setErr(e.message); } finally { setBusy(""); } }
  async function decide(decision) {
    setBusy(decision); setErr("");
    try { const { redirect } = await api("/api/mcp/oauth/consent", { method: "POST", body: JSON.stringify({ orgId, params, scopes, decision }) }); window.location.assign(redirect); }
    catch (e) { setErr(e.message); setBusy(""); }
  }

  if (!params) return null;
  const company = info?.companies?.find((c) => c.orgId === orgId);
  return (
    <main className="min-h-screen flex items-center px-4 py-8 bg-[var(--inaya-bg,#0b1220)]">
      <div className="w-full max-w-md mx-auto bg-[var(--inaya-surface)] border border-[var(--inaya-border)] rounded-2xl p-6 shadow-sm space-y-4">
        <div>
          <p className="text-[11px] font-bold tracking-widest text-[var(--inaya-accent)] uppercase">Inaya Network · AI Gateway</p>
          <p className="text-lg font-extrabold text-[var(--inaya-text-primary)] mt-1">{info?.client ? `Connect ${info.client.clientName} to Inaya Business OS` : "Connect an AI assistant to Inaya"}</p>
          {info?.client && <p className="text-xs text-[var(--inaya-text-muted)] mt-1">The request came from <b>{info.client.redirectHost}</b>. Only continue if you started connecting this assistant yourself.</p>}
        </div>
        {info === false ? <p className="text-sm text-red-400">This connection link is not valid. Start again from your AI assistant&apos;s connector settings.</p>
        : !info ? <p className="text-sm text-[var(--inaya-text-muted)]">Loading…</p>
        : !info.authenticated ? (
          <div className="space-y-3">
            <p className="text-sm text-[var(--inaya-text-primary)]">First, sign in to Inaya.</p>
            <button type="button" onClick={passkey} disabled={!!busy} className={`${btn} bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)]`}>{busy === "passkey" ? "Waiting for your passkey…" : "Sign in with a passkey"}</button>
            <div className="space-y-2 pt-3 border-t border-[var(--inaya-overlay-10)]">
              <input className={input} type="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Work email" />
              {sent === "link" ? <p className="text-sm text-[var(--inaya-text-primary)]">Check your email and open the sign-in link <b>in this browser</b>. It brings you straight back here.</p>
              : sent === "code" ? (mfa ? (<>
                  <input className={input} inputMode="numeric" placeholder="Authenticator code" value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} aria-label="Authenticator code" />
                  <button type="button" onClick={verifyMfa} disabled={!!busy || !mfaCode} className={`${btn} bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)]`}>Continue</button>
                </>) : (<>
                  <input className={input} inputMode="numeric" maxLength={6} placeholder="6-digit code from the email" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Sign-in code" />
                  <button type="button" onClick={verifyCode} disabled={!!busy || code.length !== 6} className={`${btn} bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)]`}>{busy ? "Checking…" : "Sign in"}</button>
                </>))
              : (<>
                <button type="button" onClick={magicLink} disabled={!!busy || !email} className={`${btn} border border-[var(--inaya-border)] text-[var(--inaya-text-primary)]`}>{busy === "link" ? "Sending…" : "Email me a sign-in link"}</button>
                <button type="button" onClick={sendCode} disabled={!!busy || !email} className="w-full text-xs font-bold text-[var(--inaya-text-muted)] hover:underline disabled:opacity-40">Email me a 6-digit code instead</button>
                <button type="button" onClick={sso} disabled={!!busy || !email} className="w-full text-xs font-bold text-[var(--inaya-accent)] hover:underline disabled:opacity-40">{busy === "sso" ? "Opening your company sign-in…" : "Sign in with company SSO"}</button>
              </>)}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-[var(--inaya-text-muted)]">Signed in as <b className="text-[var(--inaya-text-primary)]">{info.email}</b>.{" "}
              <button type="button" className="font-bold text-[var(--inaya-accent)] hover:underline" onClick={async () => { try { await fetch("/api/orgs/logout", { method: "POST", credentials: "include" }); } catch { /* signed out below */ } setInfo({ ...info, authenticated: false, email: null, companies: [] }); setSent(""); }}>Not you?</button></p>
            {info.companies.length === 0 && <p className="text-sm text-[var(--inaya-text-muted)]">You are not a member of any company.</p>}
            {info.companies.length > 0 && (<>
              <label className="block text-xs text-[var(--inaya-text-muted)]">Company
                <select className={`${input} mt-1`} value={orgId} onChange={(e) => setOrgId(e.target.value)}>{info.companies.map((c) => <option key={c.orgId} value={c.orgId} disabled={!c.ok}>{c.name}{c.ok ? "" : " (not available)"}</option>)}</select>
              </label>
              {info.companies.filter((c) => !c.ok).map((c) => <p key={c.orgId} className="text-[11px] text-[var(--inaya-text-muted)]">{c.name}: {c.reason}</p>)}
              {company?.ok && (<div className="border border-[var(--inaya-overlay-10)] rounded-xl p-3 space-y-2">
                <p className="text-xs font-bold text-[var(--inaya-text-primary)]">{info.client.clientName} will be able to:</p>
                {info.scopes.filter((s) => (s.id !== "inaya.approve" || company.approvalTools) && (s.id !== "inaya.change" || company.changeTools)).map((s) => (
                  <label key={s.id} className="flex gap-2 text-xs text-[var(--inaya-text-primary)]"><input type="checkbox" checked={scopes.includes(s.id)} disabled={s.id === "inaya.read"} onChange={(e) => setScopes((x) => (e.target.checked ? [...x, s.id] : x.filter((y) => y !== s.id)))} />{TIER_TEXT[s.id] || s.label}</label>))}
                <p className="text-[11px] text-[var(--inaya-text-muted)]">It sees only what you can see in Inaya. It can never make payments, refunds or payroll submissions, change employees, permissions or security settings, or approve anything. The assistant&apos;s provider processes what it reads under its own terms.</p>
              </div>)}
              <button type="button" onClick={() => decide("allow")} disabled={!!busy || !company?.ok} className={`${btn} bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)]`}>{busy === "allow" ? "Connecting…" : `Allow ${info.client.clientName}`}</button>
            </>)}
            <button type="button" onClick={() => decide("deny")} disabled={!!busy} className={`${btn} border border-[var(--inaya-border)] text-[var(--inaya-text-primary)]`}>Cancel</button>
            <p className="text-[11px] text-[var(--inaya-text-muted)]">Disconnect any time in Inaya: Admin &gt; Integrations &gt; AI Assistants.</p>
          </div>
        )}
        {err && <p className="text-red-400 text-xs" role="alert">{err}</p>}
      </div>
    </main>
  );
}
