"use client";

// src/components/business/SupportAgentPanel.js
//
// The "Help" side panel for the Inaya Support Agent (POST /api/ai/support-agent). The agent diagnoses
// the problem and fixes what it safely can after the customer confirms; otherwise it hands the case to
// the Inaya team. The conversation is kept for this browser tab only.
// Visual Support: when Inaya's desk has it switched on, the customer can add screenshots (attach, paste or
// drop), and official help images come back under the assistant's reply. Text-only support is unchanged.

import { useEffect, useRef, useState } from "react";
import { useScreenshots, CoverUpDialog, ScreenshotTray, AiConsentChoice, PRIVACY_WARNING, grantConsent, AttachMenu } from "../support/ScreenshotComposer.js";

const GREETING = "Hi, I'm the Inaya support assistant. Tell me what's wrong or what you're trying to do, and I'll check your account and fix it if I can. If I can't, I'll pass it to the team.";
const SUGGESTIONS = ["My company name is missing", "A teammate didn't get their invite", "How do I pay for a package?", "I can't see the modules I need"];
const newConversationId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const platformOf = () => (typeof window === "undefined" ? "web" : window.matchMedia?.("(pointer: coarse)").matches ? (Math.min(window.innerWidth, window.innerHeight) >= 600 ? "tablet" : "mobile") : "web");

