// POST /api/help/visual  (multipart: file, orgId?, surface?) -- a signed-in Inaya user shares a screenshot with Inaya support.
// The image is checked, re-encoded without metadata, scanned and stored privately; it is NOT sent to any AI here.
import { visualHandlers } from "../../../../lib/support/visualHandlers.js";
import { helpWho } from "../../../../lib/support/visualRoutes.js";

export const dynamic = "force-dynamic";
const h = visualHandlers(helpWho, "help/visual");
export const POST = (req, ctx) => h.upload(req, ctx);
