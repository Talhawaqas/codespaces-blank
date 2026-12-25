// app/api/orgs/login/microsoft/callback/route.js -- Microsoft sends the browser back here.
import { NextResponse } from "next/server";
import { SESSION_COOKIE, SESSION_TTL_MS } from "../../../../../../lib/orgs.js";
import { finishMicrosoft, MicrosoftError } from "../../../../../../lib/microsoftAuth.js";
import { appUrl } from "../../../../../../lib/workforceSso.js";
export const dynamic = "force-dynamic";

export async function GET(req) {
  const q = new URL(req.url).searchParams; const to = (params) => { const r = NextResponse.redirect(`${appUrl()}/business?${new URLSearchParams(params)}`); r.cookies.set("inaya_ms", "", { maxAge: 0, path: "/api/orgs/login/microsoft" }); r.headers.set("Cache-Control", "no-store"); return r; };
  if (q.get("error")) return to({ ssoError: q.get("error") === "access_denied" ? "The Microsoft sign-in was cancelled." : "Microsoft couldn't finish the sign-in. Your company may have to allow Inaya first." });
  try {
    const r = await finishMicrosoft({ code: q.get("code"), state: q.get("state"), cookieState: req.cookies.get("inaya_ms")?.value });
    if (r.linkToken) return to({ msLink: r.linkToken, msEmail: r.email }); if (r.mfaPendingToken) return to({ mfaPending: r.mfaPendingToken });
    const res = to({ orgLoggedIn: "1" }); res.cookies.set(SESSION_COOKIE, r.sessionToken, { httpOnly: true, secure: process.env.NODE_ENV !== "development", sameSite: "lax", maxAge: SESSION_TTL_MS / 1000, path: "/" }); return res;
  } catch (err) {
    if (err instanceof MicrosoftError) return to({ ssoError: err.message }); console.error("orgs/login/microsoft/callback failed:", err?.name); return to({ ssoError: "Microsoft sign-in failed. Please try again." });
  }
}
