// /r/CODE -- affiliate referral link. Records a click for an ACTIVE affiliate and keeps the code in a first-party cookie
// for 90 days (attached to the company only when it signs up; see affiliate.js attachAtSignup). Unknown or inactive
// codes, or the program switched off, just go to the Business OS page with no cookie.
import { NextResponse } from "next/server";
import * as A from "../../../lib/salesPortal/affiliate.js";
import { checkRateLimit, getClientIp } from "../../../lib/rateLimit.js";

export const dynamic = "force-dynamic";
export async function GET(req, { params }) {
  const code = A.normCode((await params)?.code);
  const dest = new URL("/business", req.url);
  if (!A.affiliateOn() || !code) return NextResponse.redirect(dest);
  let p = null;
  try { await checkRateLimit({ action: "affiliate-click", key: `${getClientIp(req)}:${code}`, max: 20, windowMs: 60 * 60 * 1000 }); p = await A.recordClick(code); } catch { p = await A.resolveCode(code).catch(() => null); }
  if (!p) return NextResponse.redirect(dest);
  dest.searchParams.set("ref", code);
  const res = NextResponse.redirect(dest);
  // First valid click wins: an existing, unexpired referral cookie is not overwritten by a later link.
  if (!A.parseRefCookie(req.cookies.get(A.REF_COOKIE)?.value)) res.cookies.set(A.REF_COOKIE, `${code}.${Date.now()}`, { maxAge: A.REF_DAYS * 86400, httpOnly: true, sameSite: "lax", secure: true, path: "/" });
  return res;
}
