// src/lib/foundersJourney/archive.js -- The Founder's Journey archive service (founders-only history).
//
// Rules this file enforces (SOW §5–7, founder decisions of 15 Dec 2026):
//  - Only REDACTED payloads are stored (no originals). A payload without a sanitized hash is refused.
//  - A new import of the same source with different content becomes a new version; history is never overwritten.
//    Identical content is reported as a duplicate and nothing is written.
//  - Nothing imported is published automatically. A source is published only after the curator marks the redaction
//    of its current version as reviewed; a milestone is published only when it links to evidence from a published
//    source.
//  - Readers see published material only. Chronological mode shows only what is dated on or before the cutoff
//    (Asia/Karachi dates); undated material is never shown in that mode, because it cannot be placed before the cutoff.
//  - Withdrawing a source hides it at once and schedules permanent deletion 90 days later (purgeWithdrawn).
//  - The audit log records who did what to which record, never the content.

import { archiveDb } from "./db.js";

export const PURGE_AFTER_DAYS = 90;
export const DISPLAY_TZ = "Asia/Karachi";
const KARACHI_OFFSET_MS = 5 * 3600 * 1000; // PKT is UTC+5 all year (no daylight saving)
const nowIso = () => new Date().toISOString();
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-07-06T06:22:29Z" -> "2026-07-06" in Pakistan time (null stays null). */
export function karachiDate(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : new Date(t + KARACHI_OFFSET_MS).toISOString().slice(0, 10);
}

/** Cutoff check: { mode: "archive" } shows everything; { mode: "chronological", cutoff } only dated items <= cutoff. */
export function normalizeView({ mode = "archive", cutoff = null } = {}) {
  if (mode !== "archive" && mode !== "chronological") throw bad("mode must be archive or chronological.");
  if (mode === "chronological" && !DATE_RE.test(String(cutoff || ""))) throw bad("Chronological mode needs a cutoff date (YYYY-MM-DD).");
  return { mode, cutoff: mode === "chronological" ? cutoff : null };
}
const visibleOn = (localDate, view) => view.mode === "archive" || (localDate != null && localDate <= view.cutoff);

async function audit(db, actor, action, targetType, targetId, meta = {}) {
  await db.insert("fj_audit", { at: nowIso(), actor: actor || "unknown", action, target_type: targetType, target_id: targetId ? String(targetId) : null, meta });
}

// ---------------------------------------------------------------- import
export async function startImportJob({ kind, total, actor }) {
  const db = await archiveDb();
  const [job] = await db.insert("fj_import_jobs", { kind, status: "running", total: total || 0, done: 0, errors: [], report: {}, started_by: actor, finished_at: null });
  await audit(db, actor, "import.start", "import_job", job.id, { kind, total });
  return job;
}
export async function finishImportJob({ jobId, report, errors = [], actor }) {
  const db = await archiveDb();
  const [job] = await db.update("fj_import_jobs", { id: jobId }, { status: errors.length ? "finished_with_errors" : "finished", report, errors: errors.slice(0, 200), finished_at: nowIso() });
  await audit(db, actor, "import.finish", "import_job", jobId, { errors: errors.length });
  return job;
}

