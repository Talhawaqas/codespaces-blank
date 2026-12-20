// app/api/orgs/code/_lib.js -- Inaya Code SOW Phase 1: one gate for every /api/orgs/code route.
// Signed-in member of the company (requireMembership: device, license and access-scope gates included), then the
// FEATURE_INAYA_CODE switch, which is off by default and also requires the Business or Enterprise package.
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../lib/orgs.js";
import { requireFeature } from "../../../../lib/featureFlags.js";

export const json = (body, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
export const fromResult = (r) => (r?.error ? json({ error: r.error, ...(r.code ? { code: r.code } : {}) }, r.status || 400) : json(r));

export async function codeGate(req, orgId) {
  if (!orgId) return { response: json({ error: "orgId is required." }, 400) };
  await ensureOrgIndexes();
  const auth = await requireMembership(req, orgId);
  if (auth.error) return { response: json({ error: auth.error, ...(auth.code ? { code: auth.code } : {}) }, auth.status) };
  const off = await requireFeature("FEATURE_INAYA_CODE", orgId);
  if (off) return { response: json({ error: "Inaya Code is not switched on for your company.", code: "CODE_FEATURE_OFF" }, 404) };
  return { auth, email: auth.session.email, membership: auth.membership };
}

export function failure(where, err) {
  console.error(`orgs/code ${where} failed:`, err?.message || err);
  if (err?.name === "EngineError") return json({ error: "The code server did not respond as expected. Try again shortly." }, 502);
  return json({ error: "Something went wrong." }, 500);
}
