// app/api/table-order/[token]/route.js -- PUBLIC: ordering from the QR code on a restaurant table (Dec 2026).
//   GET                                       the table's live menu (published items for that location)
//   POST { lines: [{ itemId, quantity, options: [{ group, option }], note }], name, note, idempotencyKey, website }
// Narrow by design: it reads the published menu and sends one order to the kitchen. No payment is taken; prices are worked
// out on the server. Rate-limited per IP and per table; `website` is a honeypot; a repeated idempotencyKey is one order.
import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "../../../../lib/rateLimit.js";
import * as K from "../../../../lib/hospitality/kitchen.js";
import { ensureHospitalityIndexes } from "../../../../lib/hospitality/store.js";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" } });
const out = (r, ok = 200) => (r?.error ? json({ error: r.error }, r.status || 400) : json(r, ok));
const limited = async (action, key, max, windowMs) => { try { await checkRateLimit({ action, key, max, windowMs }); return false; } catch { return true; } };

export async function GET(req, ctx) {
  try {
    const { token } = await ctx.params;
    if (await limited("table-order:view", getClientIp(req) || "unknown", 300, 3600000)) return json({ error: "Too many requests. Please try again later." }, 429);
    return out(await K.publicTableMenu(token));
  } catch (err) { console.error("table-order GET failed:", err?.message); return json({ error: "Something went wrong." }, 500); }
}

export async function POST(req, ctx) {
  try {
    const { token } = await ctx.params;
    if (await limited("table-order:ip", getClientIp(req) || "unknown", 20, 3600000)) return json({ error: "Too many orders. Please ask a member of staff." }, 429);
    if (await limited("table-order:table", String(token).slice(0, 60), 30, 3600000)) return json({ error: "This table has sent a lot of orders. Please ask a member of staff." }, 429);
    const raw = await req.text();
    if (raw.length > 20000) return json({ error: "Order too large." }, 413);
    let body = {}; try { body = JSON.parse(raw) ?? {}; } catch { return json({ error: "Body must be JSON." }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "Body must be JSON." }, 400);
    await ensureHospitalityIndexes();
    return out(await K.publicTableOrder(token, body), 201);
  } catch (err) { console.error("table-order POST failed:", err?.message); return json({ error: "Something went wrong." }, 500); }
}
