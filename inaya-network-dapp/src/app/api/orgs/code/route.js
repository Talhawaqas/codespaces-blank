// app/api/orgs/code/route.js
//   GET  /api/orgs/code?orgId=            status, your git username, repositories with clone URLs
//   POST /api/orgs/code { orgId, action: "enable" }   owner/admin: create the company's code space
import { codeGate, fromResult, json, failure } from "./_lib.js";
import { getCodeStatus, enableCode } from "../../../../lib/code/service.js";
export const dynamic = "force-dynamic";

export async function GET(req) {
  try {
    const g = await codeGate(req, new URL(req.url).searchParams.get("orgId")); if (g.response) return g.response;
    return json(await getCodeStatus({ orgId: new URL(req.url).searchParams.get("orgId"), membership: g.membership }));
  } catch (e) { return failure("GET", e); }
}

export async function POST(req) {
  try {
    let body = {}; try { body = (await req.json()) ?? {}; } catch { /* empty */ }
    const g = await codeGate(req, body.orgId); if (g.response) return g.response;
    if (body.action !== "enable") return json({ error: "Unknown action." }, 400);
    return fromResult(await enableCode({ orgId: body.orgId, membership: g.membership, actorEmail: g.email }));
  } catch (e) { return failure("POST", e); }
}
