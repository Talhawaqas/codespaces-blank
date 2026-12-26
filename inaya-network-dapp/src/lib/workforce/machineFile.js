// src/lib/workforce/machineFile.js -- reads the file an attendance machine (fingerprint, face, card) saves. Pure: text in, rows out.
// Known shapes: the "attlog" file of ZKTeco-type machines (number, time, check type, in/out code ... separated by tabs), and lists with
// a header row separated by comma, semicolon or tab: one line per scan, or one line per day with an in and an out time.
// A line that can't be read is reported with its line number, never guessed.
export const MAX_TEXT = 2_000_000; export const MAX_ROWS = 20000;
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const HEAD = {
  no: ["ac no", "acno", "ac no no", "emp no", "empno", "employee no", "employee number", "employee id", "emp id", "enroll no", "enroll number", "enrollnumber", "en no", "enno", "user id", "userid", "person id", "badge", "badge no", "badgenumber", "badge number", "card no", "id", "id number", "no", "number", "pin", "staff no", "staff id", "code", "employee code", "emp code"],
  name: ["name", "employee name", "emp name", "employee", "user name", "username", "person name", "full name", "staff name"],
  at: ["date time", "datetime", "date and time", "check time", "checktime", "punch time", "attendance time", "time stamp", "timestamp", "event time", "record time", "log time", "scan time", "sdatetime"],
  date: ["date", "attendance date", "punch date", "day", "work date"], time: ["time", "punch", "clock"],
  state: ["state", "status", "in out", "check type", "checktype", "punch state", "attendance status", "type", "in out mode", "inoutmode", "event", "attendance state", "io", "direction", "in out status"],
  in: ["clock in", "check in", "time in", "in time", "first in", "in", "first punch", "sign in", "check in time", "clock in time"], out: ["clock out", "check out", "time out", "out time", "last out", "out", "last punch", "sign out", "check out time", "clock out time"],
};
const TYPE = { 0: "CLOCK_IN", 1: "CLOCK_OUT", 2: "BREAK_START", 3: "BREAK_END", 4: "CLOCK_IN", 5: "CLOCK_OUT", "c in": "CLOCK_IN", "c out": "CLOCK_OUT", "check in": "CLOCK_IN", "check out": "CLOCK_OUT", checkin: "CLOCK_IN", checkout: "CLOCK_OUT", "clock in": "CLOCK_IN", "clock out": "CLOCK_OUT", in: "CLOCK_IN", out: "CLOCK_OUT", i: "CLOCK_IN", o: "CLOCK_OUT", entry: "CLOCK_IN", exit: "CLOCK_OUT", "sign in": "CLOCK_IN", "sign out": "CLOCK_OUT", "on duty": "CLOCK_IN", "off duty": "CLOCK_OUT", "break out": "BREAK_START", "break start": "BREAK_START", "out back": "BREAK_END", "break in": "BREAK_END", "break end": "BREAK_END", "overtime in": "CLOCK_IN", "overtime out": "CLOCK_OUT", "ot in": "CLOCK_IN", "ot out": "CLOCK_OUT" };

