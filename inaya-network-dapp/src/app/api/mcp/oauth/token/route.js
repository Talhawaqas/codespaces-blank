// POST /api/mcp/oauth/token -- authorization_code (+PKCE) and refresh_token (rotating) grants for AI assistants.
import { json, handle, readForm } from "../../_lib.js";
import { exchangeToken } from "../../../../../lib/mcp/oauth.js";
import { checkRateLimit, getClientIp } from "../../../../../lib/rateLimit.js";
export const dynamic = "force-dynamic";
export async function POST(req) {
  try {
    try { await checkRateLimit({ action: "mcp-token", key: getClientIp(req), max: 120, windowMs: 10 * 60 * 1000 }); } catch { return json({ error: "slow_down", error_description: "Too many requests." }, 429); }
    return json(await exchangeToken(await readForm(req)));
  } catch (err) { return handle(err, "token"); }
}
