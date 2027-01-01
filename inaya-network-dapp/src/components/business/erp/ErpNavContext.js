"use client";

// src/components/business/erp/ErpNavContext.js
//
// ERP mode (docs/erp-mode-plan.md). Lets the task panel drive the sections a
// screen already has (Finance's Invoices/Expenses/... tabs) and open a
// screen's own "New ..." form, without threading props through every view.
// Outside ERP mode nothing changes: tabs stay visible, and a screen only
// follows ?section= when the URL names one.
//
//   const [tab, setTab] = useErpSection("invoices", ["invoices", "expenses"]);
//   const [tab, setTab] = useErpSection("overview", TABS);   // [[key, label], ...] also lists them in the task panel
//   const tabsHidden = useErpTabsHidden();
//   useErpCreate("invoices", () => setShowCreate(true));

import { createContext, useContext, useEffect, useRef, useState } from "react";

export const ErpNavContext = createContext({
  erp: false, simple: false, section: null, record: null, find: null, request: null,
  consumeRequest: () => {}, reportSection: () => {}, registerSections: () => {}, go: () => {}, canOpen: () => false,
});

const keyOf = (s) => (Array.isArray(s) ? s[0] : s);

/**
 * A screen's current section. Follows the task panel and ?section=, and falls back to
 * `defaultSection`. `sections` is a list of keys, or of [key, label] pairs: with labels,
 * ERP mode also lists them in the task panel under the screen (pass them only from the
 * screen's top-level tabs, never from a nested panel).
 */
export function useErpSection(defaultSection, sections) {
  const { erp, section, reportSection, registerSections } = useContext(ErpNavContext);
  const keys = sections.map(keyOf);
  const valid = (s) => !!s && keys.includes(s);
  const [tab, setTabState] = useState(() => (valid(section) ? section : defaultSection));

  useEffect(() => {
    setTabState(valid(section) ? section : defaultSection);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

  // Labelled sections are listed in the task panel while this screen is open.
  const labelled = sections.every(Array.isArray) ? JSON.stringify(sections) : null;
  useEffect(() => {
    if (!erp || !labelled) return undefined;
    registerSections({ list: JSON.parse(labelled), defaultSection });
    return () => registerSections(null);
  }, [erp, labelled, defaultSection, registerSections]);

  // A screen switching its own section (a "View contact" link, say) keeps the
  // task panel and the URL in step in ERP mode.
  const setTab = (next) => {
    setTabState(next);
    if (erp) reportSection(next);
  };
  return [tab, setTab];
}

/** The record a link points at (?record=): a screen opens it once its list has loaded. Null when there is none. */
export function useNavRecord() {
  return useContext(ErpNavContext).record || null;
}

/** The line, row or card on the screen that shows this text, or null. Never the ERX strip, a form field or the menu. */
export function lineWith(text, root = document.querySelector("main") || document.body) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n;
  while ((n = walk.nextNode())) {
    if (!n.nodeValue.includes(text)) continue; const at = n.parentElement;
    if (!at || at.closest('[aria-label="Actions for this module"], nav, aside, option, textarea, script, style, [hidden]')) continue;
    return at.closest("tr, li, article, [role=row], [role=listitem]") || at.closest("button, [class*=rounded]") || at;
  }
  return null;
}

/** Shows which line of a list a link points at: scrolls to the element marked data-record="<id>" and outlines it for a while.
 *  The list may still be loading, so it looks for a few seconds. A record the person can't see simply isn't there. */
export function RecordSpotlight() {
  const { record, find, section } = useContext(ErpNavContext);
  useEffect(() => {
    const byId = record && /^[A-Za-z0-9_-]{6,64}$/.test(record); if (!byId && !find) return undefined;
    let el = null; let off = null; let tries = 0;
    const timer = setInterval(() => {
      tries += 1; el = byId ? document.querySelector(`[data-record="${record}"]`) : null;
      if (!el && find && tries > 5) el = lineWith(find); // most lists aren't marked: look for the number or name itself
      if (!el) { if (tries > 40) clearInterval(timer); return; }
      clearInterval(timer);
      el.scrollIntoView({ block: "center" }); el.style.outline = "2px solid var(--inaya-accent, #d4a24c)"; el.style.outlineOffset = "2px"; el.setAttribute("aria-current", "true");
      off = setTimeout(() => { el.style.outline = ""; el.style.outlineOffset = ""; el.removeAttribute("aria-current"); }, 8000);
    }, 200);
    return () => { clearInterval(timer); if (off) clearTimeout(off); if (el) { el.style.outline = ""; el.style.outlineOffset = ""; el.removeAttribute("aria-current"); } };
  }, [record, find, section]);
  return null;
}

/** True in ERP mode, where the task panel replaces a screen's own tab bar. */
export function useErpTabsHidden() {
  return useContext(ErpNavContext).erp;
}

/** True in the Simple view (a new user's default): screens show their main tabs first and larger text. */
export function useSimpleView() {
  const { simple, erp } = useContext(ErpNavContext);
  return !!simple && !erp;
}

/** For a "what next" button: go(view, target) opens another screen, canOpen(view) says whether this person has it. */
export function useGo() {
  const { go, canOpen } = useContext(ErpNavContext);
  return { go, canOpen };
}

/** Runs `open` once for each "New ..." request from the task panel aimed at this section. The
 *  request is then consumed, so coming back to the screen later doesn't reopen the form. */
export function useErpCreate(section, open) {
  const { request, consumeRequest } = useContext(ErpNavContext);
  const handled = useRef(null);
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    if (!request || request.action !== "new" || request.section !== section || handled.current === request.id) return;
    handled.current = request.id;
    openRef.current();
    consumeRequest(request.id);
  }, [request, section, consumeRequest]);
}
