// POST /api/portal/:slug/visual/video { filename, sizeBytes } -- starts a video upload (3 MB pieces follow).
import { portalVisual as h } from "../_lib.js";

export const dynamic = "force-dynamic";
export const POST = (req, ctx) => h.videoStart(req, ctx);
