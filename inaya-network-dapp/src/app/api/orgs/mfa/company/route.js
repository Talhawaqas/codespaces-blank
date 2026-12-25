// app/api/orgs/mfa/company/route.js -- the company's rule about authenticator apps (lib/companyMfa.js).
// GET ?orgId=  -> the rule and who is ready.  POST { orgId, action: "set", on, days } | { action: "remind" } | { action: "reset", email }
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../../lib/orgs.js";
import * as M from "../../../../../lib/companyMfa.js";
import { badInput } from "../../../../../lib/badInput.js";
export const dynamic = "force-dynamic";
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });

async function run(req, fn) {
  try {
    let body = {}; if (req.method !== "GET") { try { body = (await req.json()) ?? {}; } catch { body = {}; } }
    const orgId = new URL(req.url).searchParams.get("orgId") || body.orgId; if (!orgId) return json({ error: "orgId is required." }, 400);
    await ensureOrgIndexes(); const auth = await requireMembership(req, orgId); if (auth.error) return json({ error: auth.error, code: auth.code }, auth.status);
    return json(await fn({ orgId, membership: auth.membership, actorEmail: auth.session.email }, body));
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    if (err instanceof M.CompanyMfaError) return json({ error: err.message, code: err.code }, err.status);
    console.error("orgs/mfa/company failed:", err?.name); return json({ error: "Something went wrong." }, 500);
  }
}
export const GET = (req) => run(req, (who) => M.companyMfaStatus(who));
export const POST = (req) => run(req, (who, b) => {
  if (b.action === "set") return M.setCompanyMfa({ ...who, on: b.on, days: b.days });
  if (b.action === "remind") return M.remindCompanyMfa(who);
  if (b.action === "reset") return M.resetMemberMfa({ ...who, email: typeof b.email === "string" ? b.email : "" });
  throw new M.CompanyMfaError(400, "Unknown action.");
});
