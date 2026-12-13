// GET    /api/help/visual/:id  -- the uploader's own screenshot (preview). Anyone else gets 404.
// DELETE /api/help/visual/:id  -- the uploader removes it before sending.
import { NextResponse } from "next/server";
import { helpCaller, out, json } from "../../../../../lib/support/visualRoutes.js";
import { readOwnVisual, removeVisual, IMAGE_HEADERS } from "../../../../../lib/support/visual.js";

export const dynamic = "force-dynamic";

export async function GET(req, ctx) {
  try {
    const c = await helpCaller(req); if (c.res) return c.res;
    const { id } = await ctx.params;
    const f = await readOwnVisual({ deskOrgId: c.desk.orgId, id, email: c.session.email });
    if (!f) return json({ error: "Screenshot not found." }, 404);
    return new NextResponse(f.buffer, { status: 200, headers: IMAGE_HEADERS(f.contentType) });
  } catch (err) { console.error("help/visual read failed:", err?.message); return json({ error: "Something went wrong." }, 500); }
}

export async function DELETE(req, ctx) {
  try {
    const c = await helpCaller(req); if (c.res) return c.res;
    const { id } = await ctx.params;
    return out(await removeVisual({ deskOrgId: c.desk.orgId, id, email: c.session.email }));
  } catch (err) { console.error("help/visual remove failed:", err?.message); return json({ error: "Something went wrong." }, 500); }
}