/** Splits text into cells; quotes work as in every CSV. */
function table(text, sep) {
  const out = []; let row = []; let cell = ""; let q = false; let line = 1; let first = 1; const end = () => { row.push(cell); if (row.some((c) => c.trim() !== "")) out.push({ line: first, cells: row.map((c) => c.trim()) }); row = []; cell = ""; };
  for (let i = 0; i < text.length; i++) { const ch = text[i]; if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else { if (ch === "\n") line++; cell += ch; } continue; } if (ch === '"' && cell.trim() === "") { q = true; cell = ""; } else if (ch === sep) { row.push(cell); cell = ""; } else if (ch === "\n") { end(); line++; first = line; } else if (ch !== "\r") cell += ch; }
  end(); return out;
}
/** "7/12/2026" etc. -> { d: "2026-12-07" } | { ambiguous: true } | null. order: "DMY" | "MDY" | null (not known) */
export function readDate(s, order = null) {
  const t = String(s || "").trim(); let y; let m; let d; let x;
  if ((x = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t))) [y, m, d] = x.slice(1).map(Number); else if ((x = /^(\d{4})(\d{2})(\d{2})$/.exec(t))) [y, m, d] = x.slice(1).map(Number);
  else if ((x = /^(\d{1,2})[-/. ]([A-Za-z]{3,9})[-/. ,]+(\d{4}|\d{2})$/.exec(t))) { m = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(x[2].slice(0, 3).toLowerCase()) + 1; d = Number(x[1]); y = Number(x[3]); }
  else if ((x = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(t))) { const a = Number(x[1]); const b = Number(x[2]); y = Number(x[3]); const o = order || (a > 12 ? "DMY" : b > 12 ? "MDY" : a === b ? "DMY" : null); if (!o) return { ambiguous: true }; [d, m] = o === "DMY" ? [a, b] : [b, a]; } else return null;
  if (y < 100) y += 2000; const c = new Date(Date.UTC(y, m - 1, d)); return m >= 1 && y >= 2000 && y <= 2100 && c.getUTCMonth() === m - 1 && c.getUTCDate() === d ? { d: c.toISOString().slice(0, 10) } : null;
}
export function readTime(s) { const x = /^(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?:\.\d+)?\s*([ap])?\.?\s*(m)?\.?$/i.exec(String(s || "").trim()); if (!x) return null; let h = Number(x[1]); const mi = Number(x[2]); const se = Number(x[3] || 0); if (x[4]) { if (h < 1 || h > 12) return null; h = (h % 12) + (x[4].toLowerCase() === "p" ? 12 : 0); } if (h > 23 || mi > 59 || se > 59) return null; const p = (n) => String(n).padStart(2, "0"); return `${p(h)}:${p(mi)}:${p(se)}`; }
const both = (s) => { const x = /^(\S+?)(?:T|\s+)(\d{1,2}[:.]\d{2}.*)$/.exec(String(s || "").trim()) || /^(\d{1,2} [A-Za-z]{3,9},? \d{2,4})\s+(\d{1,2}[:.]\d{2}.*)$/.exec(String(s || "").trim()); return x ? [x[1], x[2].replace(/(Z|[+-]\d{2}:?\d{2})$/, "")] : null; };

