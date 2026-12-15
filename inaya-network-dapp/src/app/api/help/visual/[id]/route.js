// GET    /api/help/visual/:id  -- the uploader's own screenshot (preview). Anyone else gets 404.
// DELETE /api/help/visual/:id  -- the uploader removes it before sending.
import { visualHandlers } from "../../../../../lib/support/visualHandlers.js";
import { helpWho } from "../../../../../lib/support/visualRoutes.js";

export const dynamic = "force-dynamic";
const h = visualHandlers(helpWho, "help/visual");
export const GET = (req, ctx) => h.read(req, ctx);
export const DELETE = (req, ctx) => h.remove(req, ctx);
