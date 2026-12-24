// Help images for knowledge-base articles (Visual Support VS-03/VS-05). Needs the manage_kb support permission.
//   GET   ?orgId=&articleId=                      list
//   POST  ?orgId=  multipart { file, articleId, meta (JSON), replacesId? }   new draft (or replacement draft)
//   PATCH ?orgId=  { id, meta }                   edit a draft's alt text, caption, module, UI version...
//   PUT   ?orgId=  { id, action, note? }          submit | approve | reject | archive
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../../lib/orgs.js";
import { createHelpMedia, updateHelpMedia, transitionHelpMedia, listHelpMedia } from "../../../../../lib/support/visual.js";
import { readUpload, out, json } from "../../../../../lib/support/visualRoutes.js";
import { badInput } from "../../../../../lib/badInput.js";

export const dynamic = "force-dynamic";

async function auth(req) {
  const orgId = new URL(req.url).searchParams.get("orgId");
  if (!orgId) return { res: json({ error: "orgId is required." }, 400) };
  await ensureOrgIndexes();
  const a = await requireMembership(req, orgId);
  if (a.error) return { res: json({ error: a.error }, a.status) };
  return { orgId, membership: a.membership, email: a.session.email };
}
const wrap = (fn) => async (req) => { try { const a = await auth(req); if (a.res) return a.res; return await fn(req, a); } catch (err) { const bad = badInput(err); if (bad) return bad; console.error("help-media failed:", err?.message); return NextResponse.json({ error: "Something went wrong." }, { status: 500 }); } };

export const GET = wrap(async (req, a) => out(await listHelpMedia({ orgId: a.orgId, membership: a.membership, articleId: new URL(req.url).searchParams.get("articleId") })));
export const POST = wrap(async (req, a) => {
  const u = await readUpload(req, 10 * 1024 * 1024); if (u.error) return out(u);
  let meta = {}; try { meta = JSON.parse(String(u.form.get("meta") || "{}")); } catch { return json({ error: "meta must be JSON." }, 400); }
  return out(await createHelpMedia({ orgId: a.orgId, membership: a.membership, email: a.email, articleId: String(u.form.get("articleId") || ""), filename: u.filename, buffer: u.buffer, meta, replacesId: u.form.get("replacesId") ? String(u.form.get("replacesId")) : null }), 201);
});
export const PATCH = wrap(async (req, a) => { const b = (await req.json().catch(() => ({}))) ?? {}; return out(await updateHelpMedia({ orgId: a.orgId, membership: a.membership, email: a.email, id: b.id, meta: b.meta || {} })); });
export const PUT = wrap(async (req, a) => { const b = (await req.json().catch(() => ({}))) ?? {}; return out(await transitionHelpMedia({ orgId: a.orgId, membership: a.membership, email: a.email, id: b.id, action: b.action, note: b.note })); });
