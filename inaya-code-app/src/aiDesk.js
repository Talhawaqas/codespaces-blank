// src/aiDesk.js -- Inaya Code AI on the person's own computer. The rules are in ai.js; here are the folder, the AI and the keys.
//
// Two ways to an AI, and the person chooses: Inaya's AI (the picked text goes through our server to Google and isn't kept), or
// their own AI account (this program talks to that service directly, and Inaya sees nothing of it). A model on this same computer
// works too, and then nothing leaves it. Before anything goes, the person sees the exact text. Nothing is written without Apply.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AiError, buildQuestion, cleanChanges, ignoreRules, IGNORE_FILE, keptBack, MAX_FILE, planChanges, readAnswer, safePath, SYSTEM } from "./ai.js";
import { lock, unlock } from "./keystore.js";
import { companies, findProject, home, parseUrl, read, session, write } from "./store.js";

const git = (cwd, args) => new Promise((res, rej) => execFile("git", args, { cwd, maxBuffer: 64e6, windowsHide: true, env: { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" } }, (e, out, err) => (e ? rej(new AiError(e.code === "ENOENT" ? "Git isn't installed on this computer yet." : String(err).trim().split("\n").at(-1) || "Git didn't answer.")) : res(out))));

/* ---------- the folder ---------- */
/** { folder, slug, name } of a project folder, from its Inaya address. */
export async function whichProject(folder) {
  const top = (await git(folder, ["rev-parse", "--show-toplevel"]).catch(() => "")).trim(); const url = top && (await git(top, ["remote", "-v"])).match(/^\S+\s+(inaya:\/\/\S+)/m)?.[1];
  if (!url) throw new AiError("This folder isn't an Inaya Code project."); return { folder: path.resolve(top), ...parseUrl(url) };
}
/** The full path of a file inside the project, or null. A link that leads out of the folder isn't followed. */
function inside(folder, p) {
  if (!safePath(p)) return null; const root = realpathSync(folder); let at = root;
  for (const part of p.split("/")) { at = path.join(at, part); let s; try { s = lstatSync(at); } catch { continue; } if (s.isSymbolicLink()) return null; } return at.startsWith(root + path.sep) ? at : null;
}
function readFileIn(folder, p) { const f = inside(folder, p); try { if (!f || !lstatSync(f).isFile()) return null; const b = readFileSync(f); const t = b.toString("utf8"); return b.includes(0) || !Buffer.from(t, "utf8").equals(b) ? null : t; } catch { return null; } }
const rulesOf = (folder) => ignoreRules(readFileIn(folder, IGNORE_FILE));
/** Every text file a person could pick, and why some can't be. Files that git ignores aren't listed at all. */
export async function choices(folder) {
  const rules = rulesOf(folder); const names = [...new Set((await git(folder, ["ls-files", "-co", "--exclude-standard", "-z"])).split("\0").filter(Boolean))].sort(); const changed = new Set((await git(folder, ["status", "--porcelain", "-z", "--no-renames", "-uall"])).split("\0").filter(Boolean).map((l) => l.slice(3))); const files = [];
  for (const p of names) { const f = inside(folder, p); let s; try { s = f && lstatSync(f); } catch { /* deleted */ } if (!s?.isFile()) continue; const why = keptBack(p, rules) || (s.size > MAX_FILE ? "Too long to send." : ""); files.push({ path: p, size: s.size, ...(changed.has(p) ? { changed: true } : {}), ...(why ? { why } : {}) }); }
  return files;
}

/* ---------- their own AI ---------- */
const SERVICES = {
  google: { name: "Google Gemini", url: "https://generativelanguage.googleapis.com", head: (k) => ({ "x-goog-api-key": k }), models: ["/v1beta/models?pageSize=500", (d) => (d.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent")).map((m) => m.name.replace(/^models\//, ""))],
    ask: (m, p) => [`/v1beta/models/${encodeURIComponent(m)}:generateContent`, { systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: "user", parts: [{ text: p }] }], generationConfig: { maxOutputTokens: 16000 } }], answer: (d) => ({ text: (d.candidates?.[0]?.content?.parts || []).filter((x) => !x.thought).map((x) => x.text || "").join(""), cut: d.candidates?.[0]?.finishReason === "MAX_TOKENS" }) },
  anthropic: { name: "Claude", url: "https://api.anthropic.com", head: (k) => ({ "x-api-key": k, "anthropic-version": "2023-06-01" }), models: ["/v1/models?limit=200", (d) => (d.data || []).map((m) => m.id)],
    ask: (m, p) => ["/v1/messages", { model: m, max_tokens: 16000, system: SYSTEM, messages: [{ role: "user", content: p }] }], answer: (d) => ({ text: (d.content || []).filter((x) => x.type === "text").map((x) => x.text).join(""), cut: d.stop_reason === "max_tokens", refused: d.stop_reason === "refusal" }) },
  openai: { name: "ChatGPT (OpenAI)", url: "https://api.openai.com", head: (k) => ({ Authorization: `Bearer ${k}` }), models: ["/v1/models", (d) => (d.data || []).map((m) => m.id)],
    ask: (m, p) => ["/v1/chat/completions", { model: m, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: p }] }], answer: (d) => ({ text: d.choices?.[0]?.message?.content || "", cut: d.choices?.[0]?.finish_reason === "length", refused: !!d.choices?.[0]?.message?.refusal }) },
};
SERVICES.other = { ...SERVICES.openai, name: "Another AI, or one on this computer", head: (k) => (k ? { Authorization: `Bearer ${k}` } : {}) };
export const services = () => Object.entries(SERVICES).map(([id, s]) => ({ id, name: s.name, ownAddress: id === "other" }));
const here = (h) => ["localhost", "127.0.0.1", "[::1]"].includes(h);
function address(kind, url) {
  if (kind !== "other") return process.env.INAYA_CODE_AI_TEST_URL || SERVICES[kind].url; let u; try { u = new URL(String(url || "").trim()); } catch { throw new AiError("Type the address of the AI service, for example http://localhost:11434"); }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && here(u.hostname))) throw new AiError("The address must start with https://. Only an AI on this same computer may use http://."); if (u.username || u.password) throw new AiError("Put the key in the key field, not in the address."); return `${u.origin}${u.pathname.replace(/\/+$/, "").replace(/\/v1$/, "")}`;
}
async function talk(own, [where, body], wait = 300_000) {
  const s = SERVICES[own.kind]; const base = address(own.kind, own.url); let r; try { r = await fetch(base + where, { method: body ? "POST" : "GET", redirect: "error", headers: { ...s.head(own.key), ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(wait) }); } catch (e) { throw new AiError(e.name === "TimeoutError" ? `${s.name} took too long to answer.` : `${s.name} can't be reached.`); }
  const d = await r.json().catch(() => ({})); if (r.ok) return d; const said = String(d.error?.message || d.message || "").replaceAll(own.key || "\u0000", "(your key)").slice(0, 200);
  throw new AiError(r.status === 401 || r.status === 403 ? `${s.name} didn't accept your key.` : r.status === 429 ? `${s.name} says you reached the limit of your account. ${said}`.trim() : `${s.name} couldn't answer. ${said}`.trim());
}
/** Kept like the Inaya keys: locked with this computer's key store, or in a file only this user can read. Never sent to Inaya. */
export function ownAi() { const f = read("ai.json"); if (!f) return null; if (!f.box) return { kept: "file", ...f }; const { box, salt, kept, ...open } = f; try { return { ...open, kept, ...unlock(home(), "ai", f) }; } catch (e) { throw new AiError(e.message, "LOCKED"); } }
export const ownAiInfo = () => { const f = read("ai.json"); return f ? { kind: f.kind, name: SERVICES[f.kind]?.name || f.kind, model: f.model, url: f.url || "", local: f.kind === "other" && here(new URL(f.url).hostname) } : null; };
export async function modelsOf({ kind, key, url }) { if (!Object.hasOwn(SERVICES, kind)) throw new AiError("Choose which AI."); const own = { kind, key: String(key || "").trim(), url }; if (!own.key && kind !== "other") throw new AiError("Paste your key first."); const [where, pick] = SERVICES[kind].models; const list = pick(await talk(own, [where], 30_000)); if (!list.length) throw new AiError("This AI lists no models for your key."); return list.sort(); }
export async function saveOwnAi({ kind, key, url, model }) {
  const list = await modelsOf({ kind, key, url }); if (!list.includes(model)) throw new AiError("Choose a model from the list."); const secrets = { key: String(key || "").trim() }; const open = { kind, model, ...(kind === "other" ? { url: address(kind, url) } : {}) };
  const locked = lock(home(), "ai", secrets, !companies().some((c) => c.kept === "system")); write("ai.json", { ...open, ...(locked || { ...secrets, kept: "file" }) }); return ownAiInfo();
}
export const forgetOwnAi = () => { rmSync(path.join(home(), "ai.json"), { force: true }); };

/* ---------- a list of what went, on this computer only ---------- */
const LOG = "ai-log.json"; export const aiLog = () => read(LOG) || [];
const note = (x) => write(LOG, [...aiLog().slice(-499), { at: new Date().toISOString(), ...x }]);

/* ---------- asking ---------- */
const waiting = new Map(); const keepFew = () => { while (waiting.size > 20) waiting.delete(waiting.keys().next().value); };
/** What the owner allows for this project right now. Asked fresh, so switching AI off works at once. */
export async function allowed(folder) {
  const p = await whichProject(folder); const s = await session(p.slug); const project = findProject(s, p.name); const ai = s.status.ai; const off = !ai ? "AI isn't available yet." : !ai.paid ? "Inaya Code AI isn't part of your package. The owner can add it on the website." : !ai.on ? "AI is switched off. The owner can turn it on in Inaya Code on the website." : ai.off.includes(project.id) ? "The owner keeps this project away from AI." : "";
  return { ...p, call: s.call, projectId: project.id, why: off, own: !!ai?.own, left: ai ? Math.max(0, ai.limit - ai.used) : 0, limit: ai?.limit || 0 };
}
export async function aiStart(folder) { const a = await allowed(folder); return { why: a.why, own: a.own, left: a.left, limit: a.limit, mine: ownAiInfo(), services: services(), files: a.why ? [] : await choices(a.folder), shared: sharedOf(a.folder), waiting: a.why ? [] : suggestions(a.folder), setup: gatewayConfig() }; }
/** Step 1: builds the exact text and shows it. Nothing has been sent. */
export async function prepare({ folder, question, files = [], changes = false }) {
  const a = await allowed(folder); if (a.why) throw new AiError(a.why, "AI_OFF"); const rules = rulesOf(a.folder); const texts = files.map((p) => { const text = readFileIn(a.folder, p); if (text === null) throw new AiError(`${p} can't be read as text.`); return { path: p, text }; });
  let diff = { text: "", left: [] }; if (changes) { diff = cleanChanges(await git(a.folder, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "HEAD"]).catch(() => ""), rules); if (!diff.text && !files.length) throw new AiError("There are no unsaved changes to send. New files have to be chosen by name."); }
  const q = buildQuestion({ question, files: texts, changes: diff.text, rules }); const id = randomBytes(8).toString("hex"); waiting.set(id, { ...a, q, question: String(question).trim(), rules }); keepFew(); return { id, text: q.prompt, files: q.files, hidden: q.hidden, size: q.size, left: diff.left };
}
/** Step 2, after the person said yes: sends exactly the text they saw. way: "inaya" or "own". */
export async function sendQuestion({ id, way }) {
  const w = waiting.get(id); if (!w) throw new AiError("Look at the text once more before sending it."); const now = await allowed(w.folder); if (now.why) throw new AiError(now.why, "AI_OFF"); let out, to;
  if (way === "own") { if (!now.own) throw new AiError("The owner allows only Inaya's AI."); const own = ownAi(); if (!own) throw new AiError("Add your own AI key first."); const s = SERVICES[own.kind]; to = `${s.name}, ${own.model}`; out = s.answer(await talk(own, s.ask(own.model, w.q.prompt))); if (out.refused) throw new AiError(`${s.name} didn't want to answer this.`); }
  else { to = "Inaya's AI (Google)"; out = await now.call("ai.ask", { repoId: w.projectId, prompt: w.q.prompt }); }
  note({ project: w.name, company: w.slug, to, files: w.q.files.map((f) => f.path), hidden: w.q.hidden, size: w.q.size }); if (!String(out.text || "").trim()) throw new AiError("The AI gave an empty answer. Try asking it differently.");
  const a = readAnswer(out.text); w.plan = planChanges(a.edits, { allowed: w.q.files.map((f) => f.path), read: (p) => (inside(w.folder, p) && !existsSync(inside(w.folder, p)) ? null : readFileIn(w.folder, p) ?? (inside(w.folder, p) ? "" : null)), hider: w.q.hider, rules: w.rules });
  return { id, words: a.words, changes: shown(w.plan), cut: !!out.cut || a.broken > 0, to, ...(out.left !== undefined ? { left: out.left } : {}) };
}
const shown = (plan) => plan.map((c, n) => (c.ok ? { n, path: c.path, ok: true, isNew: c.isNew, parts: c.parts } : { n, path: c.path, ok: false, why: c.why }));

