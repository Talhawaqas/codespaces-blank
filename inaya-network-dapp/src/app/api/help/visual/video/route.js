// POST /api/help/visual/video  { filename, sizeBytes, orgId?, surface? } -- starts a video upload for Inaya support.
// The browser then sends 3 MB pieces (PUT /api/help/visual/video/[id]?part=N) and finishes it (POST /api/help/visual/video/[id]).
import { helpCaller, out, json } from "../../../../../lib/support/visualRoutes.js";
import { startVideo } from "../../../../../lib/support/visualVideo.js";
import { getMembership } from "../../../../../lib/orgs.js";

export const dynamic = "force-dynamic";

export async function POST(req) {
  try {
    const c = await helpCaller(req); if (c.res) return c.res;
    let body; try { body = await req.json(); } catch { return json({ error: "Send JSON." }, 400); }
    const orgId = String(body?.orgId || "");
    const customerOrgId = /^[0-9a-f]{24}$/i.test(orgId) && (await getMembership(orgId, c.session.email)) ? orgId : null;
    const surface = ["help", "form", "portal"].includes(String(body?.surface)) ? String(body.surface) : "help";
    return out(await startVideo({ deskOrgId: c.desk.orgId, settings: c.desk.settings, uploader: { email: c.session.email, customerOrgId, surface }, filename: body?.filename, sizeBytes: body?.sizeBytes }), 201);
  } catch (err) { console.error("help/visual/video start failed:", err?.message); return json({ error: "Something went wrong. Please try again." }, 500); }
}
