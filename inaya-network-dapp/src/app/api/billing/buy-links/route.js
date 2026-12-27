// app/api/billing/buy-links/route.js
//
// GET /api/billing/buy-links -> { USD, EUR, GBP }: the open-amount Payoneer links the "Buy now" buttons on the
// package cards open (owner, 28 Dec 2026). Public on purpose: they are payment links customers click. Only the
// three links leave the server, never bank details. Saved on /admin/billing, so a link can be replaced without a
// new deployment. "" for a currency without a link: that card falls back to "Request activation".
import { NextResponse } from "next/server";
import { publicBuyLinks } from "../../../../lib/invoicing.js";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(await publicBuyLinks(), { headers: { "Cache-Control": "public, max-age=60, s-maxage=300" } });
  } catch {
    return NextResponse.json({ USD: "", EUR: "", GBP: "" });
  }
}