/* ---------- Apply ---------- */
function put(folder, c, from, to) {
  const f = inside(folder, c.path); if (!f) throw new AiError(`${c.path} leads outside the project, so it wasn't changed.`); const now = existsSync(f) ? readFileIn(folder, c.path) : null; if (now !== from) throw new AiError(`${c.path} was changed in the meantime, so it was left as it is.`);
  if (to === null) return rmSync(f); mkdirSync(path.dirname(f), { recursive: true }); if (!inside(folder, c.path)) throw new AiError(`${c.path} leads outside the project, so it wasn't changed.`); writeFileSync(f, to);
}
/** Writes the chosen suggestions into the folder. The person's own Save and send comes after, so the work is saved under their name. */
export function applyChanges({ id, pick }) {
  const w = waiting.get(id); if (!w?.plan) throw new AiError("This suggestion isn't open any more."); const chosen = w.plan.filter((c, n) => c.ok && !c.done && pick.includes(n)); if (!chosen.length) throw new AiError("Choose at least one change."); const failed = [];
  for (const c of chosen) try { put(w.folder, c, c.isNew ? null : c.before, c.after); c.done = true; } catch (e) { failed.push(e instanceof AiError ? e.message : `${c.path} couldn't be written.`); }
  if (w.file && w.plan.every((c) => !c.ok || c.done)) rmSync(w.file, { force: true }); return { folder: w.folder, applied: chosen.filter((c) => c.done).map((c) => c.path), failed, message: `With AI help: ${w.question.replace(/\s+/g, " ").slice(0, 80)}` };
}
export function undoChanges({ id }) { const w = waiting.get(id); const done = w?.plan?.filter((c) => c.done) || []; const failed = []; for (const c of done) try { put(w.folder, c, c.after, c.isNew ? null : c.before); c.done = false; } catch (e) { failed.push(e.message); } return { undone: done.filter((c) => !c.done).map((c) => c.path), failed }; }

