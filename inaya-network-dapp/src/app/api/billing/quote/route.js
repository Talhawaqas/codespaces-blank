// app/api/billing/quote/route.js -- the pricing calculator (Pricing calculator SOW, 28 Dec 2026).
// POST { selection }                -> { quote, compare, payLink }: priced on the server by src/lib/priceQuote.js.
// POST { selection, save: true }    -> also { ref }: the selection saved under a reference for the payment or request.
// Public: anyone on the pricing page can price a package. Saving is rate limited per address.
import { NextResponse } from "next/server";
import { quote } from "../../../../lib/priceQuote.js";
import { PACKAGE_ORDER } from "../../../../lib/orgPlans.js";
import { quoteWithRoute, saveQuote } from "../../../../lib/priceQuotes.js";
import { slidingWindowCheck, getClientIp } from "../../../../lib/rateLimit.js";
import { ADD_ONS, ADD_ON_KEYS } from "../../../../lib/addOns.js";
import { CURRENCIES } from "../../../../lib/priceQuote.js";

// GET ?currency=USD -> { addOns }: the add-ons the calculator offers, priced in that currency (src/lib/addOns.js).
export async function GET(req) {
  const cur = new URL(req.url).searchParams.get("currency"); const currency = CURRENCIES.includes(cur) ? cur : "USD";
  const addOns = ADD_ON_KEYS.filter((k) => ADD_ONS[k].forSale !== false && !ADD_ONS[k].asPackage && ADD_ONS[k][currency.toLowerCase()] != null).map((k) => {
    const a = ADD_ONS[k];
    return { id: k, name: a.name, perUnit: !!a.perUnit, unit: a.unit || null, max: a.max || null, needs: a.needs || null, plans: a.plans || ["professional"], only: a.only || null, monthly: a[currency.toLowerCase()] };
  });
  return NextResponse.json({ currency, addOns }, { headers: { "Cache-Control": "public, max-age=60, s-maxage=300" } });
}

export const dynamic = "force-dynamic";

export async function POST(req) {
  let body = {};
  try { body = (await req.json()) ?? {}; } catch { body = {}; }
  try {
    if (body.save) {
      const rl = await slidingWindowCheck({ action: "price_quote_save", key: getClientIp(req), max: 30, windowMs: 60 * 60 * 1000 });
      if (!rl.allowed) return NextResponse.json({ error: "Too many saved quotes from this address. Please try again in an hour." }, { status: 429 });
      const r = await saveQuote({ selection: body.selection, email: body.email });
      if (r.error) return NextResponse.json({ error: r.error }, { status: r.status });
      return NextResponse.json(r);
    }
    const { quote: q, payLink } = await quoteWithRoute(body.selection);
    // Every package priced for the same users, add-ons and Commerce: the comparison row.
    const compare = PACKAGE_ORDER.map((id) => { const c = quote({ ...q.selection, packageId: id, interval: q.selection.interval === "starter_3m" ? "month" : q.selection.interval }); return { packageId: id, name: c.packageName, status: c.status, dueToday: c.dueToday, recurring: c.recurring, nowIncluded: c.nowIncluded, unavailable: c.unavailable }; });
    return NextResponse.json({ quote: q, compare, payLink: payLink ? true : false });
  } catch (err) {
    console.error("billing/quote failed:", err);
    return NextResponse.json({ error: "Could not price this selection." }, { status: 500 });
  }
}