export default function SupportAgentPanel({ orgId, open, onClose }) {
  const [messages, setMessages] = useState([{ role: "assistant", content: GREETING }]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [config, setConfig] = useState(null);
  const [aiOk, setAiOk] = useState(false);
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const convRef = useRef(newConversationId());
  const endRef = useRef(null);
  const limits = config?.visual?.enabled ? config.visual : null;
  const shots = useScreenshots({ limits });

  useEffect(() => { if (open && !config) fetch("/api/help/config").then((r) => r.json()).then(setConfig).catch(() => setConfig({ enabled: false })); }, [open, config]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, busy]);
  if (!open) return null;

  const addFiles = (files) => {
    if (!limits) return;
    const list = [...(files || [])]; const vids = list.filter((f) => f.type.startsWith("video/")); const imgs = list.filter((f) => !f.type.startsWith("video/"));
    const { rejected } = shots.add(imgs, { orgId, surface: "help" }); setNotice(rejected.join(" "));
    if (vids.length) addVideo(vids[0]);
  };
  const addVideo = async (file) => { if (!limits?.video) { setNotice("Videos can't be sent right now."); return; } const { rejected } = await shots.addVideo(file, { orgId, surface: "help" }); if (rejected.length) setNotice(rejected.join(" ")); };
  const onPaste = (e) => { const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/")); if (files.length && limits) { e.preventDefault(); addFiles(files); } };

  async function send(text) {
    const content = String(text || "").trim() || (shots.readyIds.length ? (shots.items.some((x) => x.kind === "video" && x.status === "ready") ? "Here is a video of the problem." : "Here is a screenshot of the problem.") : "");
    if (!content || busy || shots.busy) return;
    const ids = shots.readyIds;
    const thumbs = shots.items.filter((x) => x.status === "ready").map((x) => ({ url: x.url, video: x.kind === "video" }));
    if (ids.length && aiOk && limits?.aiEnabled) await grantConsent(ids, limits.provider.policyVersion);
    const next = [...messages, { role: "user", content, attachmentIds: ids, thumbs, aiAllowed: ids.length ? aiOk && !!limits?.aiEnabled : undefined }];
    setMessages(next);
    setInput(""); setNotice("");
    shots.clear();
    setBusy(true);
    try {
      const res = await fetch("/api/ai/support-agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgId, conversationId: convRef.current, platform: platformOf(), messages: next.filter((m, i) => !(i === 0 && m.content === GREETING)).map((m) => ({ role: m.role, content: m.content, ...(m.attachmentIds?.length ? { attachmentIds: m.attachmentIds } : {}) })) }),
      });
      const data = await res.json().catch(() => ({}));
      setMessages((m) => [...m, { role: "assistant", content: res.ok ? data.reply : data.error || "Something went wrong. Please email contact@inayanetwork.com.", images: res.ok ? data.images || [] : [] }]);
    } catch {
      setMessages((m) => [...m, { role: "assistant", content: "I couldn't reach the server. Please check your connection or email contact@inayanetwork.com." }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[9998] flex justify-end bg-black/30" onClick={onClose}>
      <aside
        className={`h-full w-full max-w-md bg-[var(--inaya-surface)] border-l border-[var(--inaya-border)] shadow-2xl flex flex-col ${dragging ? "ring-2 ring-[var(--inaya-accent)]" : ""}`}
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => { if (limits) { e.preventDefault(); setDragging(true); } }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { if (limits) { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); } }}
        role="dialog"
        aria-label="Help and support"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--inaya-border)]">
          <div>
            <p className="text-[var(--inaya-text-primary)] font-extrabold">Help &amp; support</p>
            <p className="text-[var(--inaya-text-muted)] text-[11px]">AI support assistant · can fix common account problems</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-[var(--inaya-text-muted)] hover:text-[var(--inaya-text-primary)] text-lg">✕</button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3" role="log" aria-live="polite">
          {messages.map((m, i) => (
            <div key={i} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
              <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap ${m.role === "user" ? "bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)]" : "bg-[var(--inaya-overlay-5)] text-[var(--inaya-text-primary)]"}`}>
                {m.content}
                {m.thumbs?.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {m.thumbs.map((t, k) => (t.video ? <video key={k} src={t.url} controls muted playsInline preload="metadata" aria-label={`Video ${k + 1} you sent`} className="w-40 rounded bg-black" /> : <img key={k} src={t.url} alt={`Screenshot ${k + 1} you sent`} className="w-16 h-12 object-cover rounded" />))}
                    <p className="w-full text-[10px] opacity-80">{m.aiAllowed ? "The assistant may read these." : "For the support team only."}</p>
                  </div>
                )}
                {m.images?.length > 0 && (
                  <div className="mt-2 space-y-2">
                    {m.images.map((img) => (
                      <figure key={img.id} className="bg-[var(--inaya-surface)] rounded-lg p-1.5">
                        <a href={img.url} target="_blank" rel="noreferrer" aria-label={`Open larger: ${img.alt}`}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={img.url} alt={img.alt} className="w-full rounded" loading="lazy" />
                        </a>
                        <figcaption className="text-[11px] text-[var(--inaya-text-muted)] mt-1">{img.caption}{config?.portalPath && <> · <a className="underline" href={`${config.portalPath}?article=${img.article.slug}`} target="_blank" rel="noreferrer">{img.article.title}</a></>}</figcaption>
                      </figure>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
          {busy && <p className="text-[var(--inaya-text-muted)] text-xs">Checking your account…</p>}
          {messages.length === 1 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => send(s)} className="text-xs border border-[var(--inaya-border)] rounded-full px-3 py-1.5 text-[var(--inaya-text-primary)] hover:border-[var(--inaya-accent)]">{s}</button>
              ))}
            </div>
          )}
          <div ref={endRef} />
        </div>

        <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="p-4 border-t border-[var(--inaya-border)] space-y-2">
          {limits && shots.items.length > 0 && (
            <div className="space-y-2">
              <ScreenshotTray shots={shots} />
              <p className="text-[11px] text-amber-500">{PRIVACY_WARNING}</p>
              <AiConsentChoice limits={limits} value={aiOk} onChange={setAiOk} />
            </div>
          )}
          {notice && <p className="text-[11px] text-red-400" role="alert">{notice}</p>}
          <div className="flex gap-2">
            {limits && (
              <>
                <AttachMenu limits={limits} onImages={addFiles} onVideo={addVideo} />
              </>
            )}
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={onPaste}
              placeholder={limits ? (limits.video ? "Describe the problem (press + for a screenshot or video)…" : "Describe the problem (you can paste a screenshot)…") : "Describe the problem…"}
              maxLength={2000}
              aria-label="Your message"
              className="flex-1 bg-[var(--inaya-input,transparent)] border border-[var(--inaya-overlay-15)] rounded-xl px-3 py-2 text-sm text-[var(--inaya-text-primary)]"
            />
            <button disabled={busy || shots.busy || (!input.trim() && !shots.readyIds.length)} className="px-4 py-2 rounded-xl text-sm font-bold bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)] disabled:opacity-50">Send</button>
          </div>
        </form>
      </aside>
      <CoverUpDialog key={shots.editing?.key || "none"} item={shots.editing} onDone={(key, rects) => (rects === null ? shots.remove(key) : shots.finalize(key, rects))} />
    </div>
  );
}
