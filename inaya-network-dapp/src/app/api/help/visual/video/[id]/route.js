// PUT  /api/help/visual/video/[id]?part=N  (raw bytes, at most 3 MB) -- one piece of a video upload.
// POST /api/help/visual/video/[id]                                    -- joins, checks, cleans, scans and stores it.
import { helpCaller, out, json } from "../../../../../../lib/support/visualRoutes.js";
import { putVideoPart, finishVideo } from "../../../../../../lib/support/visualVideo.js";
import { VIDEO_CHUNK_BYTES } from "../../../../../../lib/support/visual.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function PUT(req, { params }) {
  try {
    const c = await helpCaller(req); if (c.res) return c.res;
    const { id } = await params;
    const len = Number(req.headers.get("content-length") || 0);
    if (len > VIDEO_CHUNK_BYTES + 1024) return json({ error: "That piece is too large." }, 413);
    const buffer = Buffer.from(await req.arrayBuffer());
    if (buffer.length > VIDEO_CHUNK_BYTES) return json({ error: "That piece is too large." }, 413);
    const part = new URL(req.url).searchParams.get("part");
    return out(await putVideoPart({ deskOrgId: c.desk.orgId, settings: c.desk.settings, id, email: c.session.email, index: part === null ? NaN : Number(part), buffer }));
  } catch (err) { console.error("help/visual/video part failed:", err?.message); return json({ error: "Something went wrong. Please try again." }, 500); }
}

export async function POST(req, { params }) {
  try {
    const c = await helpCaller(req); if (c.res) return c.res;
    const { id } = await params;
    return out(await finishVideo({ deskOrgId: c.desk.orgId, settings: c.desk.settings, id, email: c.session.email }), 201);
  } catch (err) { console.error("help/visual/video finish failed:", err?.message); return json({ error: "Something went wrong. Please try again." }, 500); }
}
