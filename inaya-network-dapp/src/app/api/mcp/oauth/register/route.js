// POST /api/mcp/oauth/register -- RFC 7591 dynamic client registration (public clients, PKCE only), rate-limited per IP.
import { json, handle } from "../../_lib.js";
import { registerClient } from "../../../../../lib/mcp/oauth.js";
import { checkRateLimit, getClientIp } from "../../../../../lib/rateLimit.js";
export const dynamic = "force-dynamic";
export async function POST(req) {
  try {
    try { await checkRateLimit({ action: "mcp-register", key: getClientIp(req), max: 20, windowMs: 60 * 60 * 1000 }); } catch { return json({ error: "slow_down", error_description: "Too many registrations." }, 429); }
    let b = {}; try { b = ((await req.json()) ?? {}); } catch { b = {}; }
    return json(await registerClient(b), 201);
  } catch (err) { return handle(err, "register"); }
}
