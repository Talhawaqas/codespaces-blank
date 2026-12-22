"use client";

// src/components/business/AIWidget.js
//
// Floating AI assistant bubble, mirroring the main dApp's docs-assistant
// widget (the "AI DOCS ASSISTANT" section in app/page.js) so Business
// Workspace has the same proactive "opens itself and offers help"
// behavior -- layered on top of whatever view the user is already on,
// rather than navigating them away to the dedicated AI Assistant tab
// (AIAssistantView, still there unchanged for anyone who wants the full
// page). Same backend (/api/ai/business-chat, session-cookie authenticated)
// as that view; a separate, shorter-lived chat history is an acceptable
// tradeoff for not hijacking the user's current view to auto-open it.

import { useState, useEffect, useRef, useCallback } from "react";
import GuidedTaskPanel from "./GuidedTaskPanel";
import VoiceAssistantControl from "./VoiceAssistantControl";

const SUGGESTIONS = [
  "What's overdue for my approval?",
  "Summarize this week's activity",
  "Which documents need review?",
  "Help me create a purchase order",
];

/** A link to a screen of this workspace ("/business?view=...") is clickable; everything else stays plain text. */
function withScreenLinks(text) {
  if (typeof text !== "string" || !text.includes("/business?view=")) return text;
  return text.split(/(\/business\?view=[A-Za-z0-9&=_-]+)/g).map((part, i) => (i % 2 ? <a key={i} href={part} className="underline font-bold">Open it</a> : part));
}

/** One action the assistant looked up, with the person's own Approve button. It sends exactly the version shown here. */
function ApproveCard({ card, orgId }) {
  const [state, setState] = useState("ready"); const [note, setNote] = useState("");
  const approve = async () => {
    if (state !== "ready") return; setState("busy"); setNote("");
    try {
      const res = await fetch(`/api/orgs/actions/${card.id}/approve`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId, version: card.version, contentHash: card.contentHash }) }); const d = await res.json().catch(() => ({}));
      if (!res.ok || d.error) throw new Error(d.error || "It didn't go through."); setState("done"); setNote(d.duplicate ? `Already done: ${d.receipt?.number || card.number}.` : `Done: ${d.receipt?.number || card.number}.`);
    } catch (e) { setState("failed"); setNote(e.message); }
  };
  return <div className="mt-2 rounded-xl border border-[#00f2fe]/40 p-3 font-sans whitespace-normal" data-erx-card={card.number}>
    <p className="font-bold">{card.title}</p>
    <ul className="mt-1 list-disc pl-4 space-y-0.5">{card.after.map((t, i) => <li key={i}>{t}</li>)}</ul>
    {card.message && <details className="mt-1"><summary className="cursor-pointer">The email to {card.message.to}</summary><p className="mt-1 font-bold">{card.message.subject}</p><p className="whitespace-pre-wrap">{card.message.text}</p></details>}
    {card.warnings.map((t, i) => <p key={i} className="mt-1 text-amber-400">{t}</p>)}
    <div className="mt-2 flex flex-wrap items-center gap-2">{["ready", "busy"].includes(state) && <button onClick={approve} disabled={state === "busy"} className="min-h-[36px] rounded-lg bg-[#00f2fe] px-3 font-bold text-[#060913] disabled:opacity-60">{state === "busy" ? "One moment…" : `Approve: ${card.button.toLowerCase()}`}</button>}<a href={card.link} className="underline">{state === "failed" ? "Open it to decide" : "See the facts"}</a></div>
    {note && <p role="status" className={`mt-1 ${state === "failed" ? "text-red-400" : "text-emerald-400"}`}>{note}</p>}
  </div>;
}