/** Stores one redacted payload. Returns { status: "created" | "new_version" | "duplicate", sourceId, version }. */
export async function importSource({ payload, actor }) {
  if (!payload?.sourceKey || !Array.isArray(payload.excerpts)) throw bad("Not a source payload.");
  if (!payload.sanitizedHash || !payload.redactions) throw bad("Only redacted payloads can be imported (run the import tool's redaction step first).");
  if (payload.excerpts.length > 20000) throw bad("Too many excerpts in one source; split it.");
  const db = await archiveDb();
  const [existing] = await db.select("fj_sources", { where: { source_key: payload.sourceKey } });
  let source = existing; let version = 1; let status = "created";
  if (existing) {
    const [latest] = await db.select("fj_source_versions", { where: { source_id: existing.id }, order: ["version", "desc"], limit: 1 });
    if (latest && latest.sanitized_hash === payload.sanitizedHash) return { status: "duplicate", sourceId: existing.id, version: latest.version };
    if (existing.status === "withdrawn") throw bad("This source was withdrawn; restore it before importing a new version.", 409);
    version = (latest?.version || 0) + 1; status = "new_version";
    [source] = await db.update("fj_sources", { id: existing.id }, { current_version: version, review_status: "needs_review", title: payload.title, updated_at: nowIso() });
  } else {
    [source] = await db.insert("fj_sources", {
      source_key: payload.sourceKey, kind: payload.kind, title: payload.title, source_date: payload.sourceDate || null,
      date_precision: payload.datePrecision || "unknown", timezone: payload.timezone || "UTC",
      status: "draft", review_status: "needs_review", current_version: 1, published_version: null,
      withdrawn_at: null, purge_after: null, updated_at: nowIso(),
    });
  }
  await db.insert("fj_source_versions", { source_id: source.id, version, original_hash: payload.originalHash || null, sanitized_hash: payload.sanitizedHash, redaction_count: payload.redactions.count, redaction_kinds: payload.redactions.byKind, reviewed_at: null, reviewed_by: null, review_note: null });
  const seen = new Set();
  const rows = [];
  for (const e of payload.excerpts) {
    if (!e.locator || seen.has(e.locator)) continue; // duplicate locator inside one version: keep the first
    seen.add(e.locator);
    rows.push({ source_id: source.id, version, locator: String(e.locator).slice(0, 300), role: e.role || null, event_at: e.eventAt || null, local_date: karachiDate(e.eventAt), date_precision: e.datePrecision || "unknown", evidence_class: e.evidenceClass || "unverified", branch: e.branch || "canonical", parent_locator: e.parentLocator || null, body: e.body, content_hash: e.contentHash || null });
  }
  for (let i = 0; i < rows.length; i += 500) await db.insert("fj_excerpts", rows.slice(i, i + 500));
  await audit(db, actor, status === "created" ? "source.import" : "source.new_version", "source", source.id, { version, excerpts: rows.length, redactions: payload.redactions.count });
  return { status, sourceId: source.id, version, excerpts: rows.length, redactions: payload.redactions };
}

// ---------------------------------------------------------------- curation
/** action: review | publish | withdraw | restore. */
export async function curateSource({ sourceId, action, note = "", actor, now = new Date() }) {
  const db = await archiveDb();
  const [s] = await db.select("fj_sources", { where: { id: sourceId } });
  if (!s) throw bad("Source not found.", 404);
  if (action === "review") {
    if (s.status === "withdrawn") throw bad("Restore the source first.", 409);
    await db.update("fj_source_versions", { source_id: s.id, version: s.current_version }, { reviewed_at: now.toISOString(), reviewed_by: actor, review_note: String(note).slice(0, 1000) });
    await db.update("fj_sources", { id: s.id }, { review_status: "reviewed", updated_at: now.toISOString() });
  } else if (action === "publish") {
    if (s.status === "withdrawn") throw bad("Restore the source first.", 409);
    if (s.review_status !== "reviewed") throw bad("Review the redaction of this version before publishing it.", 409);
    await db.update("fj_sources", { id: s.id }, { status: "published", published_version: s.current_version, updated_at: now.toISOString() });
  } else if (action === "withdraw") {
    const purge = new Date(now.getTime() + PURGE_AFTER_DAYS * 86400000).toISOString();
    await db.update("fj_sources", { id: s.id }, { status: "withdrawn", withdrawn_at: now.toISOString(), purge_after: purge, updated_at: now.toISOString() });
    await unpublishUnsupportedMilestones(db, actor);
  } else if (action === "restore") {
    if (s.status !== "withdrawn") throw bad("Only a withdrawn source can be restored.", 409);
    await db.update("fj_sources", { id: s.id }, { status: "draft", published_version: null, review_status: "needs_review", withdrawn_at: null, purge_after: null, updated_at: now.toISOString() });
  } else throw bad("action must be review, publish, withdraw or restore.");
  await audit(db, actor, `source.${action}`, "source", s.id, { version: s.current_version });
  const [after] = await db.select("fj_sources", { where: { id: s.id } });
  return after;
}

