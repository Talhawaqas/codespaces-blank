// app/api/admin/founders-journey/route.js -- The Founder's Journey (founders-only history archive).
// Every request goes through founderAccess() (src/lib/foundersJourney/access.js): feature switch, personal admin
// sign-in, MFA, curator/reader grant. Switched off, the route answers 404. Nothing here sends anything to an AI model.
//
// GET  ?view=me | timeline | milestone&id= | source&id= | search&q= | progress            (reader)
//      ?view=overview | excerpts&sourceId=&version=&offset= | duplicates                 (curator)
//      Reader views take &mode=archive|chronological&cutoff=YYYY-MM-DD.
// POST { action, ... }                                                                    (curator unless noted)
//      import { payload }            -- payload from scripts/founders-journey/import.mjs; redacted again here
//      import_document { path, title, text, sourceDate }
//      curate_source { sourceId, op: review|publish|withdraw|restore, note }
//      seed_chapters | update_chapter { chapterId, patch }
//      create_milestone { input } | update_milestone { milestoneId, input }
//      link_evidence { milestoneId, excerptId, relation, note } | curate_milestone { milestoneId, op: publish|unpublish }
//      grant_reader { email, grant }  | backup | purge
//      progress { itemType, itemId, bookmark, position }                                  (reader)
import { NextResponse } from "next/server";
import { founderAccess, setReaderGrant } from "../../../../lib/foundersJourney/access.js";
import * as A from "../../../../lib/foundersJourney/archive.js";
import { redactPayload, parseDocument } from "../../../../lib/foundersJourney/sources.js";
import { runBackup } from "../../../../lib/foundersJourney/backup.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const H = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
const ok = (r) => NextResponse.json(r, { headers: H });
const err = (status, error) => NextResponse.json({ error }, { status, headers: H });
const viewOf = (u) => ({ mode: u.searchParams.get("mode") || "archive", cutoff: u.searchParams.get("cutoff") || null });

function failed(e, where) {
  if (e?.status && e.status < 500) return err(e.status, e.message);
  console.error(`founders-journey ${where} failed:`, String(e?.message || "").slice(0, 120)); // never the content
  return err(e?.status === 503 || e?.status === 502 ? e.status : 500, e?.status === 503 ? e.message : "Could not do that.");
}

export async function GET(req) {
  const u = new URL(req.url);
  const view = u.searchParams.get("view") || "me";
  const curatorViews = ["overview", "excerpts", "duplicates"];
  const who = await founderAccess(req, { need: curatorViews.includes(view) ? "curator" : "reader" });
  if (!who.ok) return err(who.status, who.error);
  try {
    if (view === "me") return ok({ email: who.email, role: who.role, timezone: A.DISPLAY_TZ });
    if (view === "timeline") return ok(await A.timeline(viewOf(u)));
    if (view === "milestone") return ok(await A.milestoneDetail({ milestoneId: u.searchParams.get("id"), ...viewOf(u) }));
    if (view === "source") return ok(await A.sourceView({ sourceId: u.searchParams.get("id"), ...viewOf(u) }));
    if (view === "search") return ok(await A.search({ q: u.searchParams.get("q"), ...viewOf(u) }));
    if (view === "progress") return ok({ items: await A.getProgress({ email: who.email }) });
    if (view === "overview") return ok(await A.curatorOverview());
    if (view === "excerpts") return ok(await A.excerptsForCurator({ sourceId: u.searchParams.get("sourceId"), version: u.searchParams.get("version"), offset: Number(u.searchParams.get("offset")) || 0 }));
    if (view === "duplicates") return ok({ groups: await A.duplicateCandidates() });
    return err(400, "Unknown view.");
  } catch (e) { return failed(e, `GET ${view}`); }
}

export async function POST(req) {
  let body; try { body = ((await req.json()) ?? {}); } catch { return err(400, "Body must be JSON."); }
  const action = body?.action;
  const who = await founderAccess(req, { need: action === "progress" ? "reader" : "curator" });
  if (!who.ok) return err(who.status, who.error);
  const actor = who.email;
  try {
    switch (action) {
      case "progress": return ok(await A.setProgress({ email: who.email, itemType: body.itemType, itemId: body.itemId, bookmark: body.bookmark, position: body.position }));
      case "import": {
        if (!body.payload || typeof body.payload !== "object") return err(400, "payload is required.");
        const job = await A.startImportJob({ kind: body.payload.kind, total: 1, actor });
        try {
          const r = await A.importSource({ payload: redactPayload(body.payload, { keepEmails: [] }), actor });
          await A.finishImportJob({ jobId: job.id, report: { status: r.status, version: r.version, excerpts: r.excerpts || 0, redactions: r.redactions?.count ?? 0 }, actor });
          return ok(r);
        } catch (e) { await A.finishImportJob({ jobId: job.id, report: {}, errors: [String(e.message).slice(0, 200)], actor }); throw e; }
      }
      case "import_document": {
        const payload = parseDocument(body.text, { path: String(body.path || "document").slice(0, 200), title: body.title, sourceDate: body.sourceDate || null });
        return ok(await A.importSource({ payload: redactPayload(payload), actor }));
      }
      case "curate_source": return ok(await A.curateSource({ sourceId: body.sourceId, action: body.op, note: body.note, actor }));
      case "seed_chapters": return ok(await A.seedChapters({ actor }));
      case "update_chapter": return ok(await A.updateChapter({ chapterId: body.chapterId, patch: body.patch, actor }));
      case "create_milestone": return ok(await A.createMilestone({ input: body.input, actor }));
      case "update_milestone": return ok(await A.updateMilestone({ milestoneId: body.milestoneId, input: body.input, actor }));
      case "link_evidence": return ok(await A.linkEvidence({ milestoneId: body.milestoneId, excerptId: body.excerptId, relation: body.relation, note: body.note, actor }));
      case "curate_milestone": return ok(await A.curateMilestone({ milestoneId: body.milestoneId, action: body.op, actor }));
      case "grant_reader": return ok(await setReaderGrant({ email: body.email, grant: !!body.grant, actor }));
      case "backup": return ok(await runBackup());
      case "purge": return ok(await A.purgeWithdrawn({ actor }));
      default: return err(400, "Unknown action.");
    }
  } catch (e) { return failed(e, `POST ${action}`); }
}
