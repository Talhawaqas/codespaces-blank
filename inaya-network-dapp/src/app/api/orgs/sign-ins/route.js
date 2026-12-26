// app/api/orgs/sign-ins/route.js -- open sign-ins and the company's sign-in log (lib/signIns.js).
// GET ?orgId=                  my open sign-ins; for the owner and admins also the company's log and rule
// POST { orgId, action }       "end" { id } | "end-others" | "sign-out-colleague" { email } | "set-days" { days }
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../lib/orgs.js";
import { canManageOrg } from "../../../../lib/orgGates.js";
import * as S from "../../../../lib/signIns.js";
import { badInput } from "../../../../lib/badInput.js";
export const dynamic = "force-dynamic";
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });

async function run(req, fn) {
  try {
    let body = {}; if (req.method !== "GET") { try { body = (await req.json()) ?? {}; } catch { body = {}; } }
    const orgId = new URL(req.url).searchParams.get("orgId") || body.orgId; if (!orgId || typeof orgId !== "string") return json({ error: "orgId is required." }, 400);
    await ensureOrgIndexes(); const auth = await requireMembership(req, orgId); if (auth.error) return json({ error: auth.error, code: auth.code }, auth.status);
    const r = await fn({ orgId, session: auth.session, membership: auth.membership, actorEmail: auth.session.email }, body); return r.error ? json({ error: r.error }, r.status) : json(r);
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/sign-ins failed:", err?.name); return json({ error: "Something went wrong." }, 500);
  }
}
export const GET = (req) => run(req, async (who) => ({ ...(await S.mySignIns(who)), company: canManageOrg(who.membership) ? await S.companySignIns(who) : null }));
export const POST = (req) => run(req, (who, b) => {
  if (b.action === "end") return typeof b.id === "string" ? S.endMySignIns({ ...who, id: b.id }) : { error: "Choose a sign-in.", status: 400 };
  if (b.action === "end-others") return S.endMySignIns(who);
  if (b.action === "sign-out-colleague") return S.signOutColleague({ ...who, email: typeof b.email === "string" ? b.email : "" });
  if (b.action === "set-days") return S.setSessionDays({ ...who, days: b.days });
  return { error: "Unknown action.", status: 400 };
});