/** Permanently deletes sources withdrawn more than 90 days ago (their versions, excerpts and evidence links). */
export async function purgeWithdrawn({ now = new Date(), actor = "system" } = {}) {
  const db = await archiveDb();
  const due = (await db.select("fj_sources", { where: { status: "withdrawn" } })).filter((s) => s.purge_after && s.purge_after <= now.toISOString());
  for (const s of due) {
    const ex = await db.select("fj_excerpts", { where: { source_id: s.id } });
    if (ex.length) await db.remove("fj_links", { excerpt_id: { in: ex.map((e) => e.id) } });
    await db.remove("fj_excerpts", { source_id: s.id });
    await db.remove("fj_source_versions", { source_id: s.id });
    await db.remove("fj_sources", { id: s.id });
    await audit(db, actor, "source.purge", "source", s.id, { excerpts: ex.length });
  }
  if (due.length) await unpublishUnsupportedMilestones(db, actor);
  return { purged: due.length };
}

// ---------------------------------------------------------------- published visibility
async function publishedVersions(db) {
  const rows = await db.select("fj_sources", { where: { status: "published" } });
  return new Map(rows.map((s) => [s.id, s]));
}
const excerptVisible = (e, pub) => pub.get(e.source_id)?.published_version === e.version;

async function supportingExcerpts(db, milestoneId, pub) {
  const links = await db.select("fj_links", { where: { milestone_id: milestoneId } });
  if (!links.length) return [];
  const ex = await db.select("fj_excerpts", { where: { id: { in: links.map((l) => l.excerpt_id) } } });
  const byId = new Map(ex.map((e) => [e.id, e]));
  return links.map((l) => ({ link: l, excerpt: byId.get(l.excerpt_id) })).filter((x) => x.excerpt && excerptVisible(x.excerpt, pub));
}

/** A published milestone whose only evidence was withdrawn goes back to draft (index invalidation). */
async function unpublishUnsupportedMilestones(db, actor) {
  const pub = await publishedVersions(db);
  for (const m of await db.select("fj_milestones", { where: { status: "published" } })) {
    const ev = await supportingExcerpts(db, m.id, pub);
    if (!ev.some((x) => x.link.relation === "supports")) {
      await db.update("fj_milestones", { id: m.id }, { status: "draft", updated_at: nowIso() });
      await audit(db, actor, "milestone.unpublished_no_evidence", "milestone", m.id);
    }
  }
}

// ---------------------------------------------------------------- chapters & milestones
/** Provisional outline (SOW §6), adjusted to the founder's correction that the journey starts in July 2026.
 *  Created as drafts; the curator edits and publishes them. Runs once (no-op when chapters exist). */
export const PROVISIONAL_CHAPTERS = [
  "July 2026: founding vision and constraints",
  "Sovereign storage, encryption, sharding and protocol architecture",
  "Smart contracts, testnet, technical setbacks and fixes",
  "Community, DappBay, node operators, desktop app and Inaya Learn",
  "Strategic evolution into Sovereign Business OS",
  "Enterprise modules, industry editions, commerce and offline operations",
  "AI assistants, bookkeeping, evidence and governance",
  "Pricing, funding strategy, infrastructure economics and storage optimization",
  "Market recognition, outreach and international payment preparations",
  "Customization Studio, tablet support and visual customer support",
  "Internal administration, security, billing, licensing and legacy-access transition",
  "Commercial launch readiness and the planned 1 January 2027 launch",
];
export async function seedChapters({ actor }) {
  const db = await archiveDb();
  if ((await db.select("fj_chapters", { limit: 1 })).length) return { created: 0 };
  await db.insert("fj_chapters", PROVISIONAL_CHAPTERS.map((title, i) => ({ number: i + 1, title, summary: "", status: "draft", provisional: true, updated_at: nowIso() })));
  await audit(db, actor, "chapter.seed", "chapter", null, { count: PROVISIONAL_CHAPTERS.length });
  return { created: PROVISIONAL_CHAPTERS.length };
}
export async function updateChapter({ chapterId, patch, actor }) {
  const db = await archiveDb();
  const allowed = {};
  for (const k of ["title", "summary", "period_label"]) if (k in (patch || {})) allowed[k] = String(patch[k] ?? "").slice(0, 4000);
  if ("status" in (patch || {})) { if (!["draft", "published"].includes(patch.status)) throw bad("status must be draft or published."); allowed.status = patch.status; }
  const [c] = await db.update("fj_chapters", { id: chapterId }, { ...allowed, provisional: false, updated_at: nowIso() });
  if (!c) throw bad("Chapter not found.", 404);
  await audit(db, actor, "chapter.update", "chapter", chapterId, { fields: Object.keys(allowed) });
  return c;
}