/* ---------- the gateway: their own AI tools (aiTools.js) ---------- */
const SHARE = "ai-share.json"; const spot = (folder) => { const r = realpathSync.native(folder); return process.platform === "win32" ? r.toLowerCase() : r; };
export function sharedOf(folder) { const s = read(SHARE)?.[spot(folder)]; return s && s.until > new Date().toISOString() ? s : null; }
export function sharedAll() { const now = new Date().toISOString(); return Object.values(read(SHARE) || {}).filter((s) => s.until > now && existsSync(s.folder)); }
/** Lets the person's own AI tools read these files, for some hours. */
export async function share({ folder, files, hours = 8 }) {
  const a = await allowed(folder); if (a.why) throw new AiError(a.why, "AI_OFF"); if (!a.own) throw new AiError("The owner allows only Inaya's AI, so your own AI tools can't be connected."); const can = new Set((await choices(a.folder)).filter((f) => !f.why).map((f) => f.path)); const list = files.filter((f) => can.has(f)); if (!list.length) throw new AiError("Choose the files your AI tools may read.");
  const h = Math.min(Math.max(Number(hours) || 8, 1), 72); const x = { folder: a.folder, slug: a.slug, name: a.name, files: list, until: new Date(Date.now() + h * 3600_000).toISOString() }; write(SHARE, { ...read(SHARE), [spot(a.folder)]: x }); return x;
}
/** Stops every sharing this folder belongs to, also when asked from a folder inside the project. Better one too many than one that goes on. */
export function stopSharing({ folder }) {
  const here = spot(folder); const all = read(SHARE) || {}; const left = Object.entries(all).filter(([key, s]) => { let top = key; try { top = spot(s.folder); } catch { /* moved or gone */ } return here !== top && here !== key && !here.startsWith(top.endsWith(path.sep) ? top : top + path.sep); });
  write(SHARE, Object.fromEntries(left)); return Object.keys(all).length - left.length;
}
export const readShared = (s, p) => (s.files.includes(p) && !keptBack(p, rulesOf(s.folder)) ? readFileIn(s.folder, p) : null);
export const noteTool = note;
const boxOf = (folder) => path.join(folder, ".git", "inaya", "ai");
/** A tool's suggestion waits here, inside the project's .git folder, until the person looks at it. */
export function keepSuggestion(s, { edits, title, tool, hider }) {
  const rules = rulesOf(s.folder); const plan = planChanges(edits, { allowed: s.files, read: (p) => (inside(s.folder, p) && !existsSync(inside(s.folder, p)) ? null : readFileIn(s.folder, p) ?? (inside(s.folder, p) ? "" : null)), hider, rules }); const good = plan.filter((c) => c.ok); if (!good.length) return { saved: false, plan };
  const box = boxOf(s.folder); mkdirSync(box, { recursive: true }); if (readdirSync(box).length >= 50) throw new AiError("50 suggestions are already waiting. The person has to look at those first."); const id = `${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`; const f = path.join(box, `${id}.json`); writeFileSync(`${f}.tmp`, JSON.stringify({ at: new Date().toISOString(), title, tool, plan }), { mode: 0o600 }); renameSync(`${f}.tmp`, f); return { saved: true, id, plan };
}
const oneOf = (folder, id) => { if (!/^[0-9a-z]+-[0-9a-f]{8}$/.test(id)) return null; const f = path.join(boxOf(folder), `${id}.json`); try { return { f, ...JSON.parse(readFileSync(f, "utf8")) }; } catch { return null; } };
export function suggestions(folder) { let l = []; try { l = readdirSync(boxOf(folder)).filter((n) => n.endsWith(".json")).sort(); } catch { /* none yet */ } return l.map((n) => ({ id: n.slice(0, -5), x: oneOf(folder, n.slice(0, -5)) })).filter((y) => y.x).map(({ id, x }) => ({ id, at: x.at, title: x.title, tool: x.tool, files: x.plan.filter((c) => c.ok).length })); }
export async function openSuggestion({ folder, id }) { const p = await whichProject(folder); const x = oneOf(p.folder, id); if (!x) throw new AiError("This suggestion isn't there any more."); const key = randomBytes(8).toString("hex"); waiting.set(key, { ...p, plan: x.plan, question: x.title || "a suggestion", file: x.f }); keepFew(); return { id: key, words: x.title, changes: shown(x.plan), to: x.tool }; }
export async function dropSuggestion({ folder, id }) { const p = await whichProject(folder); const x = oneOf(p.folder, id); if (x) rmSync(x.f, { force: true }); }
/** What to paste into Claude Desktop, Claude Code, Cursor and other tools that can start a local MCP server. */
export function gatewayConfig() { let l; try { l = JSON.parse(readFileSync(path.join(home(), "bin", "launch.json"), "utf8")); } catch { l = { exe: process.execPath, script: path.resolve(process.argv[1] || "inaya-code.mjs"), asNode: false }; } return { mcpServers: { "inaya-code": { command: l.exe, args: [l.script, "ai-tools"], ...(l.asNode ? { env: { ELECTRON_RUN_AS_NODE: "1" } } : {}) } } }; }
