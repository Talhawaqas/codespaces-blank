// app/api/code/open/route.js -- the address inside the sign-in email. It only moves the token into a cookie and opens the
// page, where the person presses Continue. So mail scanners that open links don't use it up, and the token never becomes
// part of a page address, which visitor statistics would record.
import { NextResponse } from "next/server";
import { LINK_COOKIE, spacesOn } from "../../../../lib/code/private/spaces.js";
export const dynamic = "force-dynamic";
export function GET(req) {
  const u = new URL(req.url); if (!spacesOn()) return new NextResponse(null, { status: 404 }); const res = NextResponse.redirect(`${u.origin}/code`, 303); res.headers.set("Referrer-Policy", "no-referrer"); res.headers.set("Cache-Control", "no-store");
  const t = u.searchParams.get("t") || ""; if (/^[\w-]{43}$/.test(t)) res.cookies.set(LINK_COOKIE, t, { httpOnly: true, secure: process.env.NODE_ENV !== "development" && !process.env.INAYA_USE_TEST_DB, sameSite: "lax", path: "/api/code", maxAge: 1200 });
  return res;
}
