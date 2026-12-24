"use client";

// src/components/business/InayaCodeView.js
//
// Inaya Code SOW, Phase 1: private git repositories for a company. Owners/admins switch it on and create or archive
// repositories; every member creates their own git tokens (shown once; read or write; 7/30/90 days) and clones over
// HTTPS. A member with an authenticator app confirms a code first (step-up). All rules are enforced by the API.

import { useState, useEffect, useCallback } from "react";
import EmptyState from "../EmptyState";
import ConfirmButton from "./ConfirmButton";

async function api(path, options) {
  const res = await fetch(path, { ...options, headers: { "Content-Type": "application/json", ...options?.headers } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status}).`), { code: data.code, status: res.status });
  return data;
}
const box = "border border-slate-200 rounded-xl p-4 bg-white space-y-3";
const btn = "px-3 py-2 rounded-lg bg-slate-900 text-white text-sm disabled:opacity-50";
const input = "border border-slate-300 rounded-lg px-3 py-2 text-sm";
const size = (n) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.ceil(n / 1024 ** 2)} MB`);
const fmt = (d) => (d ? new Date(d).toLocaleDateString() : "");

export default function InayaCodeView({ orgId }) {
  const [status, setStatus] = useState(null);
  const [tokens, setTokens] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [repoName, setRepoName] = useState("");
  const [repoDesc, setRepoDesc] = useState("");
  const [label, setLabel] = useState("");
  const [scope, setScope] = useState("write");
  const [days, setDays] = useState(30);
  const [stepUpCode, setStepUpCode] = useState("");
  const [needStepUp, setNeedStepUp] = useState(false);
  const [created, setCreated] = useState(null);

  const load = useCallback(async () => {
    setError("");
    try {
      const s = await api(`/api/orgs/code?orgId=${orgId}`);
      setStatus(s);
      if (s.enabled) setTokens((await api(`/api/orgs/code/tokens?orgId=${orgId}`)).tokens);
    } catch (e) { setStatus({ off: true, message: e.message }); }
  }, [orgId]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn) => { setBusy(true); setError(""); try { await fn(); } catch (e) { if (e.code === "STEP_UP_REQUIRED") setNeedStepUp(true); setError(e.message); } finally { setBusy(false); } };

  if (!status) return <p className="text-sm text-slate-500">Loading…</p>;
  if (status.off) return <EmptyState title="Inaya Code" description={status.message} />;
  if (!status.configured) return <EmptyState title="Inaya Code" description="Inaya Code is not available yet. We'll let you know when it is." />;
  if (!status.enabled) {
    return (
      <div className={box}>
        <h2 className="font-semibold">Inaya Code</h2>
        <p className="text-sm text-slate-600">Private git repositories for your company. Only people in your company can see them, and access ends when someone leaves.</p>
        {status.canManage
          ? <button className={btn} disabled={busy} onClick={() => run(async () => { await api("/api/orgs/code", { method: "POST", body: JSON.stringify({ orgId, action: "enable" }) }); await load(); })}>Switch on Inaya Code</button>
          : <p className="text-sm text-slate-600">Ask your company owner or an admin to switch it on.</p>}
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    );
  }

  const createToken = () => run(async () => {
    if (needStepUp && stepUpCode) await api("/api/orgs/step-up", { method: "POST", body: JSON.stringify({ orgId, code: stepUpCode }) });
    const t = await api("/api/orgs/code/tokens", { method: "POST", body: JSON.stringify({ orgId, label, scope, expiresInDays: days }) });
    setCreated(t); setLabel(""); setStepUpCode(""); setNeedStepUp(false); await load();
  });

  return (
    <div className="space-y-4">
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

      <section className={box}>
        <h2 className="font-semibold">Repositories ({status.repos.length}/{status.maxRepos})</h2>
        {status.storage && (
          <div className="text-sm text-slate-600">
            <p>Encrypted storage: {size(status.storage.usedBytes)} of {size(status.storage.limitBytes)} used</p>
            <progress className="w-full h-2" aria-label="Code storage used" value={Math.min(status.storage.usedBytes, status.storage.limitBytes)} max={status.storage.limitBytes} />
            {status.storage.usedBytes >= status.storage.limitBytes * 0.9 && <p className="text-amber-700">Your code storage is almost full. New uploads stop when it is full; you can always read your code.</p>}
          </div>
        )}
        {status.repos.length === 0 && <p className="text-sm text-slate-500">No repositories yet.</p>}
        <ul className="divide-y divide-slate-100">
          {status.repos.map((r) => (
            <li key={r.name} className="py-2 flex flex-wrap items-center gap-2 justify-between">
              <div className="min-w-0">
                <p className="font-medium">{r.name} {r.archived && <span className="text-xs text-amber-700">(archived, read-only)</span>}</p>
                {r.description && <p className="text-xs text-slate-500">{r.description}</p>}
                <code className="text-xs break-all text-slate-600">{r.cloneUrl}</code>
                {r.savedAt && <p className="text-xs text-slate-500">Encrypted copy saved {new Date(r.savedAt).toLocaleString()}{r.resting ? ". Not in use now; it opens by itself when you use it." : ""}</p>}
              </div>
              {status.canManage && (
                <button className="text-sm underline" disabled={busy} onClick={() => run(async () => { await api(`/api/orgs/code/repos/${encodeURIComponent(r.name)}`, { method: "PATCH", body: JSON.stringify({ orgId, archived: !r.archived }) }); await load(); })}>
                  {r.archived ? "Restore" : "Archive"}
                </button>
              )}
            </li>
          ))}
        </ul>
        {status.canManage && (
          <div className="flex flex-wrap gap-2">
            <input className={input} placeholder="repository-name" value={repoName} onChange={(e) => setRepoName(e.target.value)} aria-label="Repository name" />
            <input className={input} placeholder="Description (optional)" value={repoDesc} onChange={(e) => setRepoDesc(e.target.value)} aria-label="Description" />
            <button className={btn} disabled={busy || !repoName} onClick={() => run(async () => { await api("/api/orgs/code/repos", { method: "POST", body: JSON.stringify({ orgId, name: repoName, description: repoDesc }) }); setRepoName(""); setRepoDesc(""); await load(); })}>Create repository</button>
          </div>
        )}
      </section>

      <section className={box}>
        <h2 className="font-semibold">Your git tokens</h2>
        <p className="text-sm text-slate-600">Use a token as the password when git asks{status.gitUsername ? <> (username <code>{status.gitUsername}</code>)</> : null}. Each token is shown once.</p>
        {created && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm space-y-1">
            <p className="font-medium">Copy this token now. It won&apos;t be shown again.</p>
            <code className="block break-all">{created.token}</code>
            <p>Username: <code>{created.gitUsername}</code> · expires {fmt(created.expiresAt)}</p>
            <button className="underline" onClick={() => setCreated(null)}>Done</button>
          </div>
        )}
        <div className="flex flex-wrap gap-2 items-center">
          <input className={input} placeholder="Label, e.g. work laptop" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Token label" />
          <select className={input} value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Access">
            <option value="write">Read and write</option><option value="read">Read only</option>
          </select>
          <select className={input} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Expires after">
            <option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option>
          </select>
          {needStepUp && <input className={input} inputMode="numeric" placeholder="Authenticator code" value={stepUpCode} onChange={(e) => setStepUpCode(e.target.value)} aria-label="Authenticator code" />}
          <button className={btn} disabled={busy} onClick={createToken}>Create token</button>
        </div>
        <ul className="divide-y divide-slate-100">
          {tokens.map((t) => (
            <li key={t.tokenId} className="py-2 flex items-center justify-between gap-2 text-sm">
              <span>{t.label} · {t.scope === "read" ? "read only" : "read and write"} · {t.revokedAt ? "revoked" : `expires ${fmt(t.expiresAt)}`}</span>
              {!t.revokedAt && <ConfirmButton onConfirm={() => run(async () => { await api(`/api/orgs/code/tokens/${t.tokenId}?orgId=${orgId}`, { method: "DELETE" }); await load(); })}>Revoke</ConfirmButton>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