export default function AIWidget({ orgId, currentView, guidedTask, onGuidedTaskChange, voiceEnabled = false, autoOpen = true }) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState([
    { role: "assistant", content: "👋 Hi — I can help with your company's departments, projects, documents, and approvals. What do you need?" },
  ]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const scrollRef = useRef(null);
  const inputRef = useRef(null);

  // Inaya AI Voice Assistant SOW -- voiceEnabled comes from the parent's
  // orgAiPolicy state (fetched once, updated live the moment the Settings
  // toggle is flipped), never re-fetched here -- an independent fetch on
  // mount alone would go stale for as long as this widget stayed mounted
  // after someone flipped the Settings toggle in the same session. Still
  // never trusted as the real authorization boundary either way (the
  // voice-session/voice-tool-relay routes both re-check server-side).

  // Proactively open once per browser session, a few seconds after the
  // workspace loads -- same reasoning as the dApp widget's identical
  // effect: offer help again on a fresh visit, don't re-interrupt every
  // SPA view change within the same session. ERP mode passes autoOpen=false:
  // a panel opening by itself interrupts people mid-task in a desktop ERP.
  useEffect(() => {
    if (typeof window === "undefined" || !autoOpen) return;
    // Tablet/PWA SOW: never on touch screens. On a tablet the panel covers half the screen (half the till on Point of Sale),
    // and a shared till starts a new session every shift. The assistant button stays one tap away.
    if (window.matchMedia?.("(pointer: coarse)").matches) return;
    if (sessionStorage.getItem("inaya_business_ai_auto_opened")) return;
    const timer = setTimeout(() => {
      setIsOpen(true);
      sessionStorage.setItem("inaya_business_ai_auto_opened", "1");
    }, 4000);
    return () => clearTimeout(timer);
  }, [autoOpen]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, sending]);

  useEffect(() => {
    if (isOpen && inputRef.current) inputRef.current.focus();
  }, [isOpen]);

  async function send(text) {
    const trimmed = (text ?? input).trim();
    if (!trimmed || sending) return;
    const next = [...messages, { role: "user", content: trimmed }];
    setMessages(next);
    setInput("");
    setSending(true);
    setError("");
    try {
      const res = await fetch("/api/ai/business-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgId, messages: next.map(({ role, content }) => ({ role, content })), currentView }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Something went wrong.");
      setMessages((prev) => [...prev, { role: "assistant", content: data.reply, cards: data.cards || [] }]);
      // The model may have called a guided-task tool (start/advance/pause/
      // cancel) -- re-check so the dock stays in sync even when the state
      // change came from chat rather than the panel's own buttons/events.
      if (onGuidedTaskChange) {
        fetch(`/api/orgs/guided-tasks?orgId=${orgId}`)
          .then((r) => r.json())
          .then((d) => onGuidedTaskChange(d.tasks?.[0] || null))
          .catch(() => {});
      }
    } catch (err) {
      setError(err.message || "Something went wrong.");
    } finally {
      setSending(false);
    }
  }

  // Every voice tool call is relayed through the same authorized backend
  // path text tools use (runBusinessTool via /api/ai/voice-tool-relay) --
  // this callback never executes anything itself, only forwards.
  const handleVoiceToolCall = useCallback(async (toolName, args) => {
    const res = await fetch("/api/ai/voice-tool-relay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, toolName, args, currentView }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "This lookup failed unexpectedly.");
    if (onGuidedTaskChange) {
      fetch(`/api/orgs/guided-tasks?orgId=${orgId}`)
        .then((r) => r.json())
        .then((d) => onGuidedTaskChange(d.tasks?.[0] || null))
        .catch(() => {});
    }
    return data.result;
  }, [orgId, currentView, onGuidedTaskChange]);

  // Voice turns render through the exact same message-bubble list text
  // uses -- no separate transcript UI.
  const [coarse, setCoarse] = useState(false);
  useEffect(() => { setCoarse(!!window.matchMedia?.("(pointer: coarse)").matches); }, []);

  const handleVoiceTranscriptEntry = useCallback((entry) => {
    setMessages((prev) => [...prev, { role: entry.role, content: entry.text }]);
  }, []);

  if (!isOpen) {
    // On a touch tablet the floating button sits on top of the till's Pay
    // button, so the till hides it; the assistant is one tap away everywhere else.
    if (currentView === "pos" && coarse) return null;
    return (
      <button
        aria-label="Open assistant"
        onClick={() => setIsOpen(true)}
        className="fixed bottom-5 right-5 z-[9998] w-14 h-14 rounded-full bg-gradient-to-r from-violet-400 to-[#00f2fe] text-[#060913] shadow-[0_0_25px_rgba(167,139,250,0.35)] flex items-center justify-center text-2xl active:scale-95 transition-transform hover:brightness-110"
        title="Ask the Business AI Assistant"
      >
        🤖
      </button>
    );
  }

  return (
    <div className="fixed inset-0 z-[9998] w-full h-full sm:inset-auto sm:bottom-24 sm:right-5 sm:w-[92vw] sm:max-w-sm sm:h-[70vh] sm:max-h-[560px] bg-[#090e1a]/75 sm:border sm:border-violet-400/25 sm:rounded-2xl shadow-[0_8px_40px_rgba(167,139,250,0.25)] backdrop-blur-xl flex flex-col overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3.5 border-b border-white/10 bg-[#0b1426]/80 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg shrink-0 bg-violet-400/15 border border-violet-400/30 flex items-center justify-center text-sm">🤖</div>
          <div className="min-w-0">
            <div className="text-[var(--inaya-text-primary)] text-xs font-bold font-mono truncate">Business AI Assistant</div>
            <div className="text-[11px] text-[#8a96ab] font-mono">Grounded in your org's real data</div>
          </div>
        </div>
        <button onClick={() => setIsOpen(false)} aria-label="Close assistant" className="text-[#8a96ab] hover:text-[var(--inaya-text-primary)] font-mono text-sm shrink-0 px-1 min-w-[40px] min-h-[40px]">✕</button>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 pb-6 space-y-3 overscroll-contain">
        {guidedTask && <GuidedTaskPanel orgId={orgId} task={guidedTask} onTaskChange={onGuidedTaskChange} compact />}
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
            <div
              className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs font-mono leading-relaxed whitespace-pre-wrap break-words ${
                m.role === "user" ? "bg-gradient-to-r from-violet-400 to-[#00f2fe] text-[#060913] font-semibold" : "bg-white/[0.04] border border-white/10 text-[var(--inaya-text-primary)]"
              }`}
            >
              {withScreenLinks(m.content)}
              {(m.cards || []).map((c) => <ApproveCard key={c.id} card={c} orgId={orgId} />)}
            </div>
          </div>
        ))}
        {sending && (
          <div className="flex justify-start">
            <div className="bg-white/[0.04] border border-white/10 text-[#8a96ab] rounded-2xl px-3.5 py-2.5 text-xs font-mono flex items-center gap-1.5">
              <span className="animate-pulse">●</span> Thinking…
            </div>
          </div>
        )}
        {messages.length <= 1 && !sending && (
          <div className="flex flex-wrap gap-2 pt-2">
            {SUGGESTIONS.map((s) => (
              <button key={s} onClick={() => send(s)} className="text-[12px] text-[var(--inaya-text-primary)] bg-white/5 hover:bg-white/10 border border-white/10 rounded-full px-3 py-1.5">
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && <p className="text-red-400 text-[12px] px-4 pb-2">{error}</p>}

      <div className="flex items-center gap-2 p-3 border-t border-white/10 shrink-0">
        <VoiceAssistantControl
          orgId={orgId}
          currentView={currentView}
          onToolCall={handleVoiceToolCall}
          onTranscriptEntry={handleVoiceTranscriptEntry}
          enabled={voiceEnabled}
          compact
        />
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          placeholder="Ask about documents, approvals, activity…"
          disabled={sending}
          className="flex-1 bg-black/45 border border-white/15 rounded-xl px-3.5 py-2 text-xs text-[var(--inaya-text-primary)] placeholder-[#8a96ab]"
        />
        <button
          onClick={() => send()}
          disabled={sending || !input.trim()}
          className="w-9 h-9 shrink-0 rounded-xl bg-gradient-to-r from-violet-400 to-[#00f2fe] flex items-center justify-center disabled:opacity-40"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-4 h-4 text-black">
            <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}
