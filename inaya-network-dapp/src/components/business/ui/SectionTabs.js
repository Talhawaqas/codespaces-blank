"use client";

// src/components/business/ui/SectionTabs.js -- a screen's own tab bar. In the Simple view only the tabs in `main` (plus the
// open one) show, and "More" brings out the rest; in the Full view the bar is what it always was.
import { useState } from "react";
import { useSimpleView } from "../erp/ErpNavContext";

export default function SectionTabs({ tabs, main, value, onChange, guidePrefix }) {
  const simple = useSimpleView();
  const [more, setMore] = useState(false);
  const guide = (key) => (guidePrefix ? { "data-guide-id": `${guidePrefix}${key}` } : {});
  if (!simple) return (
    <div className="flex bg-[var(--inaya-surface)] border border-white/5 rounded-xl p-1 w-fit max-w-full flex-wrap">
      {tabs.map(([key, label]) => (
        <button key={key} {...guide(key)} onClick={() => onChange(key)} className={`px-4 py-2 text-xs font-bold uppercase rounded-lg ${value === key ? "bg-[#00f2fe]/15 text-[#00f2fe]" : "text-[var(--inaya-text-muted)]"}`}>{label}</button>
      ))}
    </div>
  );
  const shown = tabs.filter(([key]) => more || main.includes(key) || key === value);
  const hidden = tabs.length - tabs.filter(([key]) => main.includes(key) || key === value).length;
  return (
    <div className="flex flex-wrap gap-1 bg-[var(--inaya-surface)] border border-[var(--inaya-border)] rounded-xl p-1 w-fit max-w-full">
      {shown.map(([key, label]) => (
        <button key={key} {...guide(key)} onClick={() => onChange(key)} aria-current={value === key ? "true" : undefined} className={`min-h-[44px] px-4 text-[15px] font-semibold rounded-lg ${value === key ? "bg-[var(--inaya-accent-soft)] text-[var(--inaya-accent)]" : "text-[var(--inaya-text-muted)] hover:text-[var(--inaya-text-primary)]"}`}>{label}</button>
      ))}
      {hidden > 0 && <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="min-h-[44px] px-4 text-[15px] font-semibold rounded-lg text-[var(--inaya-text-muted)] hover:text-[var(--inaya-text-primary)]">{more ? "Show less" : `More (${hidden})`}</button>}
    </div>
  );
}
