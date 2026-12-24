// app/api/orgs/customization/route.js -- Customization Studio (src/lib/customization/studio.js).
//   GET  ?orgId&view=effective[&branchId][&preview=1]  -> what the workspace uses (any member; preview: owner/admin)
//   GET  ?orgId                                         -> the studio: draft, published, history, images, branch kits (owner/admin)
//   GET  ?orgId&view=export[&which=draft]               -> the configuration file (owner/admin)
//   POST { orgId, action, ... }  (owner/admin)
//        saveDraft { config, rev } | publish { rev, note? } | discard | rollback { version } | reset
//        upload { kind: logo|icon|background, dataUrl } | import { bundle, rev } | branch { branchId, kit|null }
// Personal preferences (mode, density) stay in the browser and are passed as prefs on the effective view.
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../lib/orgs.js";
import * as S from "../../../../lib/customization/studio.js";
import { badInput } from "../../../../lib/badInput.js";

export const dynamic = "force-dynamic";
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });

async function run(req, fn) {
  try {
    let body = {};
    if (req.method !== "GET") { const raw = await req.text(); if (raw.length > 2_000_000) return json({ error: "Too large." }, 413); try { body = JSON.parse(raw || "{}") ?? {}; } catch { return json({ error: "Body must be JSON." }, 400); } }
    const url = new URL(req.url);
    const orgId = url.searchParams.get("orgId") || body.orgId;
    if (!/^[a-f0-9]{24}$/i.test(String(orgId || ""))) return json({ error: "orgId is required." }, 400);
    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return json({ error: auth.error }, auth.status);
    return json(await fn({ orgId, membership: auth.membership, actorEmail: auth.session.email, body, url }));
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    if (err instanceof S.StudioError || err?.status) return json({ error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status || 400);
    console.error("customization route failed:", err?.name, String(err?.message || "").slice(0, 200));
    return json({ error: "Something went wrong." }, 500);
  }
}

export const GET = (req) => run(req, ({ orgId, membership, actorEmail, url }) => {
  const view = url.searchParams.get("view");
  if (view === "effective") {
    const prefs = { mode: url.searchParams.get("mode") || undefined, density: url.searchParams.get("density") || undefined };
    return S.effectiveFor({ orgId, membership, branchId: url.searchParams.get("branchId"), prefs, preview: url.searchParams.get("preview") === "1" });
  }
  if (view === "export") return S.exportConfig({ orgId, membership, which: url.searchParams.get("which") === "draft" ? "draft" : "published" });
  return S.getStudio({ orgId, membership, actorEmail });
});

export const POST = (req) => run(req, ({ orgId, membership, actorEmail, body }) => {
  const c = { orgId, membership, actorEmail };
  switch (body.action) {
    case "saveDraft": return S.saveDraft({ ...c, config: body.config, rev: Number(body.rev) || 0 });
    case "publish": return S.publishDraft({ ...c, rev: Number(body.rev), note: body.note });
    case "discard": return S.discardDraft(c);
    case "rollback": return S.rollbackTo({ ...c, version: Number(body.version) });
    case "reset": return S.resetToDefaults(c);
    case "upload": return S.uploadAsset({ ...c, kind: body.kind, dataUrl: body.dataUrl });
    case "import": return S.importConfig({ ...c, bundle: body.bundle, rev: Number(body.rev) || 0 });
    case "branch": return S.setBranchKit({ ...c, branchId: body.branchId, kit: body.kit === null ? null : body.kit || {} });
    default: return Promise.reject(new S.StudioError(400, "Unknown action."));
  }
});
