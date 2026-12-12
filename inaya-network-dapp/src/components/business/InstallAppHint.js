"use client";

// src/components/business/InstallAppHint.js -- Tablet/PWA SOW, Phase C: installing Inaya Business OS as a web app.
//
// - Registers /business-sw.js (scope /business), which caches nothing and only shows an offline screen when a page can't
//   load. Not registered inside the Inaya desktop app, which has its own window and updater.
// - Shows a small, dismissible hint on tablets and phones that are not already running the installed app:
//   Android / Chrome / Edge: an "Install" button that opens the browser's own install prompt (only when the browser
//   offers one; we never draw a fake native prompt); iPad / iPhone Safari: the Share -> Add to Home Screen steps.
// Installing is optional: everything works in the browser too.
import { useEffect, useState } from "react";
import { inDesktopApp } from "../../lib/commerce/desktopPrint";

const DISMISS_KEY = "inaya_install_hint_dismissed";

export function isStandalone() {
  if (typeof window === "undefined") return false;
  return !!(window.matchMedia?.("(display-mode: standalone)").matches || window.matchMedia?.("(display-mode: window-controls-overlay)").matches || window.navigator.standalone);
}

/** iPadOS 13+ reports itself as a Mac; a touch screen tells them apart. */
export function isAppleTouch() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
}

/** Staged rollout switch (Tablet/PWA SOW, Phase I): NEXT_PUBLIC_INAYA_PWA=off hides the install hint and removes the Business app
 *  worker. It never touches the offline till's own worker or its saved sales (scope /business/pos-offline), so turning the
 *  tablet app off cannot strand offline transactions. */
export const PWA_ENABLED = process.env.NEXT_PUBLIC_INAYA_PWA !== "off";

export function registerBusinessWorker() {
  if (typeof navigator === "undefined" || !navigator.serviceWorker || inDesktopApp()) return;
  if (!PWA_ENABLED) {
    navigator.serviceWorker.getRegistrations?.().then((rs) => rs.forEach((r) => { if (r.active?.scriptURL?.endsWith("/business-sw.js")) r.unregister(); })).catch(() => {});
    return;
  }
  navigator.serviceWorker.register("/business-sw.js", { scope: "/business" }).catch(() => { /* not available (private mode, http): the app still works */ });
}

export default function InstallAppHint() {
  const [prompt, setPrompt] = useState(null);
  const [show, setShow] = useState(false);
  const [apple, setApple] = useState(false);

  useEffect(() => {
    registerBusinessWorker();
    if (inDesktopApp() || isStandalone()) return undefined;
    let dismissed = false; try { dismissed = localStorage.getItem(DISMISS_KEY) === "1"; } catch { /* storage blocked */ }
    if (dismissed) return undefined;
    const touch = window.matchMedia?.("(pointer: coarse)").matches;
    const ios = isAppleTouch();
    setApple(ios);
    if (ios && touch) setShow(true);
    const onPrompt = (e) => { e.preventDefault(); setPrompt(e); if (touch) setShow(true); };
    const onInstalled = () => { setShow(false); setPrompt(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); };
  }, []);

  const dismiss = () => { setShow(false); try { localStorage.setItem(DISMISS_KEY, "1"); } catch { /* storage blocked */ } };
  if (!PWA_ENABLED || !show || (!apple && !prompt)) return null;

  return (
    <div role="region" aria-label="Install Inaya Business OS" className="fixed z-[60] left-3 right-3 sm:left-auto sm:right-4 sm:w-[380px] rounded-2xl border border-[var(--inaya-border)] bg-[var(--inaya-surface)] shadow-xl p-4 text-sm text-[var(--inaya-text-primary)]" style={{ bottom: "calc(16px + env(safe-area-inset-bottom, 0px))" }}>
      <p className="font-bold mb-1">Add Inaya to this {apple ? "device's Home Screen" : "device"}</p>
      {apple ? (
        <p className="text-[var(--inaya-text-muted)] leading-relaxed">
          In Safari, tap <b>Share</b> (the square with an arrow), then <b>Add to Home Screen</b>. Inaya then opens full screen like an app, and the offline till keeps its sales more reliably.
        </p>
      ) : (
        <p className="text-[var(--inaya-text-muted)] leading-relaxed">Install Inaya Business OS so it opens full screen from your home screen, like an app. Optional: everything also works in the browser.</p>
      )}
      <div className="flex flex-wrap gap-2 mt-3">
        {prompt && (
          <button type="button" className="min-h-[44px] px-4 rounded-lg font-bold bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)]" onClick={async () => { try { await prompt.prompt(); await prompt.userChoice; } catch { /* closed */ } setPrompt(null); setShow(false); }}>Install</button>
        )}
        <a href="/docs/products/tablet-and-installed-app" className="min-h-[44px] inline-flex items-center px-4 rounded-lg font-semibold border border-[var(--inaya-border)]">How it works</a>
        <button type="button" className="min-h-[44px] px-4 rounded-lg font-semibold text-[var(--inaya-text-muted)]" onClick={dismiss}>Not now</button>
      </div>
    </div>
  );
}
