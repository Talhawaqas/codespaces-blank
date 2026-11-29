// POST /api/mcp/oauth/revoke -- RFC 7009 token revocation (the assistant disconnecting). Always 200.
import { json, handle, readForm } from "../../_lib.js";
import { revokeToken } from "../../../../../lib/mcp/oauth.js";
export const dynamic = "force-dynamic";
export async function POST(req) { try { const f = await readForm(req); await revokeToken(f.token); return json({}); } catch (err) { return handle(err, "revoke"); } }
