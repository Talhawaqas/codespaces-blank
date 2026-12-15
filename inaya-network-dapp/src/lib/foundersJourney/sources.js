// src/lib/foundersJourney/sources.js -- turns founder-supplied material into source payloads for the archive.
// Pure functions: nothing here reads the network, writes storage or runs uploaded content.
//
// A payload is { sourceKey, kind, title, sourceDate, datePrecision, timezone, originalHash, excerpts: [...] } and every
// excerpt is { locator, role, eventAt, datePrecision, evidenceClass, branch, parentLocator, body }. Missing dates stay
// null: nothing here invents a date. Bodies are redacted before they leave this module (redactPayload).

import { createHash } from "node:crypto";
import { redact, summarizeFindings } from "./redact.js";

export const sha256 = (s) => createHash("sha256").update(typeof s === "string" ? s : Buffer.from(s)).digest("hex");

export const LIMITS = { zipBytes: 200 * 1024 * 1024, zipEntries: 5000, entryBytes: 300 * 1024 * 1024, totalUnzipped: 600 * 1024 * 1024, conversations: 20000, textBytes: 20 * 1024 * 1024 };

/** Dated items in time order; undated items last, in their original order. */
const byDateNullsLast = (a, b) => (a.eventAt && b.eventAt ? (a.eventAt < b.eventAt ? -1 : a.eventAt > b.eventAt ? 1 : 0) : a.eventAt ? -1 : b.eventAt ? 1 : 0);
const fail = (msg) => Object.assign(new Error(msg), { status: 400 });

// ---------- ZIP (ChatGPT export) ----------
/** Reads only the entries we need from a ZIP, refusing unsafe or oversized archives before decompressing anything.
 *  unzipSync is passed in (fflate) so this stays testable. Returns { files: { name: Uint8Array } }. */
export function safeUnzip(buf, unzipSync, { want = (n) => /(^|\/)conversations\.json$/.test(n) } = {}) {
  if (!buf || buf.length === 0) throw fail("The file is empty.");
  if (buf.length > LIMITS.zipBytes) throw fail("The ZIP is larger than 200 MB.");
  if (!(buf[0] === 0x50 && buf[1] === 0x4b)) throw fail("This is not a ZIP file.");
  let entries = 0; let total = 0; const problems = [];
  let files;
  try {
    files = unzipSync(buf, {
      filter(f) {
        entries += 1;
        if (entries > LIMITS.zipEntries) { problems.push("too many files"); return false; }
        const n = f.name;
        if (n.includes("..") || n.startsWith("/") || /^[A-Za-z]:/.test(n) || n.includes("\\")) { problems.push("unsafe path"); return false; }
        if (!want(n)) return false;
        if (f.originalSize > LIMITS.entryBytes) { problems.push("file too large"); return false; }
        total += f.originalSize;
        if (total > LIMITS.totalUnzipped) { problems.push("archive expands too much"); return false; }
        return true;
      },
    });
  } catch { throw fail("The ZIP could not be read (damaged or unsupported)."); }
  if (problems.includes("unsafe path") || problems.includes("archive expands too much") || problems.includes("too many files")) throw fail(`The ZIP was refused: ${[...new Set(problems)].join(", ")}.`);
  return { files, skipped: problems };
}

// ---------- ChatGPT conversations.json ----------
const isoOrNull = (sec) => (typeof sec === "number" && Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000).toISOString() : null);
const textOf = (msg) => {
  const c = msg?.content;
  if (!c) return "";
  if (Array.isArray(c.parts)) return c.parts.map((p) => (typeof p === "string" ? p : p?.text || (p?.content_type ? `[${p.content_type}]` : ""))).join("\n").trim();
  if (typeof c.text === "string") return c.text.trim();
  return "";
};

/** Lists conversations for the selection preview (title, dates, message count) without keeping any text. */
export function previewConversations(json, { match = [] } = {}) {
  const list = Array.isArray(json) ? json : [];
  if (list.length > LIMITS.conversations) throw fail("Too many conversations in one export.");
  const terms = match.map((m) => m.toLowerCase());
  return list.map((c) => {
    const msgs = Object.values(c.mapping || {}).map((n) => n.message).filter(Boolean);
    const blob = `${c.title || ""} ${msgs.slice(0, 50).map(textOf).join(" ")}`.toLowerCase();
    return {
      id: c.conversation_id || c.id || null, title: c.title || "(untitled)",
      createdAt: isoOrNull(c.create_time), updatedAt: isoOrNull(c.update_time), messages: msgs.length,
      matches: terms.filter((t) => blob.includes(t)),
    };
  });
}

/** Parses one conversation into a payload. The canonical path is the chain from current_node up to the root; every
 *  other message is kept as an alternate (edited / regenerated) branch, never dropped and never mixed into the path. */
