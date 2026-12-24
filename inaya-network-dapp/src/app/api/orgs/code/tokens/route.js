// app/api/orgs/code/tokens/route.js
//   GET  /api/orgs/code/tokens?orgId=[&all=1]   your git tokens (owner/admin: everyone's with all=1); never the token itself
//   POST /api/orgs/code/tokens { orgId, label, scope: "read"|"write", expiresInDays: 7|30|90 }
//        Creates a git token, shown once. A member with an authenticator app must step up first (POST /api/orgs/step-up).
import { codeGate, fromResult, json, failure } from "../_lib.js";
import { listCodeTokens, createCodeToken } from "../../../../../lib/code/service.js";
import { getMfaStatus } from "../../../../../lib/mfa.js";
import { hasStepUp } from "../../../../../lib/stepup.js";
import { slidingWindowCheck } from "../../../../../lib/rateLimit.js";
export const dynamic = "force-dynamic";

export async function GET(req) {
  try {
    const sp = new URL(req.url).searchParams;
    const g = await codeGate(req, sp.get("orgId")); if (g.response) return g.response;
    return json(await listCodeTokens({ orgId: sp.get("orgId"), membership: g.membership, all: sp.get("all") === "1" }));
  } catch (e) { return failure("tokens GET", e); }
}

export async function POST(req) {
  try {
    let body = {}; try { body = (await req.json()) ?? {}; } catch { /* empty */ }
    const g = await codeGate(req, body.orgId); if (g.response) return g.response;
    const rl = await slidingWindowCheck({ action: "code-token", key: g.email, max: 10, windowMs: 3600_000 });
    if (!rl.allowed) return json({ error: "Too many new tokens in the last hour. Try again later." }, 429);
    const mfa = await getMfaStatus(g.email);
    if (mfa.totpEnabled && !(await hasStepUp(g.email))) return json({ error: "Confirm a code from your authenticator app first.", code: "STEP_UP_REQUIRED" }, 403);
    return fromResult(await createCodeToken({ orgId: body.orgId, membership: g.membership, actorEmail: g.email, label: body.label, scope: body.scope, expiresInDays: body.expiresInDays }));
  } catch (e) { return failure("tokens POST", e); }
}
