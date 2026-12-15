// POST /api/portal/:slug/visual (multipart: file) -- a portal customer shares a screenshot with this company's support.
// Same checks as Inaya Help: re-encoded without metadata, scanned, stored privately, not sent to any AI here.
import { portalVisual as h } from "./_lib.js";

export const dynamic = "force-dynamic";
export const POST = (req, ctx) => h.upload(req, ctx);
