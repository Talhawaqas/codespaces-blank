// app/api/public/erp/{kind}/{token} -- pages and hooks of the ERP modules for people without an account: suppliers, candidates, form
// visitors, parcel tracking, sensors, Meta and supplier shops. The secret link is the only key; every call is limited per address.
import { NextResponse } from "next/server";
import { slidingWindowCheck, getClientIp } from "../../../../../../../lib/rateLimit.js";
import * as SRC from "../../../../../../../lib/erp/sourcing.js";
import { trackPage } from "../../../../../../../lib/erp/logistics.js";
import { publicJob, applyJob } from "../../../../../../../lib/erp/people.js";
import { publicForm, sendForm } from "../../../../../../../lib/erp/reports.js";
import { socialVerify, socialHook } from "../../../../../../../lib/erp/service.js";
import { sensorIn } from "../../../../../../../lib/erp/assets.js";
import { badInput } from "../../../../../../../lib/badInput.js";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
const out = (r) => (r?.error ? json({ error: r.error, ...(r.code ? { code: r.code } : {}) }, r.status || 400) : json(r ?? { ok: true }));
const MAX = { supplier: 200_000, form: 400_000, job: 20_000, track: 0, sensor: 20_000, social: 500_000, punchout: 2_000_000 };
const PER_MIN = { supplier: 60, form: 20, job: 10, track: 60, sensor: 240, social: 1200, punchout: 20 };

async function run(req, { params }) {
  const { kind, token, rest = [] } = await params;
  try {
    if (!Object.hasOwn(MAX, kind)) return json({ error: "Not found." }, 404); const G = req.method === "GET";
    // Meta and sensors are limited per link, people per address, so one busy visitor never blocks the others.
    const who = ["sensor", "social"].includes(kind) ? String(token).slice(0, 64) : getClientIp(req); const lim = await slidingWindowCheck({ action: `erp-${kind}${G ? "" : "-w"}`, key: who, max: PER_MIN[kind], windowMs: 60000 }); if (lim && lim.allowed === false) return json({ error: "Too many tries. Please wait a minute." }, 429);
    const qs = Object.fromEntries(new URL(req.url).searchParams.entries());
    if (G) { if (kind === "supplier") return out(await SRC.supplierPage(token)); if (kind === "job") return out(await publicJob(token)); if (kind === "form") return out(await publicForm(token)); if (kind === "track") return out(await trackPage(token)); if (kind === "social") { const r = await socialVerify(token, qs); return !r ? json({ error: "The check failed." }, 403) : new NextResponse(r, { headers: { "Content-Type": "text/plain" } }); } return json({ error: "Not found." }, 404); }
    if (Number(req.headers.get("content-length") || 0) > MAX[kind]) return json({ error: "That is too large." }, 413);
    if (kind === "punchout") { const type = req.headers.get("content-type") || ""; const raw = await req.text(); if (raw.length > MAX[kind]) return json({ error: "That is too large." }, 413); const form = type.includes("form-urlencoded") ? Object.fromEntries(new URLSearchParams(raw).entries()) : { "cxml-urlencoded": raw }; const r = await SRC.shopReturn(token, form); const site = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.inayanetwork.com").replace(/\/$/, ""); return NextResponse.redirect(`${site}/business?view=sourcing&${r?.error ? `shopError=${encodeURIComponent(r.error)}` : "shop=back"}`, 303); }
    const raw = await req.text(); if (raw.length > MAX[kind]) return json({ error: "That is too large." }, 413);
    if (kind === "social") return out(await socialHook(token, raw, req.headers.get("x-hub-signature-256") || ""));
    let body; try { body = raw ? JSON.parse(raw) : {}; } catch { return json({ error: "The request isn't readable." }, 400); } if (!body || typeof body !== "object" || Array.isArray(body)) body = {};
    if (kind === "sensor") return out(await sensorIn(token, body)); if (kind === "form") return out(await sendForm(token, body)); if (kind === "job") return out(await applyJob(token, body));
    if (kind === "supplier" && rest[0] === "quote" && rest[1]) return out(await SRC.supplierQuote(token, rest[1], body)); if (kind === "supplier" && rest[0] === "order" && rest[1]) return out(await SRC.supplierReply(token, rest[1], body)); if (kind === "supplier" && rest[0] === "invoice" && rest[1]) return out(await SRC.supplierInvoice(token, rest[1], body));
    return json({ error: "Not found." }, 404);
  } catch (err) { const bad = badInput(err); if (bad) return bad; console.error("public/erp failed:", kind, err?.message); return json({ error: "Something went wrong. Please try again." }, 500); }
}
export const GET = run; export const POST = run;
