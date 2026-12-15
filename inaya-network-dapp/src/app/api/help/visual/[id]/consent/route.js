// POST /api/help/visual/:id/consent  Body: { grant: true|false, policyVersion }
// The uploader allows (or stops) the AI provider reading this one screenshot. Separate from sharing it with support.
import { visualHandlers } from "../../../../../../lib/support/visualHandlers.js";
import { helpWho } from "../../../../../../lib/support/visualRoutes.js";

export const dynamic = "force-dynamic";
const h = visualHandlers(helpWho, "help/visual");
export const POST = (req, ctx) => h.consent(req, ctx);
