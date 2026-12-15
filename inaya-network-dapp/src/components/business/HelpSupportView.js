"use client";

// src/components/business/HelpSupportView.js
//
// Business Workspace > Help & Support: any signed-in member asks Inaya's own support desk for help. Posts to /api/help/ticket, which files the ticket in
// the same Customer Support module the customer portal uses. The requester is the signed-in account; nothing here chooses where the ticket goes.

import { useEffect, useState } from "react";
import { Note } from "./nas/ui";
import SupportPhone from "./support/SupportPhone.js";
import { DESK_CHANNELS, DESK_HOURS_TEXT } from "../../lib/supportHours.js";
import { useScreenshots, CoverUpDialog, ScreenshotTray, PRIVACY_WARNING, AttachMenu } from "../support/ScreenshotComposer.js";

const CATEGORIES = ["General", "Billing", "Account", "Access", "Security", "Storage", "API", "Integration", "Migration", "Other"];
const field = "w-full rounded border border-white/10 bg-transparent px-3 py-2 text-sm";
const label = "mb-1 block text-xs font-medium text-[var(--inaya-text-muted)]";

export default function HelpSupportView({ orgId }) {
  const [config, setConfig] = useState(null); const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ subject: "", category: "General", description: "" });
  const [result, setResult] = useState(null); const [error, setError] = useState("");
  useEffect(() => { fetch("/api/help/config").then((r) => r.json()).then(setConfig).catch(() => setConfig({ enabled: false })); }, []);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  // Visual Support: screenshots go to the support team only (no AI on this form)
  const limits = config?.visual?.enabled ? config.visual : null;
  const shots = useScreenshots({ limits }); const [notice, setNotice] = useState("");
  const addFiles = (files) => { const { rejected } = shots.add(files, { orgId, surface: "form" }); setNotice(rejected.join(" ")); };

  async function submit(e) {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const res = await fetch("/api/help/ticket", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, orgId, page: "Business Workspace", attachmentIds: shots.readyIds, idempotencyKey: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}` }) });
      const data = await res.json();
      if (!res.ok) setError(data.error || "Could not send your request."); else { setResult(data); setForm({ subject: "", category: "General", description: "" }); shots.clear(); }
    } catch { setError("Could not reach the server. Please try again."); }
    setBusy(false);
  }

  return (
    <div className="space-y-4">
      <header>
        <h2 className="text-lg font-semibold">Help &amp; Support</h2>
        <p className="text-sm text-[var(--inaya-text-muted)]">Ask the Inaya team for help. We reply by email to the address you are signed in with.</p>
      </header>
      {config && !config.enabled && <Note>Inaya support is not connected yet. Please try again later.</Note>}
      <p className="max-w-xl text-xs text-[var(--inaya-text-muted)]">Support desk ({DESK_CHANNELS}): {DESK_HOURS_TEXT} Requests sent outside these hours are answered on the next working day.</p>
      <SupportPhone className="max-w-xl" />
      <div className="max-w-xl rounded border border-white/10 p-3 text-xs" id="migration-help">
        <p className="text-sm font-semibold">Moving from another system?</p>
        <p className="mt-1 text-[var(--inaya-text-muted)]">Owners and admins can move suppliers, customers, products, opening stock, employees and opening balances from Shopify, WooCommerce, QuickBooks, Xero, Zoho, Square, Loyverse, Odoo or a spreadsheet under <b>Settings → Switch to Inaya</b>. Prefer that we do it? Click <b>Let Inaya set this up for me</b> there, then email your export files to contact@inayanetwork.com with the subject "Migration request: your company name".</p>
        <div className="mt-2 flex flex-wrap gap-3">
          <a href="/docs/products/switch-to-inaya" target="_blank" rel="noopener" className="font-semibold text-[var(--inaya-accent)] hover:underline">Read the migration guide</a>
          {!result && <button type="button" className="font-semibold text-[var(--inaya-accent)] hover:underline" onClick={() => setForm((f) => ({ ...f, category: "Migration", subject: f.subject || "Migration request: ", description: f.description || "Moving from: \nCompany name in Inaya: \nAnything to leave out: \nI will email the export files to contact@inayanetwork.com." }))}>Start a migration request</button>}
        </div>
      </div>
      {result ? (
        <div className="space-y-3 rounded border border-white/10 p-4" role="status">
          <p className="text-sm font-medium">Thanks, we have your request: <span className="font-mono">{result.ticketNumber}</span></p>
          <p className="text-sm text-[var(--inaya-text-muted)]">Our team will reply by email. Keep the reference above if you need to follow up.</p>
          {result.screenshots && (result.screenshots.linked >= result.screenshots.requested
            ? <p className="text-sm text-[var(--inaya-text-muted)]">{result.screenshots.linked} {result.screenshots.linked === 1 ? "file is" : "files are"} attached to your request.</p>
            : <p className="text-sm text-amber-400">Your screenshots could not be attached. Please add them to the request in the support portal, or reply to our email with them.</p>)}
          {result.portalPath && <a className="inline-block text-sm underline" href={result.portalPath} target="_blank" rel="noreferrer">Track your requests in the support portal</a>}
          <div><button type="button" className="rounded border border-white/10 px-3 py-1.5 text-xs" onClick={() => setResult(null)}>Send another request</button></div>
        </div>
      ) : (
        <form onSubmit={submit} className="max-w-xl space-y-3" onPaste={(e) => { const f = [...(e.clipboardData?.files || [])].filter((x) => x.type.startsWith("image/")); if (f.length && limits) { e.preventDefault(); addFiles(f); } }}>
          <div><label htmlFor="help-subject" className={label}>Title</label><input id="help-subject" className={field} value={form.subject} onChange={set("subject")} maxLength={200} required minLength={3} placeholder="For example: I cannot download a file" /></div>
          <div><label htmlFor="help-category" className={label}>What is it about?</label><select id="help-category" className={field} value={form.category} onChange={set("category")}>{CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></div>
          <div><label htmlFor="help-description" className={label}>Describe what you need</label><textarea id="help-description" className={`${field} min-h-[140px]`} value={form.description} onChange={set("description")} maxLength={8000} required minLength={10} placeholder="What happened, what you expected, and any error message you saw. Please do not include passwords or private keys." /></div>
          {limits && (
            <div className="space-y-2">
              <AttachMenu compact={false} label={limits.video ? "Add screenshots or a video (optional)" : "Add screenshots (optional)"} limits={limits} onImages={addFiles} onVideo={async (f) => { const { rejected } = await shots.addVideo(f, { orgId, surface: "form" }); setNotice(rejected.join(" ")); }} />
              <ScreenshotTray shots={shots} />
              <p className="text-[11px] text-[var(--inaya-text-muted)]">Up to {limits.maxImagesPerMessage} PNG, JPEG or WebP images{limits.video ? `, or a video of up to ${limits.video.maxSeconds} seconds (MP4, MOV or WebM, ${Math.round(limits.video.maxBytes / 1048576)} MB)` : ""}. Only the Inaya support team sees them. {PRIVACY_WARNING}</p>
              {notice && <p className="text-[11px] text-red-400" role="alert">{notice}</p>}
            </div>
          )}
          {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
          <button type="submit" disabled={busy || shots.busy || (config && !config.enabled)} className="rounded border border-[var(--inaya-accent)] px-4 py-2 text-sm font-medium text-[var(--inaya-accent)] disabled:opacity-50">{busy ? "Sending..." : "Send to Inaya support"}</button>
        </form>
      )}
      <CoverUpDialog key={shots.editing?.key || "none"} item={shots.editing} onDone={(key, rects) => (rects === null ? shots.remove(key) : shots.finalize(key, rects))} />
    </div>
  );
}
