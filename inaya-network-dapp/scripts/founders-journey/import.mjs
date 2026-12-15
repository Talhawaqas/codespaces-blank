#!/usr/bin/env node
// scripts/founders-journey/import.mjs -- OFFLINE preparation of founder-history sources (SOW §5).
// Runs on the build machine only. It reads local files, redacts them, and writes JSON files that the curator uploads
// on /admin/founders-journey (Curate -> Import). It never uploads, never calls an AI model, and never prints the text
// it reads: only counts, titles and dates.
//
//   node scripts/founders-journey/import.mjs git <repoDir> <name> <outDir>
//   node scripts/founders-journey/import.mjs chatgpt <export.zip|conversations.json> <outDir> --preview [--match inaya,shard]
//   node scripts/founders-journey/import.mjs chatgpt <export.zip|conversations.json> <outDir> --select <id,id,...>
//   node scripts/founders-journey/import.mjs doc <file.md> <outDir> [--date YYYY-MM-DD] [--title "..."]

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { unzipSync } from "fflate";
import { parseGitLog, parseConversation, previewConversations, parseDocument, redactPayload, safeUnzip, LIMITS } from "../../src/lib/foundersJourney/sources.js";

const [, , cmd, ...rest] = process.argv;
const flag = (name) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : null; };
const has = (name) => rest.includes(`--${name}`);
const die = (m) => { console.error(m); process.exit(1); };
const safeName = (s) => String(s).replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80);
const report = (p) => `${p.title} | ${p.sourceDate || "no date"} | ${p.excerpts.length} entries | ${p.redactions.count} redactions ${JSON.stringify(p.redactions.byKind)}`;
function write(outDir, payload) {
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `${safeName(payload.sourceKey)}.json`);
  writeFileSync(file, JSON.stringify(payload));
  console.log(`wrote ${file}\n  ${report(payload)}`);
}

if (cmd === "git") {
  const [dir, name, outDir] = rest;
  if (!dir || !name || !outDir) die("usage: git <repoDir> <name> <outDir>");
  const log = execFileSync("git", ["-C", resolve(dir), "log", "--format=%H%x1f%aI%x1f%s"], { maxBuffer: 64 * 1024 * 1024 }).toString();
  write(outDir, redactPayload(parseGitLog(log, { repo: name })));
} else if (cmd === "chatgpt") {
  const [file, outDir] = rest;
  if (!file || !outDir) die("usage: chatgpt <export.zip|conversations.json> <outDir> (--preview | --select ids)");
  const buf = readFileSync(file);
  let json;
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    const { files } = safeUnzip(buf, unzipSync);
    const entry = Object.keys(files)[0];
    if (!entry) die("No conversations.json in the ZIP.");
    json = JSON.parse(Buffer.from(files[entry]).toString("utf8"));
  } else {
    if (statSync(file).size > LIMITS.entryBytes) die("File too large.");
    json = JSON.parse(buf.toString("utf8"));
  }
  if (has("preview")) {
    const match = (flag("match") || "inaya,shard,testnet,node,token,business os,workspace").split(",").map((s) => s.trim()).filter(Boolean);
    const rows = previewConversations(json, { match });
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "preview.json"), JSON.stringify(rows, null, 1));
    const likely = rows.filter((r) => r.matches.length);
    console.log(`${rows.length} conversations; ${likely.length} mention Inaya-related words. Preview list (titles and dates only): ${join(outDir, "preview.json")}`);
    console.log("Unrelated personal chats are excluded unless selected explicitly with --select.");
  } else {
    const ids = new Set((flag("select") || "").split(",").map((s) => s.trim()).filter(Boolean));
    if (!ids.size) die("Pick conversations with --select id,id (see --preview).");
    const picked = json.filter((c) => ids.has(c.conversation_id || c.id));
    const missing = [...ids].filter((id) => !picked.some((c) => (c.conversation_id || c.id) === id));
    for (const c of picked) write(outDir, redactPayload(parseConversation(c)));
    if (missing.length) console.log(`Not found: ${missing.join(", ")}`);
  }
} else if (cmd === "doc") {
  const [file, outDir] = rest;
  if (!file || !outDir) die("usage: doc <file> <outDir> [--date YYYY-MM-DD] [--title ...]");
  write(outDir, redactPayload(parseDocument(readFileSync(file, "utf8"), { path: basename(file), title: flag("title"), sourceDate: flag("date") })));
} else {
  die("commands: git | chatgpt | doc (see the header of this file)");
}
