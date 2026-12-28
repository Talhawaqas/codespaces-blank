"use client";

// app/admin/AdminExport.js -- CSV and PDF export for every admin page that shows a table (founder request, 29 Dec 2026).
// Wraps the page; when the page shows at least one <table>, an Export bar appears. CSV: every table on the page, one
// section per table, opened correctly by Excel. PDF: a clean printable report (title, date, tables) that the browser
// saves as PDF from its print screen. Exports exactly the rows the page shows; buttons and inputs are left out.
// Runs in the browser only: nothing is sent anywhere, and only a signed-in admin sees these pages.

import { useEffect, useRef, useState } from "react";

function cellText(cell) {
  const c = cell.cloneNode(true);
  c.querySelectorAll("button, input, select, textarea, svg").forEach((n) => n.remove());
  return (c.textContent || "").replace(/\s+/g, " ").trim();
}

function tableTitle(table, i) {
  let el = table;
  while (el && el !== document.body) {
    let p = el.previousElementSibling;
    while (p) {
      const h = p.matches("h1,h2,h3,h4") ? p : p.querySelector?.("h1,h2,h3,h4");
      if (h && h.textContent.trim()) return h.textContent.trim();
      p = p.previousElementSibling;
    }
    el = el.parentElement;
  }
  return `Table ${i + 1}`;
}

/** Each table as { title, rows: string[][] } (header row first). Rows with no text are skipped. */
export function readTables(root) {
  return [...root.querySelectorAll("table")].map((t, i) => ({
    title: tableTitle(t, i),
    rows: [...t.querySelectorAll("tr")].map((tr) => [...tr.querySelectorAll("th,td")].map(cellText)).filter((r) => r.some(Boolean)),
  })).filter((t) => t.rows.length);
}

export function toCsv(tables) {
  const q = (v) => (/[",\n\r]/.test(v) || /^[=+\-@]/.test(v) ? `"${(/^[=+\-@]/.test(v) ? "'" : "") + v.replace(/"/g, '""')}"` : v);
  return "\uFEFF" + tables.map((t) => (tables.length > 1 ? `${q(t.title)}\n` : "") + t.rows.map((r) => r.map(q).join(",")).join("\n")).join("\n\n") + "\n";
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export default function AdminExport({ title, children }) {
  const box = useRef(null);
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!box.current) return undefined;
    const update = () => setCount(box.current ? box.current.querySelectorAll("table").length : 0);
    update();
    const mo = new MutationObserver(update);
    mo.observe(box.current, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);

  const stamp = () => new Date().toISOString().slice(0, 16).replace("T", " ");
  const fileBase = () => `inaya-admin-${String(title || "export").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${new Date().toISOString().slice(0, 10)}`;

  function exportCsv() {
    const tables = readTables(box.current);
    const url = URL.createObjectURL(new Blob([toCsv(tables)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `${fileBase()}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function exportPdf() {
    const tables = readTables(box.current);
    const w = window.open("", "_blank");
    if (!w) { alert("Please allow pop-ups for this site to export a PDF."); return; }
    const body = tables.map((t) => `<h2>${esc(t.title)}</h2><table><thead><tr>${t.rows[0].map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${t.rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table><p class="n">${t.rows.length - 1} rows</p>`).join("");
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(fileBase())}</title><style>
      body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:24px;font-size:11px}
      h1{font-size:18px;margin:0 0 2px} .d{color:#555;margin:0 0 16px} h2{font-size:14px;margin:18px 0 6px}
      table{border-collapse:collapse;width:100%} th,td{border:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top;word-break:break-word}
      th{background:#f0f3f7} tr{page-break-inside:avoid} .n{color:#555;margin:4px 0 0}
      @page{size:A4 landscape;margin:12mm}
    </style></head><body><h1>Inaya Network Admin: ${esc(title || "Export")}</h1><p class="d">Exported ${esc(stamp())} UTC</p>${body}</body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 300);
  }

  return (
    <div ref={box}>
      {count > 0 && (
        <div className="flex justify-end gap-2 mb-3" data-export-bar>
          <button onClick={exportCsv} className="text-xs px-3 py-1.5 bg-white/5 border border-white/10 rounded-lg text-[#cbd5e1] hover:bg-white/10">Export CSV</button>
          <button onClick={exportPdf} className="text-xs px-3 py-1.5 bg-white/5 border border-white/10 rounded-lg text-[#cbd5e1] hover:bg-white/10">Export PDF</button>
        </div>
      )}
      {children}
    </div>
  );
}
