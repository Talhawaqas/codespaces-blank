// PUT  /api/help/visual/video/[id]?part=N  (raw bytes, at most 3 MB) -- one piece of a video upload.
// POST /api/help/visual/video/[id]                                    -- joins, checks, cleans, scans and stores it.
import { visualHandlers } from "../../../../../../lib/support/visualHandlers.js";
import { helpWho } from "../../../../../../lib/support/visualRoutes.js";

export const dynamic = "force-dynamic";
const h = visualHandlers(helpWho, "help/visual");
export const maxDuration = 60;
export const PUT = (req, ctx) => h.videoPart(req, ctx);
export const POST = (req, ctx) => h.videoFinish(req, ctx);