/** -> { rows: [{ no, name, at: "YYYY-MM-DDTHH:MM:SS", type | null, line }], problems: [{ line, text }], needOrder, kind } or { error } */
export function readMachineFile(text, { order = null } = {}) {
  if (typeof text !== "string" || !text.trim()) return { error: "The file is empty." }; if (text.length > MAX_TEXT) return { error: "The file is too large. Save one month at a time." }; if (/^PK\u0003\u0004|^\u00d0\u00cf|\u0000/.test(text.slice(0, 2000))) return { error: "This is an Excel file. Open it in Excel, choose Save As, then CSV, and import that file." };
  const clean = text.replace(/^\uFEFF/, ""); const head = clean.split("\n").slice(0, 30); const sep = ["\t", ";", ","].map((s) => [s, head.filter((l) => l.includes(s)).length]).sort((a, b) => b[1] - a[1])[0]; let t;
  if (sep[1]) t = table(clean, sep[0]); else t = clean.split(/\r?\n/).map((l, i) => ({ line: i + 1, cells: l.trim().split(/\s{2,}/) })).filter((r) => r.cells[0]);
  // some machines pad the attlog with spaces: "   12  2026-12-01 08:58:01  1  0"
  let col = null; let start = 0;
  for (let i = 0; i < Math.min(t.length, 15); i++) { const h = t[i].cells.map(norm); const at = (k) => { for (const w of HEAD[k]) { const j = h.indexOf(w); if (j >= 0) return j; } return -1; }; const c = Object.fromEntries(Object.keys(HEAD).map((k) => [k, at(k)])); if (c.no < 0 && c.name >= 0) c.no = c.name; if (c.no >= 0 && (c.at >= 0 || c.date >= 0 || c.time >= 0)) { col = c; start = i + 1; break; } }
  const kind = col ? (col.date >= 0 && (col.in >= 0 || col.out >= 0) ? "DAYS" : "SCANS") : "ATTLOG"; if (!col) { const f = t.find((r) => r.cells.length >= 2); if (!f || !/^\d{1,14}$/.test(f.cells[0]) || !both(f.cells[1])) return { error: "We couldn't find the columns. The first line must name them: a number or name, a date and a time." }; }
  if (t.length - start > MAX_ROWS) return { error: `At most ${MAX_ROWS.toLocaleString("en-US")} lines at once. Save one month at a time.` };
  const parsed = []; const problems = []; let ambiguous = false; let known = order;
  const dates = []; const body = t.slice(start); const cellDate = (r) => { if (!col) return both(r.cells[1])?.[0]; const s = col.at >= 0 ? r.cells[col.at] : col.date >= 0 ? r.cells[col.date] : r.cells[col.time]; return both(s)?.[0] ?? s; };
  if (!known) { let dmy = false; let mdy = false; for (const r of body) { const x = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}$/.exec(cellDate(r) || ""); if (x) { dates.push(x); if (Number(x[1]) > 12) dmy = true; if (Number(x[2]) > 12) mdy = true; } } if (dmy && mdy) return { error: "The dates in this file are mixed: some have the day first, some the month first." }; known = dmy ? "DMY" : mdy ? "MDY" : null; }
  const bad = (r, why) => { problems.push({ line: r.line, text: why }); };
  for (const r of body) {
    const g = (k) => (col[k] >= 0 ? r.cells[col[k]] || "" : ""); const no = (col ? g("no") : r.cells[0]).slice(0, 60); if (!no) { bad(r, "No number or name."); continue; } const name = col ? g("name").slice(0, 120) : ""; let ds; let ts; const typed = [];
    if (!col) { const b = both(r.cells[1]); if (!b) { bad(r, "The time can't be read."); continue; } [ds, ts] = b; typed.push([ts, r.cells.length >= 4 ? r.cells[3] : ""]); }
    else if (kind === "DAYS") { ds = g("date"); for (const [k, s] of [["in", "in"], ["out", "out"]]) if (g(k)) typed.push([g(k), s]); if (!typed.length) continue; }
    else if (col.at >= 0 || (col.date < 0 && both(g("time")))) { const b = both(col.at >= 0 ? g("at") : g("time")); if (!b) { bad(r, "The time can't be read."); continue; } [ds, ts] = b; typed.push([ts, g("state")]); } else { ds = both(g("date"))?.[0] ?? g("date"); typed.push([g("time"), g("state")]); }
    const d = readDate(ds, known); if (!d) { bad(r, `The date "${String(ds).slice(0, 30)}" can't be read.`); continue; } if (d.ambiguous) { ambiguous = true; continue; }
    let inAt = null; for (const [x, s] of typed) { const tm = readTime(both(x)?.[1] ?? x); if (!tm) { bad(r, `The time "${String(x).slice(0, 30)}" can't be read.`); continue; } const type = TYPE[norm(s)] || null; let on = d.d; if (kind === "DAYS" && type === "CLOCK_IN") inAt = tm; if (kind === "DAYS" && type === "CLOCK_OUT" && inAt && tm < inAt) on = new Date(Date.parse(`${on}T00:00:00Z`) + 86400000).toISOString().slice(0, 10); /* a night shift ends the next day */ parsed.push({ no, name, at: `${on}T${tm}`, type, line: r.line }); }
  }
  if (ambiguous) return { needOrder: true, rows: [], problems: [], kind }; if (!parsed.length && !problems.length) return { error: "There are no times in this file." }; return { rows: parsed, problems, needOrder: false, kind };
}
