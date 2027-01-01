"use client";

// src/components/business/ui/Simple.js -- the three pieces every screen uses in the Simple view: one line that says what to do
// next with one button, a main button, and a fold for everything a beginner can leave alone.
import { useState } from "react";

export const mainButton = "min-h-[48px] px-5 rounded-xl text-[15px] font-semibold bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)] hover:brightness-110 disabled:opacity-40";
export const plainButton = "min-h-[44px] px-4 rounded-xl text-[15px] font-semibold border border-[var(--inaya-border)] bg-[var(--inaya-surface)] text-[var(--inaya-text-primary)] hover:border-[var(--inaya-accent)] disabled:opacity-40";
export const bigField = "w-full min-h-[46px] rounded-xl border border-[var(--inaya-border)] bg-[var(--inaya-surface)] px-3.5 text-base text-[var(--inaya-text-primary)] placeholder-[var(--inaya-text-muted)]";

/** What to do now: one sentence and at most two buttons, [label, onClick]. `done` marks something that was just finished. */
export function NextStep({ text, action, second, done = false }) {
  return (
    <div role="status" data-next-step="" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-[var(--inaya-accent)] bg-[var(--inaya-accent-soft)] px-5 py-3">
      <p className="flex-1 min-w-[12rem] text-base text-[var(--inaya-text-primary)]">{done && <span aria-hidden="true" className="mr-2 font-bold text-[var(--inaya-success)]">✓</span>}{text}</p>
      {second && <button type="button" onClick={second[1]} className={plainButton}>{second[0]}</button>}
      {action && <button type="button" onClick={action[1]} className={mainButton}>{action[0]}</button>}
    </div>
  );
}

/** Everything a beginner can leave alone. Closed until asked for. */
export function MoreDetails({ label = "More details", children }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t border-[var(--inaya-border)] pt-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="min-h-[44px] text-[15px] font-semibold text-[var(--inaya-accent)]">{open ? "Show less" : label}</button>
      {open && <div className="space-y-3 pb-1">{children}</div>}
    </div>
  );
}

/** A labelled field, label above. */
export function Labelled({ label, hint, children }) {
  return <label className="block text-[15px] font-semibold text-[var(--inaya-text-primary)]">{label}{hint && <span className="ml-1.5 font-normal text-[var(--inaya-text-muted)]">{hint}</span>}<span className="mt-1 block font-normal">{children}</span></label>;
}
