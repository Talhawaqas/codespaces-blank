// app/api/admin/login/route.js
//
// POST /api/admin/login
// Body: { passphrase }
//
// The only route that ever sees the raw passphrase — verifies it
// server-side against ADMIN_DASHBOARD_PASSPHRASE, and if it matches,
// sets the HttpOnly session cookie every other /api/admin/* route
// requires. Deliberately generic error message on failure (doesn't
// distinguish "wrong passphrase" from "not configured") so a probing
// request can't learn server configuration state.

import { NextResponse } from "next/server";
import { verifyAdminPassphrase, computeAdminSessionCookieValue, adminEmailAllowList, ADMIN_SESSION_COOKIE, ADMIN_SESSION_COOKIE_OPTIONS } from "../../../../lib/admin-auth";
import { getRawSessionToken, getSession } from "../../../../lib/orgs.js";
import { checkRateLimit, getClientIp } from "../../../../lib/rateLimit.js";
import { badInput } from "../../../../lib/badInput.js";

export async function POST(req) {
  try {
    // This one shared passphrase gates every /admin/* surface (all orgs' aggregated data) --
    // verifyAdminPassphrase()'s own timing-safe comparison stops a timing side-channel, but
    // nothing previously stopped an attacker from just submitting guesses as fast as the network
    // allows. 10 attempts per IP per 15 minutes is generous for a real admin fat-fingering a
    // passphrase, and makes online brute force against any reasonably-sized passphrase infeasible.
    try {
      await checkRateLimit({ action: "admin-login", key: getClientIp(req), max: 10, windowMs: 15 * 60 * 1000 });
    } catch {
      return NextResponse.json({ error: "Too many attempts — please wait a while and try again." }, { status: 429 });
    }

    const { passphrase } = ((await req.json()) ?? {});
    const ok = verifyAdminPassphrase(passphrase);
    if (!ok) {
      return NextResponse.json({ error: "Invalid passphrase." }, { status: 401 });
    }

    // Individual admins (ADMIN_EMAILS set): the passphrase alone is not enough; the person must also be signed in to
    // Inaya Business with an allowed email. Two separate things to steal instead of one.
    let email = null;
    const allow = adminEmailAllowList();
    if (allow.length) {
      const session = await getSession(getRawSessionToken(req));
      email = String(session?.email || "").toLowerCase();
      if (!email || !allow.includes(email)) {
        return NextResponse.json({ error: "Sign in to Inaya Business with an admin email first, then enter the passphrase." }, { status: 403 });
      }
    }

    const res = NextResponse.json({ ok: true });
    res.cookies.set(ADMIN_SESSION_COOKIE, computeAdminSessionCookieValue({ email }), ADMIN_SESSION_COOKIE_OPTIONS);
    return res;
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("admin/login failed:", err);
    return NextResponse.json({ error: "Invalid passphrase." }, { status: 401 });
  }
}
