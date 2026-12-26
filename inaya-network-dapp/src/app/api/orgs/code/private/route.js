// app/api/orgs/code/private/route.js -- POST { action, orgId, ... }: Inaya Code private mode. See lib/code/private/server.js.
// Two ways in: a signed-in member on the website (orgId in the body), or an access code from the app / command line
// (Authorization: Bearer inc_...). A customer's build machine (inr_...) may do only what runServer.js lists. All need the company switch, the package, a working licence and an active membership.
// Bodies are never logged. They hold encrypted text only, except a question for the AI (ai.ask), which a person chose to send; anything that looks like a key is refused by the service.
import { codeGate, json } from "../_lib.js";
import { handlePrivate, tokenAuth, Refused } from "../../../../../lib/code/private/server.js";
import { forTeam, spaceDeps, spacesOn } from "../../../../../lib/code/private/spaces.js";
import { requireFeature } from "../../../../../lib/featureFlags.js";
import { companyMayOperate } from "../../../../../lib/licensing/gate.js";
import { getMfaStatus } from "../../../../../lib/mfa.js";
import { hasStepUp } from "../../../../../lib/stepup.js";
import { getClientIp, slidingWindowCheck } from "../../../../../lib/rateLimit.js";
import { badInput } from "../../../../../lib/badInput.js";
import { counted } from "../../../../../lib/code/private/health.js";
export const dynamic = "force-dynamic";
const meta = async () => (await import("../../../../../lib/orgs.js")).getOrgCollections().then((c) => c.db.collection("_meta"));
export const maxDuration = 60;

/** Questions to our AI: enough for real work, too few for a script that runs away. */
async function calmAi(action, auth) { if (action === "ai.ask" && !(await slidingWindowCheck({ action: "code-ai", key: `${auth.orgId}:${auth.membership?._id}`, max: 100, windowMs: 3600_000 })).allowed) throw new Refused(429, "That's a lot of questions in one hour. Take a short break and try again."); }

export async function POST(req) {
  let action = "", team = false;
  try {
    let body; try { body = (await req.json()) ?? {}; } catch { return json({ error: "Invalid request." }, 400); }
    if (!body || typeof body !== "object") return json({ error: "Invalid request." }, 400);
    action = String(body.action || "").slice(0, 30);
    const bearer = req.headers.get("authorization")?.match(/^Bearer ((?:inc|inr)_\S+)$/)?.[1]; let auth;
    if (bearer) {
      auth = await tokenAuth(bearer);
      if (!auth && spacesOn()) { const deps = await spaceDeps(); const a = await tokenAuth(bearer, deps); if (a) { team = true; await calmAi(action, a); } if (a) return json(await counted(action, () => handlePrivate(a, body, deps), meta, Refused)); } // an access code from the dApp version
      if (!auth) {
        const rl = await slidingWindowCheck({ action: "code-private-bad-token", key: getClientIp(req), max: 60, windowMs: 3600_000 });
        return rl.allowed ? json({ error: "This access code has expired or was removed. Create a new one in Inaya Code on the website.", code: "BAD_TOKEN" }, 401) : json({ error: "Too many attempts. Try again later." }, 429);
      }
      if (auth.membership?.accessScope || !(await companyMayOperate(auth.orgId))) return json({ error: "Your company can't use Inaya Code right now. Ask your company owner.", code: "COMPANY_RESTRICTED" }, 403);
      if (await requireFeature("FEATURE_INAYA_CODE", auth.orgId)) return json({ error: "Inaya Code is not switched on for your company.", code: "CODE_FEATURE_OFF" }, 404);
    } else {
      const g = await codeGate(req, body.orgId); if (g.response) return g.response;
      auth = { orgId: body.orgId, membership: g.membership, email: g.email };
      if (["token.create", "setup", "rejoin", "invite", "rotate", "repo.delete", "big.remove", "branch.protect", "branch.policy", "repo.people", "rules.set", "runner.create", "runner.off", "runner.grant", "secret.set", "job.approve", "erx.set", "goal.set", "ai.set"].includes(action)) {
        const rl = await slidingWindowCheck({ action: "code-private-sensitive", key: g.email, max: 120, windowMs: 3600_000 });
        if (!rl.allowed) return json({ error: "Too many changes in the last hour. Try again later." }, 429);
        const mfa = await getMfaStatus(g.email);
        if (mfa.totpEnabled && !(await hasStepUp(g.email))) return json({ error: "Confirm a code from your authenticator app first.", code: "STEP_UP_REQUIRED" }, 403);
      }
    }
    await calmAi(action, auth); return json(await counted(action, () => handlePrivate(auth, body), meta, Refused));
  } catch (e) {
    const bad = badInput(e); if (bad) return bad;
    if (e instanceof Refused) return json({ error: team ? forTeam(e.message) : e.message, ...(e.code ? { code: e.code } : {}) }, e.status);
    console.error(`orgs/code/private ${action.replace(/[^a-z.]/g, "")} failed:`, e?.name || "Error", String(e?.message || "").slice(0, 200));
    return json({ error: "Something went wrong. Try again." }, 500);
  }
}
