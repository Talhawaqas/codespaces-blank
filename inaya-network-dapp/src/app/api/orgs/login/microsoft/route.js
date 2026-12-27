// app/api/orgs/login/microsoft/route.js -- POST {} -> { url } to go to Microsoft; POST { token, code } -> the emailed code (first time only).
import { NextResponse } from "next/server";
import { SESSION_COOKIE, SESSION_TTL_MS } from "../../../../../lib/orgs.js";
import { confirmMicrosoft, MicrosoftError, startMicrosoft } from "../../../../../lib/microsoftAuth.js";
import { getClientIp, slidingWindowCheck, OFFICE_SIGN_INS } from "../../../../../lib/rateLimit.js";
import { badInput } from "../../../../../lib/badInput.js";
export const dynamic = "force-dynamic";
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });

export async function POST(req) {
  try {
    let b = {}; try { b = (await req.json()) ?? {}; } catch { b = {}; }
    if (!(await slidingWindowCheck({ action: "microsoft-login", key: getClientIp(req), max: OFFICE_SIGN_INS, windowMs: 15 * 60 * 1000 })).allowed) return json({ error: "Too many attempts. Please wait a few minutes." }, 429);
    const secure = process.env.NODE_ENV !== "development";
    if (b.token === undefined) { const { url, state } = await startMicrosoft(); const res = json({ url }); res.cookies.set("inaya_ms", state, { httpOnly: true, secure, sameSite: "lax", maxAge: 600, path: "/api/orgs/login/microsoft" }); return res; }
    const r = await confirmMicrosoft({ token: b.token, code: b.code }); if (r.mfaPendingToken) return json({ mfaRequired: true, mfaPendingToken: r.mfaPendingToken });
    const res = json({ authenticated: true, email: r.email }); res.cookies.set(SESSION_COOKIE, r.sessionToken, { httpOnly: true, secure, sameSite: "lax", maxAge: SESSION_TTL_MS / 1000, path: "/" }); return res;
  } catch (err) {
    const bad = badInput(err); if (bad) return bad; if (err instanceof MicrosoftError) return json({ error: err.message }, err.status);
    console.error("orgs/login/microsoft failed:", err?.name); return json({ error: "Microsoft sign-in failed. Please try again." }, 500);
  }
}
