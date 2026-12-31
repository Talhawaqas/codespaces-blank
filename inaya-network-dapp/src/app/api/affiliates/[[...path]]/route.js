// app/api/affiliates/[[...path]]/route.js -- Affiliate & Partner Program API.
// POST /apply is public (rate-limited, and behind the Cloudflare Turnstile human check). Everything else resolves the affiliate from the Inaya session; nothing a client
// sends can widen what it sees, and no client value sets a commission or a partner.
import { NextResponse } from "next/server";
import { SalesError, partnerFromRequest, createSupport } from "../../../../lib/salesPortal/core.js";
import * as A from "../../../../lib/salesPortal/affiliate.js";
import { kitList, readKitFile } from "../../../../lib/salesPortal/affiliateKit.js";
import { ask } from "../../../../lib/salesPortal/affiliateAssistant.js";
import { checkRateLimit, getClientIp } from "../../../../lib/rateLimit.js";
import { verifyTurnstile } from "../../../../lib/walletAbuse.js";

export const dynamic = "force-dynamic";
const ok = (d) => NextResponse.json(d);
function err(e) { if (e instanceof SalesError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status }); console.error("affiliates api:", e); return NextResponse.json({ error: "Something went wrong." }, { status: 500 }); }
async function body(req) { try { return ((await req.json()) ?? {}); } catch { return {}; } }

export async function GET(req, { params } = {}) {
  try {
    const p = await partnerFromRequest(req, { type: "affiliate" }); const [a, name] = (await params)?.path || [];
    if (a === "kit") {
      const f = await readKitFile(p, name);
      return new NextResponse(f.data, { headers: { "Content-Type": f.type, "Content-Disposition": `attachment; filename="${f.file}"`, "Content-Length": String(f.data.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
    }
    return ok({ ...(await A.dashboard(p)), kit: kitList(p) });
  } catch (e) { return err(e); }
}

export async function POST(req, { params }) {
  try {
    const path = (await params)?.path || []; const b = await body(req); const [a] = path;
    if (a === "apply") {
      try {
        await checkRateLimit({ action: "affiliate-apply-ip", key: getClientIp(req), max: 5, windowMs: 60 * 60 * 1000 });
        await checkRateLimit({ action: "affiliate-apply-email", key: String(b.email || "").toLowerCase().slice(0, 200), max: 3, windowMs: 24 * 60 * 60 * 1000 });
      } catch { return NextResponse.json({ error: "Too many attempts. Please try again later." }, { status: 429 }); }
      const human = await verifyTurnstile(b.turnstileToken, getClientIp(req));
      if (!human.ok) return NextResponse.json({ error: human.error, code: "HUMAN_CHECK" }, { status: 403 });
      return ok(await A.apply(b));
    }
    const p = await partnerFromRequest(req, { type: "affiliate" });
    if (a === "terms") return ok(await A.acceptTerms(p, b));
    if (a === "referrals") return ok(await A.registerReferral(p, b));
    if (a === "support") return ok({ request: await createSupport(p, b) });
    if (a === "assistant") {
      try { await checkRateLimit({ action: "affiliate-assistant", key: String(p._id), max: 30, windowMs: 60 * 60 * 1000 }); } catch { return NextResponse.json({ error: "Too many questions. Try again in a while." }, { status: 429 }); }
      if (p.agreement?.version !== A.AFFILIATE_TERMS_VERSION) return NextResponse.json({ error: "Accept the Affiliate Terms first." }, { status: 403 });
      return ok(await ask(p, b));
    }
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  } catch (e) { return err(e); }
}
