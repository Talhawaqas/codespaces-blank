// app/api/admin/price-quotes/route.js -- Admin only: quotes saved by the pricing calculator (src/lib/priceQuotes.js).
import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "../../../../lib/admin-auth";
import { listQuotes } from "../../../../lib/priceQuotes.js";

export const dynamic = "force-dynamic";

export async function GET(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try { return NextResponse.json({ quotes: await listQuotes(200) }); } catch (err) {
    console.error("admin/price-quotes failed:", err);
    return NextResponse.json({ error: "Could not load quotes." }, { status: 500 });
  }
}
