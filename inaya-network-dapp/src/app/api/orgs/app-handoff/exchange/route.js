// app/api/orgs/app-handoff/exchange/route.js -- POST { code, verifier[, setCookie] } from the mobile or Mac desktop app -> { authenticated, email, sessionToken }
// (src/lib/appHandoff.js). Rate limited per IP.
import { NextResponse } from "next/server";
import { exchangeHandoff, HandoffError } from "../../../../../lib/appHandoff.js";
import { SESSION_TTL_MS, SESSION_COOKIE } from "../../../../../lib/orgs.js";
import { checkRateLimit, getClientIp, OFFICE_SIGN_INS } from "../../../../../lib/rateLimit.js";
import { badInput } from "../../../../../lib/badInput.js";

export const dynamic = "force-dynamic";
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });

export async function POST(req) {
  try {
    try { await checkRateLimit({ action: "app-handoff-exchange", key: getClientIp(req), max: OFFICE_SIGN_INS, windowMs: 10 * 60 * 1000 }); }
    catch { return json({ error: "Too many attempts. Please wait a few minutes." }, 429); }
    let body = {}; try { body = (await req.json()) ?? {}; } catch { body = {}; }
    const { email, sessionToken } = await exchangeHandoff({ code: body.code, verifier: body.verifier });
    const res = json({ authenticated: true, email, sessionToken });
    // The Mac desktop app redeems the code from its own window on www.inayanetwork.com and needs the normal session cookie.
    if (body.setCookie === true) res.cookies.set(SESSION_COOKIE, sessionToken, { httpOnly: true, secure: process.env.NODE_ENV !== "development", sameSite: "lax", maxAge: SESSION_TTL_MS / 1000, path: "/" });
    return res;
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    if (err instanceof HandoffError) return json({ error: err.message }, err.status);
    console.error("orgs/app-handoff/exchange failed:", err?.name); return json({ error: "Could not sign in." }, 500);
  }
}
