// POST /api/help/visual  (multipart: file, orgId?) -- a signed-in Inaya user shares a screenshot with Inaya support.
// The image is checked, re-encoded without metadata, scanned and stored privately; it is NOT sent to any AI here.
import { helpCaller, readUpload, out, json } from "../../../../lib/support/visualRoutes.js";
import { stageVisual, visualEnabled } from "../../../../lib/support/visual.js";
import { getMembership } from "../../../../lib/orgs.js";

export const dynamic = "force-dynamic";

export async function POST(req) {
  try {
    const c = await helpCaller(req); if (c.res) return c.res;
    if (!visualEnabled(c.desk.settings)) return json({ error: "Sending screenshots is not available right now. You can still describe the problem in words.", reasonCode: "VISUAL_DISABLED" }, 403);
    const u = await readUpload(req, c.desk.settings.visual.maxImageBytes);
    if (u.error) return out(u);
    const orgId = String(u.form.get("orgId") || "");
    const customerOrgId = /^[0-9a-f]{24}$/i.test(orgId) && (await getMembership(orgId, c.session.email)) ? orgId : null;
    const surface = ["help", "form", "portal"].includes(String(u.form.get("surface"))) ? String(u.form.get("surface")) : "help";
    return out(await stageVisual({ deskOrgId: c.desk.orgId, settings: c.desk.settings, uploader: { email: c.session.email, customerOrgId, surface }, filename: u.filename, buffer: u.buffer }), 201);
  } catch (err) { console.error("help/visual upload failed:", err?.message); return json({ error: "Something went wrong. Please try again, or describe the problem in words." }, 500); }
}