export function parseConversation(c) {
  const id = c.conversation_id || c.id;
  if (!id) throw fail("A conversation has no id.");
  const map = c.mapping || {};
  const canonical = new Set();
  let cur = c.current_node; const seen = new Set();
  while (cur && map[cur] && !seen.has(cur)) { seen.add(cur); canonical.add(cur); cur = map[cur].parent; }
  const excerpts = [];
  for (const [nodeId, node] of Object.entries(map)) {
    const m = node.message;
    if (!m) continue;
    const role = m.author?.role || "unknown";
    if (role === "system" || role === "tool") continue;
    const body = textOf(m);
    if (!body) continue;
    const eventAt = isoOrNull(m.create_time);
    excerpts.push({
      locator: `message:${m.id || nodeId}`, role, eventAt, datePrecision: eventAt ? "second" : "unknown",
      evidenceClass: "contemporaneous", branch: canonical.has(nodeId) ? "canonical" : "alternate",
      parentLocator: node.parent ? `message:${map[node.parent]?.message?.id || node.parent}` : null, body,
    });
  }
  excerpts.sort(byDateNullsLast);
  const createdAt = isoOrNull(c.create_time);
  return {
    sourceKey: `chatgpt:${id}`, kind: "chatgpt", title: c.title || "(untitled conversation)",
    sourceDate: createdAt ? createdAt.slice(0, 10) : null, datePrecision: createdAt ? "day" : "unknown", timezone: "UTC",
    originalHash: sha256(JSON.stringify(c)), excerpts,
  };
}

// ---------- git history ----------
/** Parses `git log --format=%H%x1f%aI%x1f%s` output. Author names and emails are deliberately not requested. */
export function parseGitLog(text, { repo }) {
  if (!repo) throw fail("repo is required");
  const excerpts = [];
  for (const line of String(text).split("\n")) {
    if (!line.trim()) continue;
    const [hash, date, ...subj] = line.split("\x1f");
    if (!/^[0-9a-f]{7,40}$/.test(hash || "")) continue;
    const d = new Date(date);
    const eventAt = Number.isNaN(d.getTime()) ? null : d.toISOString();
    excerpts.push({ locator: `commit:${hash}`, role: "commit", eventAt, datePrecision: eventAt ? "second" : "unknown", evidenceClass: "contemporaneous", branch: "canonical", parentLocator: null, body: subj.join("\x1f").trim() });
  }
  excerpts.sort(byDateNullsLast);
  const firstDated = excerpts.find((e) => e.eventAt);
  return {
    sourceKey: `git:${repo}`, kind: "git", title: `Git history: ${repo}`,
    sourceDate: firstDated ? firstDated.eventAt.slice(0, 10) : null, datePrecision: excerpts.length ? "day" : "unknown", timezone: "UTC",
    originalHash: sha256(text), excerpts,
  };
}

// ---------- Markdown / text documents (SOWs, reports) ----------
/** Splits a document by headings; the locator is the heading path plus line number. The document date is the one the
 *  curator gives (or a "Date:" line found in the first 15 lines), never the file's modified time. */
export function parseDocument(text, { path, title, sourceDate = null, evidenceClass = "contemporaneous" }) {
  const raw = String(text ?? "");
  if (Buffer.byteLength(raw) > LIMITS.textBytes) throw fail("The document is larger than 20 MB.");
  if (/\u0000/.test(raw)) throw fail("This does not look like a text document.");
  const lines = raw.split(/\r?\n/);
  let date = sourceDate;
  if (!date) {
    for (const l of lines.slice(0, 15)) {
      const m = l.match(/\bDate:?\**\s*(\d{1,2} [A-Z][a-z]+ \d{4}|\d{4}-\d{2}-\d{2})/);
      if (m) { const d = new Date(`${m[1]} UTC`); if (!Number.isNaN(d.getTime())) { date = d.toISOString().slice(0, 10); break; } }
    }
  }
  const excerpts = []; let head = "(start)"; let buf = []; let startLine = 1;
  const flush = () => { const body = buf.join("\n").trim(); if (body) excerpts.push({ locator: `${path}#L${startLine} ${head}`.slice(0, 300), role: "document", eventAt: date ? `${date}T00:00:00.000Z` : null, datePrecision: date ? "day" : "unknown", evidenceClass, branch: "canonical", parentLocator: null, body }); buf = []; };
  lines.forEach((l, i) => { const h = l.match(/^#{1,4}\s+(.*)/); if (h) { flush(); head = h[1].trim(); startLine = i + 1; } else buf.push(l); });
  flush();
  return { sourceKey: `doc:${path}`, kind: "document", title: title || head, sourceDate: date, datePrecision: date ? "day" : "unknown", timezone: "Asia/Karachi", originalHash: sha256(raw), excerpts };
}

/** Redacts every excerpt body (and the title) and records the sanitized hash. Only the redacted payload is stored. */
export function redactPayload(payload, opts = {}) {
  let findings = [];
  const t = redact(payload.title, opts); findings = findings.concat(t.findings);
  const excerpts = payload.excerpts.map((e) => { const r = redact(e.body, opts); findings = findings.concat(r.findings); return { ...e, body: r.text, contentHash: sha256(r.text) }; });
  const sanitized = { ...payload, title: t.text, excerpts };
  sanitized.sanitizedHash = sha256(JSON.stringify(excerpts.map((e) => [e.locator, e.body])));
  sanitized.redactions = { count: findings.length, byKind: summarizeFindings(findings) };
  return sanitized;
}
