// GET /api/orgs/payroll-tax/oauth/hmrc -- HMRC's OAuth redirect back to Inaya (state is single-use and bound to the company).
import { NextResponse } from "next/server";
import { finishHmrc } from "../../../../../../lib/payrollTax/vat.js";
export const dynamic = "force-dynamic";
export async function GET(req) {
  const u = new URL(req.url); const origin = (process.env.NEXT_PUBLIC_SITE_URL || u.origin).replace(/\/$/, "");
  try {
    const r = await finishHmrc({ state: u.searchParams.get("state"), code: u.searchParams.get("code"), error: u.searchParams.get("error") });
    const msg = r.error ? `&hmrc=${encodeURIComponent(r.error)}` : "&hmrc=connected";
    return NextResponse.redirect(`${origin}/business?view=payrollTax${msg}`);
  } catch (e) { console.error("hmrc callback failed:", e?.message?.slice(0, 120)); return NextResponse.redirect(`${origin}/business?view=payrollTax&hmrc=${encodeURIComponent("HMRC sign-in failed. Try again.")}`); }
}