const MILESTONE_FIELDS = ["chapter_id", "title", "summary", "context", "decision", "alternatives", "challenge", "outcome", "event_start", "event_end", "date_precision", "evidence_status", "tags"];
const EVIDENCE_STATUS = ["contemporaneous", "recollection", "inferred", "unverified", "conflicting"];
const PRECISION = ["day", "month", "year", "range", "unknown"];
function cleanMilestone(input = {}) {
  const out = {};
  for (const k of MILESTONE_FIELDS) if (k in input) out[k] = input[k];
  for (const k of ["title", "summary", "context", "decision", "alternatives", "challenge", "outcome"]) if (k in out) out[k] = String(out[k] ?? "").slice(0, 8000);
  for (const k of ["event_start", "event_end"]) if (k in out && out[k] != null && out[k] !== "" && !DATE_RE.test(out[k])) throw bad(`${k} must be YYYY-MM-DD or empty.`);
  for (const k of ["event_start", "event_end"]) if (out[k] === "") out[k] = null;
  if ("date_precision" in out && !PRECISION.includes(out.date_precision)) throw bad(`date_precision must be one of ${PRECISION.join(", ")}.`);
  if ("evidence_status" in out && !EVIDENCE_STATUS.includes(out.evidence_status)) throw bad(`evidence_status must be one of ${EVIDENCE_STATUS.join(", ")}.`);
  if ("tags" in out) out.tags = (Array.isArray(out.tags) ? out.tags : []).map((t) => String(t).slice(0, 40)).slice(0, 20);
  if (out.event_start && out.event_end && out.event_end < out.event_start) throw bad("event_end is before event_start.");
  return out;
}

export async function createMilestone({ input, actor }) {
  const m = cleanMilestone(input);
  if (!m.title) throw bad("A milestone needs a title.");
  const db = await archiveDb();
  const [row] = await db.insert("fj_milestones", { date_precision: "unknown", evidence_status: "unverified", tags: [], ...m, status: "draft", revision: 1, updated_at: nowIso() });
  await audit(db, actor, "milestone.create", "milestone", row.id);
  return row;
}

/** Edits keep history: the previous state is copied to fj_milestone_revisions before the change. */
export async function updateMilestone({ milestoneId, input, actor }) {
  const db = await archiveDb();
  const [m] = await db.select("fj_milestones", { where: { id: milestoneId } });
  if (!m) throw bad("Milestone not found.", 404);
  const patch = cleanMilestone(input);
  await db.insert("fj_milestone_revisions", { milestone_id: m.id, revision: m.revision, snapshot: m, changed_by: actor, changed_at: nowIso() });
  const [after] = await db.update("fj_milestones", { id: m.id }, { ...patch, revision: m.revision + 1, updated_at: nowIso() });
  await audit(db, actor, "milestone.update", "milestone", m.id, { revision: m.revision + 1, fields: Object.keys(patch) });
  return after;
}

export async function linkEvidence({ milestoneId, excerptId, relation = "supports", note = "", actor }) {
  if (!["supports", "conflicts", "context"].includes(relation)) throw bad("relation must be supports, conflicts or context.");
  const db = await archiveDb();
  const [m] = await db.select("fj_milestones", { where: { id: milestoneId } });
  const [e] = await db.select("fj_excerpts", { where: { id: excerptId } });
  if (!m || !e) throw bad("Milestone or excerpt not found.", 404);
  const dup = await db.select("fj_links", { where: { milestone_id: milestoneId, excerpt_id: excerptId } });
  if (dup.length) return dup[0];
  const [l] = await db.insert("fj_links", { milestone_id: milestoneId, excerpt_id: excerptId, relation, note: String(note).slice(0, 1000), created_by: actor });
  await audit(db, actor, "milestone.link", "milestone", milestoneId, { excerptId, relation });
  return l;
}

/** action: publish | unpublish. Publishing needs at least one "supports" link to a published source. */
export async function curateMilestone({ milestoneId, action, actor }) {
  const db = await archiveDb();
  const [m] = await db.select("fj_milestones", { where: { id: milestoneId } });
  if (!m) throw bad("Milestone not found.", 404);
  if (action === "publish") {
    const ev = await supportingExcerpts(db, m.id, await publishedVersions(db));
    if (!ev.some((x) => x.link.relation === "supports")) throw bad("Link at least one piece of published evidence before publishing.", 409);
    if (!m.event_start && m.date_precision !== "unknown") throw bad("Give a date, or mark the date as unknown.", 409);
  } else if (action !== "unpublish") throw bad("action must be publish or unpublish.");
  const [after] = await db.update("fj_milestones", { id: m.id }, { status: action === "publish" ? "published" : "draft", updated_at: nowIso() });
  await audit(db, actor, `milestone.${action}`, "milestone", m.id);
  return after;
}

