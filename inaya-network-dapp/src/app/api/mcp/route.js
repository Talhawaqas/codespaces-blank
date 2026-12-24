// app/api/mcp/route.js -- the Inaya AI Gateway remote MCP endpoint (Streamable HTTP, stateless, JSON responses).
// Every request needs a Bearer token from the Inaya OAuth flow; without one the client gets 401 + WWW-Authenticate pointing to
// the protected-resource metadata, which starts the "Connect" sign-in in Claude or ChatGPT.
import { json, resourceMetadataUrl } from "./_lib.js";
import { resolveBearer } from "../../../lib/mcp/oauth.js";
import { handleMessage, SUPPORTED_VERSIONS } from "../../../lib/mcp/server.js";
import { slidingWindowCheck } from "../../../lib/rateLimit.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const ALLOWED_ORIGINS = /^https:\/\/((www\.)?inayanetwork\.com|claude\.ai|([a-z0-9-]+\.)?claude\.com|chatgpt\.com|([a-z0-9-]+\.)?openai\.com)$/;
const unauth = (msg, invalid) => json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: msg } }, 401, { "WWW-Authenticate": `Bearer resource_metadata="${resourceMetadataUrl()}", scope="inaya.read"${invalid ? ', error="invalid_token"' : ""}` });

export async function POST(req) {
  const origin = req.headers.get("origin"); if (origin && !ALLOWED_ORIGINS.test(origin)) return json({ error: "Origin not allowed." }, 403);
  const pv = req.headers.get("mcp-protocol-version"); if (pv && !SUPPORTED_VERSIONS.includes(pv)) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: `Unsupported MCP-Protocol-Version. Supported: ${SUPPORTED_VERSIONS.join(", ")}` } }, 400);
  const auth = await resolveBearer(req);
  if (auth.status === 401) return unauth(auth.error, auth.invalidToken);
  if (auth.error) return json({ jsonrpc: "2.0", id: null, error: { code: -32003, message: auth.error } }, 403);
  let msg; try { msg = ((await req.json()) ?? {}); } catch { return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error." } }, 400); }
  if (Array.isArray(msg)) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch requests are not supported." } }, 400);
  const ctx = auth.ctx;
  const rateCheck = async () => {
    const a = await slidingWindowCheck({ action: "mcp-min", key: `${ctx.orgId}:${ctx.email}`, max: ctx.limits.callsPerMinute, windowMs: 60000 });
    if (!a.allowed) return "Too many requests: please wait a minute.";
    const b = await slidingWindowCheck({ action: "mcp-day", key: `${ctx.orgId}:${ctx.email}`, max: ctx.limits.callsPerUserPerDay, windowMs: 86400000 });
    return b.allowed ? null : `Daily limit of ${ctx.limits.callsPerUserPerDay} Inaya tool calls reached for today.`;
  };
  const res = await handleMessage(msg, ctx, { rateCheck });
  if (!res) return new Response(null, { status: 202 });
  return json(res);
}
export async function GET() { return new Response(null, { status: 405, headers: { Allow: "POST" } }); }
export async function DELETE() { return new Response(null, { status: 405, headers: { Allow: "POST" } }); }
