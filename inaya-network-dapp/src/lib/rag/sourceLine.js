// src/lib/rag/sourceLine.js
//
// The one short "Sources: Inaya FAQ · Product guide" line under an assistant's answer. Each document appears once, with a
// name a visitor understands, at most three. Client-safe: no server imports (the website's chat widget uses splitSources).

export const MAX_SOURCES = 3;

// Internal document titles that would mean nothing to a visitor. Every other title is shown as it is.
const FRIENDLY = { "inaya-knowledge-base": "Product guide", faq: "Inaya FAQ", "business-workspace-guide": "Business OS guide" };

/** Only real pages on this site or a video: never a raw file, which would open as plain text. */
const isPage = (url) => typeof url === "string" && (/^\/(?!\/)[\w\-/]+$/.test(url) || /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]+$/.test(url));

/** The source line for the chunks actually used in a reply, or "" when there are none. Never lists a source that wasn't
 *  really retrieved. `links: true` writes Markdown links, for screens that render Markdown; others get plain names. */
export function formatAttribution(chunks, { links = false } = {}) {
  const seen = new Map();
  for (const c of chunks || []) {
    const name = String(FRIENDLY[c.sourceId] || c.title || "").replace(/[[\]\s]+/g, " ").trim();
    if (name && !seen.has(name)) seen.set(name, links && isPage(c.url) ? `[${name}](${c.url})` : name);
    if (seen.size === MAX_SOURCES) break;
  }
  return seen.size ? `\n\nSources: ${[...seen.values()].join(" · ")}` : "";
}

/** Splits a reply into the answer and its source line, so the line can be shown small and left out of the history. */
export function splitSources(content) {
  const text = String(content || "");
  const m = text.match(/\n\n(Sources: [^\n]+)$/);
  return m ? { answer: text.slice(0, m.index), sources: m[1] } : { answer: text, sources: "" };
}
