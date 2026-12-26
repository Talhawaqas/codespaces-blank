// src/components/business/ui/Modal.js
//
// The one dialog window of the Business workspace. Announced as a dialog to screen readers, closes with Escape, keeps the keyboard inside
// while it is open and gives the focus back to the button that opened it. `wide` is true, or a width class such as "max-w-2xl".
"use client";
import { useEffect, useId, useRef } from "react";

const FOCUS = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export default function Modal({ title, onClose, children, wide = false }) {
  const id = useId(); const box = useRef(null); const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const before = document.activeElement; const el = box.current; if (el && !el.contains(before)) el.focus({ preventScroll: true });
    const key = (e) => {
      const open = document.querySelectorAll("[data-modal]"); if (open[open.length - 1] !== el) return; // only the window on top answers
      if (e.key === "Escape" && !e.defaultPrevented) { e.stopPropagation(); close.current?.(); return; }
      if (e.key !== "Tab") return; const all = [...el.querySelectorAll(FOCUS)].filter((x) => x.offsetParent !== null); if (!all.length) return;
      const at = document.activeElement; if (e.shiftKey ? at === all[0] || at === el : at === all[all.length - 1]) { e.preventDefault(); (e.shiftKey ? all[all.length - 1] : all[0]).focus(); }
    };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); if (before?.isConnected) before.focus?.({ preventScroll: true }); };
  }, []);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60" onClick={onClose}>
      <div
        ref={box} data-modal="" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`bg-[var(--inaya-surface)] border border-white/10 rounded-2xl p-5 w-full outline-none ${typeof wide === "string" ? wide : wide ? "max-w-lg" : "max-w-md"} max-h-[85vh] overflow-y-auto`}
      >
        <div className="flex items-center justify-between gap-3 mb-4">
          <h3 id={id} className="text-[var(--inaya-text-primary)] font-bold text-sm truncate">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-[var(--inaya-text-muted)] hover:text-[var(--inaya-text-primary)] text-lg leading-none shrink-0 min-w-[28px] min-h-[28px] flex items-center justify-center"
          >
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