// ---------------------------------------------------------------- reader
/** Published chapters with their published milestones, filtered by the view. Hidden counts tell the reader what the
 *  cutoff is holding back, without revealing it. */
export async function timeline(viewIn) {
  const view = normalizeView(viewIn);
  const db = await archiveDb();
  const chapters = await db.select("fj_chapters", { where: { status: "published" }, order: ["number", "asc"] });
  const all = await db.select("fj_milestones", { where: { status: "published" }, order: ["event_start", "asc"] });
  const shown = all.filter((m) => visibleOn(m.event_start, view));
  const later = view.mode === "chronological" ? all.filter((m) => m.event_start && m.event_start > view.cutoff).length : 0;
  const undated = view.mode === "chronological" ? all.filter((m) => !m.event_start).length : 0;
  const pick = (m) => ({ id: m.id, chapter_id: m.chapter_id, title: m.title, summary: m.summary, event_start: m.event_start, event_end: m.event_end, date_precision: m.date_precision, evidence_status: m.evidence_status, tags: m.tags });
  return {
    view, timezone: DISPLAY_TZ,
    chapters: chapters.map((c) => ({ id: c.id, number: c.number, title: c.title, summary: c.summary, period_label: c.period_label || null, milestones: shown.filter((m) => m.chapter_id === c.id).map(pick) })),
    unassigned: shown.filter((m) => !chapters.some((c) => c.id === m.chapter_id)).map(pick),
    hiddenLater: later, hiddenUndated: undated,
  };
}

export async function milestoneDetail({ milestoneId, ...viewIn }) {
  const view = normalizeView(viewIn);
  const db = await archiveDb();
  const [m] = await db.select("fj_milestones", { where: { id: milestoneId, status: "published" } });
  if (!m || !visibleOn(m.event_start, view)) throw bad("Not found.", 404);
  const pub = await publishedVersions(db);
  const ev = (await supportingExcerpts(db, m.id, pub)).filter((x) => visibleOn(x.excerpt.local_date, view));
  return {
    milestone: m, view,
    evidence: ev.map(({ link, excerpt: e }) => ({ relation: link.relation, note: link.note, excerptId: e.id, sourceId: e.source_id, sourceTitle: pub.get(e.source_id)?.title, sourceVersion: e.version, locator: e.locator, role: e.role, eventAt: e.event_at, localDate: e.local_date, datePrecision: e.date_precision, evidenceClass: e.evidence_class, branch: e.branch, body: e.body })),
  };
}

/** Original-conversation viewer: the published version of one source, canonical branch first, alternates marked. */
export async function sourceView({ sourceId, ...viewIn }) {
  const view = normalizeView(viewIn);
  const db = await archiveDb();
  const [s] = await db.select("fj_sources", { where: { id: sourceId, status: "published" } });
  if (!s) throw bad("Not found.", 404);
  const ex = (await db.select("fj_excerpts", { where: { source_id: s.id, version: s.published_version }, order: ["event_at", "asc"] })).filter((e) => visibleOn(e.local_date, view));
  return { source: { id: s.id, title: s.title, kind: s.kind, sourceDate: s.source_date, version: s.published_version }, view, excerpts: ex.map((e) => ({ id: e.id, locator: e.locator, role: e.role, eventAt: e.event_at, localDate: e.local_date, branch: e.branch, evidenceClass: e.evidence_class, body: e.body })) };
}

export async function search({ q, ...viewIn }) {
  const view = normalizeView(viewIn);
  const query = String(q || "").trim().slice(0, 200);
  if (query.length < 2) throw bad("Type at least 2 characters.");
  const db = await archiveDb();
  const pub = await publishedVersions(db);
  const hits = (await db.textSearch("fj_excerpts", "body", query, { limit: 200 })).filter((e) => excerptVisible(e, pub) && visibleOn(e.local_date, view)).slice(0, 50);
  const ms = (await db.textSearch("fj_milestones", "title", query, { where: { status: "published" }, limit: 50 })).filter((m) => visibleOn(m.event_start, view));
  return { view, milestones: ms.map((m) => ({ id: m.id, title: m.title, event_start: m.event_start })), excerpts: hits.map((e) => ({ id: e.id, sourceId: e.source_id, sourceTitle: pub.get(e.source_id)?.title, locator: e.locator, localDate: e.local_date, body: e.body.slice(0, 400) })) };
}

