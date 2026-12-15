// PUT ?part=N / POST /api/portal/:slug/visual/video/:id -- one piece of a video / finish it.
import { portalVisual as h } from "../../_lib.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const PUT = (req, ctx) => h.videoPart(req, ctx);
export const POST = (req, ctx) => h.videoFinish(req, ctx);
