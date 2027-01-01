"use client";
// src/components/business/ui/PickField.js -- a form field for choosing a document (or several) by name. value is a list of { id, name }.

import { useState } from "react";
import PickDialog from "./PickDialog";

export default function PickField({ orgId, value = [], onChange, multiple = false, label = null, button = null, className = "", ...dialog }) {
  const [open, setOpen] = useState(false);
  const words = button || (value.length ? (multiple ? "Add another document" : "Choose a different document") : "Choose a document");
  return (
    <div className={`space-y-1.5 min-w-0 ${className}`}>
      {label && <p className="text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)]">{label}</p>}
      {value.map((d) => (
        <div key={d.id} className="flex items-center gap-2 bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] rounded-lg px-2.5 py-1.5">
          <span className="flex-1 min-w-0 truncate text-xs text-[var(--inaya-text-primary)]">{d.name}</span>
          <button type="button" aria-label={`Remove ${d.name}`} className="text-[var(--inaya-text-muted)] hover:text-red-400 text-lg leading-none px-1" onClick={() => onChange(value.filter((x) => x.id !== d.id))}>×</button>
        </div>
      ))}
      <button type="button" onClick={() => setOpen(true)} className="text-[11px] font-bold px-3 py-2 rounded-lg bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)]">{words}</button>
      {open && <PickDialog orgId={orgId} {...dialog} chosen={value.map((x) => x.id)} onClose={() => setOpen(false)} onPick={(d) => { setOpen(false); onChange(multiple ? [...value, d] : [d]); }} />}
    </div>
  );
}