export async function setProgress({ email, itemType, itemId, bookmark, position }) {
  if (!["chapter", "milestone", "source"].includes(itemType)) throw bad("itemType must be chapter, milestone or source.");
  const db = await archiveDb();
  const key = { email, item_type: itemType, item_id: String(itemId) };
  const patch = { updated_at: nowIso() };
  if (bookmark !== undefined) patch.bookmark = !!bookmark;
  if (position !== undefined) patch.position = String(position).slice(0, 200);
  const [ex] = await db.select("fj_reading_progress", { where: key });
  if (ex) return (await db.update("fj_reading_progress", key, patch))[0];
  return (await db.insert("fj_reading_progress", { ...key, bookmark: false, position: null, ...patch }))[0];
}
export async function getProgress({ email }) {
  const db = await archiveDb();
  return db.select("fj_reading_progress", { where: { email }, order: ["updated_at", "desc"] });
}

// ---------------------------------------------------------------- curator overview
export async function curatorOverview() {
  const db = await archiveDb();
  const sources = await db.select("fj_sources", { order: ["source_date", "asc"] });
  const versions = await db.select("fj_source_versions");
  const milestones = await db.select("fj_milestones", { order: ["event_start", "asc"] });
  const links = await db.select("fj_links");
  const chapters = await db.select("fj_chapters", { order: ["number", "asc"] });
  const jobs = await db.select("fj_import_jobs", { order: ["created_at", "desc"], limit: 20 });
  const vOf = (s) => versions.find((v) => v.source_id === s.id && v.version === s.current_version) || {};
  const supported = new Set(links.filter((l) => l.relation === "supports").map((l) => l.milestone_id));
  const conflicting = new Set(links.filter((l) => l.relation === "conflicts").map((l) => l.milestone_id));
  return {
    sources: sources.map((s) => ({ id: s.id, title: s.title, kind: s.kind, sourceDate: s.source_date, status: s.status, reviewStatus: s.review_status, currentVersion: s.current_version, publishedVersion: s.published_version, redactions: vOf(s).redaction_count ?? null, redactionKinds: vOf(s).redaction_kinds || {}, purgeAfter: s.purge_after })),
    chapters,
    milestones: milestones.map((m) => ({ ...m, hasEvidence: supported.has(m.id), hasConflict: conflicting.has(m.id) })),
    coverage: {
      milestonesWithoutEvidence: milestones.filter((m) => !supported.has(m.id)).length,
      milestonesWithoutDate: milestones.filter((m) => !m.event_start).length,
      milestonesWithConflicts: conflicting.size,
      sourcesNeedingReview: sources.filter((s) => s.review_status !== "reviewed" && s.status !== "withdrawn").length,
    },
    jobs,
  };
}

export async function excerptsForCurator({ sourceId, version, limit = 200, offset = 0 }) {
  const db = await archiveDb();
  const [s] = await db.select("fj_sources", { where: { id: sourceId } });
  if (!s) throw bad("Source not found.", 404);
  const v = Number(version) || s.current_version;
  const all = await db.select("fj_excerpts", { where: { source_id: s.id, version: v }, order: ["event_at", "asc"] });
  return { source: s, version: v, total: all.length, offset, excerpts: all.slice(offset, offset + Math.min(limit, 500)) };
}

/** Duplicate candidates: identical redacted text in different sources. */
export async function duplicateCandidates() {
  const db = await archiveDb();
  const all = await db.select("fj_excerpts", { where: { content_hash: { not: null } } });
  const by = new Map();
  for (const e of all) { const k = e.content_hash; if (!by.has(k)) by.set(k, []); by.get(k).push(e); }
  return [...by.values()].filter((g) => new Set(g.map((e) => e.source_id)).size > 1).map((g) => g.map((e) => ({ id: e.id, sourceId: e.source_id, locator: e.locator }))).slice(0, 100);
}
