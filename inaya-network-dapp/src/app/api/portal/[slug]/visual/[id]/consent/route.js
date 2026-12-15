// POST /api/portal/:slug/visual/:id/consent { grant, policyVersion } -- the customer allows (or stops) the AI reading this file.
import { portalVisual as h } from "../../_lib.js";

export const dynamic = "force-dynamic";
export const POST = (req, ctx) => h.consent(req, ctx);
