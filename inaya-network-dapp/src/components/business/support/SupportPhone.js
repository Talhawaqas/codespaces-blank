"use client";

// src/components/business/support/SupportPhone.js
//
// Business OS only: shows the US support phone (click to call), its New York hours, whether it's open now, the next opening
// in the visitor's own time, and what to do after hours. Renders nothing while the phone channel is switched off.
// compact: one line for footers and small cards.

import { useEffect, useState } from "react";
import { isPhoneOpen, nextPhoneWindow } from "../../../lib/supportPhone.js";

const fmt = (d, tz) => new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short", ...(tz ? { timeZone: tz } : {}) }).format(d);

export default function SupportPhone({ compact = false, className = "" }) {
  const [cfg, setCfg] = useState(null); const [now, setNow] = useState(null);
  useEffect(() => {
    fetch("/api/support/phone").then((r) => r.json()).then(setCfg).catch(() => setCfg({ enabled: false }));
    setNow(new Date()); const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t);
  }, []);
  if (!cfg?.enabled) return null;
  const open = now ? isPhoneOpen(now) : null;
  const next = now && !open ? nextPhoneWindow(now) : null;
  const link = <a href={cfg.tel} className="font-semibold text-[var(--inaya-accent)] hover:underline" aria-label={`Call ${cfg.label} on ${cfg.display}`}>{cfg.display}</a>;
  if (compact) return <span className={className}>US phone support: {link} (Mon to Sat, 9 AM to 12 PM ET)</span>;
  return (
    <div className={`rounded-lg border border-white/10 p-3 text-sm ${className}`} role="group" aria-label="Phone support">
      <p className="text-xs font-bold uppercase tracking-wider text-[var(--inaya-text-muted)]">{cfg.label}</p>
      <p className="mt-1 text-base">{link}</p>
      <p className="mt-1 text-xs text-[var(--inaya-text-muted)]">{cfg.hoursText}</p>
      {open === true && <p className="mt-1 text-xs font-semibold text-emerald-400">Open now</p>}
      {open === false && (
        <p className="mt-1 text-xs text-amber-300">
          Closed now.{next ? ` Next open ${fmt(next.open, cfg.timeZone)} (${fmt(next.open)} your time).` : ""} {cfg.afterHours}
        </p>
      )}
      <p className="mt-1 text-[11px] text-[var(--inaya-text-muted)]">This is a US support line, not a US office. We will never ask for your password, sign-in codes or full card number.</p>
    </div>
  );
}
