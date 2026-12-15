// GET / DELETE /api/portal/:slug/visual/:id -- the uploader's own screenshot or video (preview / remove before sending).
import { portalVisual as h } from "../_lib.js";

export const dynamic = "force-dynamic";
export const GET = (req, ctx) => h.read(req, ctx);
export const DELETE = (req, ctx) => h.remove(req, ctx);
