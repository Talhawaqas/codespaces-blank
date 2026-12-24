// GET /api/orgs/support/visual/:id?orgId=  -- staff preview of a sanitized image: a customer screenshot on a ticket the
// staff member may see, or a help image. Permission is re-checked every time; access to screenshots is audited.
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../../../lib/orgs.js";
import { readImageForStaff, IMAGE_HEADERS } from "../../../../../../lib/support/visual.js";
import { badInput } from "../../../../../../lib/badInput.js";

export const dynamic = "force-dynamic";

export async function GET(req, ctx) {
  try {
    const orgId = new URL(req.url).searchParams.get("orgId");
    const { id } = await ctx.params;
    if (!orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });
    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const f = await readImageForStaff({ orgId, id, membership: auth.membership, email: auth.session.email });
    if (!f) return NextResponse.json({ error: "Image not found." }, { status: 404 });
    return new NextResponse(f.buffer, { status: 200, headers: IMAGE_HEADERS(f.contentType) });
  } catch (err) { const bad = badInput(err); if (bad) return bad; console.error("support visual preview failed:", err?.message); return NextResponse.json({ error: "Something went wrong." }, { status: 500 }); }
}
