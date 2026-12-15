// POST /api/help/visual/video  { filename, sizeBytes, orgId?, surface? } -- starts a video upload for Inaya support.
// The browser then sends 3 MB pieces (PUT .../video/[id]?part=N) and finishes it (POST .../video/[id]).
import { visualHandlers } from "../../../../../lib/support/visualHandlers.js";
import { helpWho } from "../../../../../lib/support/visualRoutes.js";

export const dynamic = "force-dynamic";
const h = visualHandlers(helpWho, "help/visual");
export const POST = (req, ctx) => h.videoStart(req, ctx);
