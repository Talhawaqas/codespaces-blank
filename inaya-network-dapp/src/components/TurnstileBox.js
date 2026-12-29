"use client";

// Cloudflare Turnstile human check (faucet, 28 Dec 2026). Renders nothing when NEXT_PUBLIC_TURNSTILE_SITE_KEY is not set
// (local runs), and the server skips the check then too. onToken receives the answer, or "" when it expires or fails.

import { useEffect, useId, useRef } from "react";

const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";

function loadScript() {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!window.__inayaTurnstile) {
    window.__inayaTurnstile = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = SRC; s.async = true; s.defer = true;
      s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile did not load")));
      s.onerror = () => { window.__inayaTurnstile = null; reject(new Error("Turnstile did not load")); };
      document.head.appendChild(s);
    });
  }
  return window.__inayaTurnstile;
}

export const turnstileEnabled = () => Boolean(SITE_KEY);

/** size: "compact" (150 px) for narrow columns; the normal box needs 300 px.
 *  resetKey: change it after each faucet request, so a used answer is never sent twice (answers are single use). */
export default function TurnstileBox({ onToken, resetKey = 0, onError, size = "normal" }) {
  const box = useRef(null);
  const id = useRef(null);
  // Cloudflare's explicit-render examples pass the container as a CSS selector, so the box gets its own id.
  const domId = "turnstile-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  useEffect(() => {
    if (!SITE_KEY) return undefined;
    let alive = true;
    onToken("");
    loadScript().then((ts) => {
      if (!alive || !box.current) return;
      id.current = ts.render(`#${domId}`, {
        sitekey: SITE_KEY,
        size,
        callback: (t) => onToken(t),
        "expired-callback": () => onToken(""),
        "error-callback": () => { onToken(""); onError?.("The human check could not load. Please refresh the page."); },
      });
    }).catch(() => onError?.("The human check could not load. Please refresh the page."));
    return () => { alive = false; try { if (id.current != null) window.turnstile?.remove(id.current); } catch {} id.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);
  if (!SITE_KEY) return null;
  return <div id={domId} ref={box} className="min-h-[65px]" aria-label="Human check" />;
}
