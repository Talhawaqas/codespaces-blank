// POST /api/help/visual/:id/consent  Body: { grant: true|false, policyVersion }
// The uploader allows (or stops) the AI provider reading this one screenshot. Separate from sharing it with support.
import { helpCaller, out, json } from "../../../../../../lib/support/visualRoutes.js";
import { setVisualConsent, visualAiEnabled } from "../../../../../../lib/support/visual.js";

export const dynamic = "force-dynamic";

export async function POST(req, ctx) {
  try {
    const c = await helpCaller(req); if (c.res) return c.res;
    const { id } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    if (body.grant === true && !visualAiEnabled(c.desk.settings)) return json({ error: "The AI cannot look at screenshots right now. The support team can still see it.", reasonCode: "VISUAL_AI_DISABLED" }, 403);
    return out(await setVisualConsent({ deskOrgId: c.desk.orgId, id, email: c.session.email, grant: body.grant === true, policyVersion: String(body.policyVersion || "") }));
  } catch (err) { console.error("help/visual consent failed:", err?.message); return json({ error: "Something went wrong." }, 500); }
}
