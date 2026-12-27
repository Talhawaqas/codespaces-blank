// app/api/orgs/security-review/route.js -- the Security Score page: checks, keys and apps, role conflicts, leavers, outside people,
// who sees costs, and from where the company may be opened (lib/securityReview.js, outsideAccess.js, costVisibility.js, signInPlaces.js).
// GET ?orgId=                 everything (owner and admins)
// POST { orgId, action, ... } "end-connection" { id } | "close-leaver" { email } | "weekly" { on } | "costs" { hide, shopManagers }
//                             | "places" { on, countries, networks } | "invite" { email, kind, days } | "extend" { email, days } | "end-outside" { email }
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership, getOrgCollections, toObjectId } from "../../../../lib/orgs.js";
import * as R from "../../../../lib/securityReview.js";
import * as O from "../../../../lib/outsideAccess.js";
import { setCostView } from "../../../../lib/costVisibility.js";
import { placesView, setSignInPlaces } from "../../../../lib/signInPlaces.js";
import { slidingWindowCheck } from "../../../../lib/rateLimit.js";
import { finishLater } from "../../../../lib/finishLater.js";
import { badInput } from "../../../../lib/badInput.js";
export const dynamic = "force-dynamic";
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });

async function run(req, fn) {
  try {
    let body = {}; if (req.method !== "GET") { try { body = (await req.json()) ?? {}; } catch { body = {}; } }
    const orgId = new URL(req.url).searchParams.get("orgId") || body.orgId; if (!orgId || typeof orgId !== "string") return json({ error: "orgId is required." }, 400);
    await ensureOrgIndexes(); const auth = await requireMembership(req, orgId, { requireManage: true }); if (auth.error) return json({ error: auth.error, code: auth.code }, auth.status);
    const r = await fn({ orgId, membership: auth.membership, actorEmail: auth.session.email }, body); return r.error ? json({ error: r.error }, r.status || 400) : json(r);
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/security-review failed:", err?.message); return json({ error: "Something went wrong. Please try again." }, 500);
  }
}
export const GET = (req) => run(req, async (who) => {
  const { orgs } = await getOrgCollections(); const [r, org] = await Promise.all([R.securityReview(who), orgs.findOne({ _id: toObjectId(who.orgId) }, { projection: { signInPlaces: 1 } })]); if (r.error) return r;
  finishLater(R.rememberScore(who.orgId, r.score)); return { ...r, places: placesView(org, req), days: O.OUTSIDE_DAYS };
});
export const POST = (req) => run(req, async (who, b) => {
  if (b.action === "end-connection") return R.endConnection({ ...who, id: b.id });
  if (b.action === "close-leaver") return R.closeLeaver({ ...who, email: b.email });
  if (b.action === "weekly") return R.setWeekly({ ...who, on: b.on });
  if (b.action === "costs") return setCostView({ ...who, hide: b.hide, shopManagers: b.shopManagers === true });
  if (b.action === "places") return setSignInPlaces({ ...who, req, on: b.on, countries: b.countries, networks: b.networks });
  if (b.action === "invite") { if (!(await slidingWindowCheck({ action: "outside-invite", key: who.orgId, max: 20, windowMs: 3600_000 })).allowed) return { error: "Many invitations went out in the last hour. Try again later.", status: 429 }; return O.inviteOutside({ ...who, email: b.email, kind: b.kind, days: b.days, origin: new URL(req.url).origin }); }
  if (b.action === "extend") return O.extendOutside({ ...who, email: b.email, days: b.days });
  if (b.action === "end-outside") return O.endOutside({ ...who, email: b.email });
  return { error: "Unknown action.", status: 400 };
});
