// /api/mcp/oauth/consent -- used by the /business/ai-authorize page (signed-in Inaya session):
//   GET  ?<authorize params>   -> the requesting assistant, requested scopes, and the companies this person could connect
//   POST { orgId, params, scopes, decision: "allow"|"deny" } -> { redirect } back to the assistant
import { json, handle } from "../../_lib.js";
import { getRawSessionToken, getSession } from "../../../../../lib/orgs.js";
import { validateAuthorizeParams, approve, deny, SCOPES } from "../../../../../lib/mcp/oauth.js";
import { connectableCompanies } from "../../../../../lib/mcp/policy.js";
export const dynamic = "force-dynamic";
export async function GET(req) {
  try {
    const q = {}; const sp = new URL(req.url).searchParams; for (const k of new Set(sp.keys())) q[k] = sp.getAll(k).find((v) => v !== "") ?? "";
    const p = await validateAuthorizeParams(q);
    const s = await getSession(getRawSessionToken(req));
    return json({ client: p.client, scopes: p.scopes.map((id) => ({ id, label: SCOPES[id] })), authenticated: !!s, email: s?.email || null, companies: s ? await connectableCompanies(s.email) : [] });
  } catch (err) { return handle(err, "consent"); }
}
export async function POST(req) {
  try {
    let b = {}; try { b = ((await req.json()) ?? {}); } catch { b = {}; }
    if (b.decision === "deny") return json(await deny(b.params || {}));
    const s = await getSession(getRawSessionToken(req)); if (!s) return json({ error: "login_required", error_description: "Sign in first." }, 401);
    return json(await approve({ email: s.email, orgId: String(b.orgId || ""), params: b.params || {}, scopes: Array.isArray(b.scopes) ? b.scopes : null }));
  } catch (err) { return handle(err, "consent"); }
}
