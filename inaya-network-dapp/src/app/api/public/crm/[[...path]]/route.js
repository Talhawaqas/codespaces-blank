// app/api/public/crm/[[...path]]/route.js -- the CRM's public doors (29 Dec 2026). No session: each door has its own proof.
//   POST form/{formKey}             a website lead form (hidden "website" field catches bots; 10 a minute per address)
//   GET  open/{activityId}.{token}.gif  email open pixel (token = HMAC only this server can make)
//   POST social/{orgId}             social message/mention, signed: X-Inaya-Timestamp + X-Inaya-Signature = HMAC(secret, ts.body)
//   GET  social/{orgId}?hub.mode=subscribe&hub.verify_token=SECRET&hub.challenge=..   Meta webhook verification
import { NextResponse } from "next/server";
import { getOrgCollections, toObjectId } from "../../../../../lib/orgs.js";
import { decryptIntegrationSecret } from "../../../../../lib/integrationCrypto.js";
import { slidingWindowCheck, getClientIp } from "../../../../../lib/rateLimit.js";
import * as P from "../../../../../lib/crm/crmPlus.js";

export const dynamic = "force-dynamic";
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

async function socialSecret(orgId) {
  if (!/^[a-f0-9]{24}$/.test(String(orgId))) return null;
  const { orgs } = await getOrgCollections();
  const o = await orgs.findOne({ _id: toObjectId(orgId) }, { projection: { "crmSettings.socialSecretEncrypted": 1 } });
  try { return o?.crmSettings?.socialSecretEncrypted ? decryptIntegrationSecret(o.crmSettings.socialSecretEncrypted) : null; } catch { return null; }
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "content-type" } });
}

export async function GET(req, { params }) {
  const { path = [] } = await params;
  try {
    if (path[0] === "open" && path.length === 2) {
      const m = String(path[1]).match(/^([a-f0-9]{24})\.([a-f0-9]{24})\.gif$/);
      if (m) await P.recordOpen({ activityId: m[1], token: m[2] }).catch(() => {});
      return new NextResponse(GIF, { headers: { "Content-Type": "image/gif", "Cache-Control": "no-store, private" } });
    }
    if (path[0] === "social" && path.length === 2) {
      const q = new URL(req.url).searchParams;
      const secret = await socialSecret(path[1]);
      if (secret && q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === secret) return new NextResponse(String(q.get("hub.challenge") || "").slice(0, 200), { headers: { "Content-Type": "text/plain" } });
      return json({ error: "Forbidden." }, 403);
    }
    return json({ error: "Not found." }, 404);
  } catch (err) { console.error("public/crm GET failed:", err?.message); return json({ error: "Something went wrong." }, 500); }
}

export async function POST(req, { params }) {
  const { path = [] } = await params;
  try {
    const raw = await req.text();
    if (raw.length > 64 * 1024) return json({ error: "Too large." }, 413);
    if (path[0] === "form" && path.length === 2) {
      const rl = await slidingWindowCheck({ action: "crm-lead-form", key: `${getClientIp(req)}:${path[1]}`, max: 10, windowMs: 60000 });
      if (rl && rl.allowed === false) return json({ error: "Too many tries. Please wait a minute." }, 429);
      let body;
      if ((req.headers.get("content-type") || "").includes("application/json")) { try { body = JSON.parse(raw); } catch { return json({ error: "The form could not be read." }, 400); } }
      else body = Object.fromEntries(new URLSearchParams(raw));
      const r = await P.submitLeadForm({ formKey: path[1], raw: body });
      return r.error ? json({ error: r.error }, r.status || 400) : json({ ok: true, thanks: r.thanks });
    }
    if (path[0] === "social" && path.length === 2) {
      const secret = await socialSecret(path[1]);
      const ok = secret && P.verifySocialDelivery({ secret, timestamp: req.headers.get("x-inaya-timestamp"), signature: req.headers.get("x-inaya-signature"), rawBody: raw });
      if (!ok) return json({ error: "Signature check failed." }, 401);
      let body; try { body = JSON.parse(raw); } catch { return json({ error: "Not JSON." }, 400); }
      const events = Array.isArray(body?.events) ? body.events.slice(0, 50) : [body];
      const results = [];
      for (const e of events) { const r = await P.receiveSocial({ orgId: path[1], event: e }); results.push(r.error ? { error: r.error } : { contactId: r.contactId, created: r.created, sentiment: r.sentiment }); }
      return json({ ok: true, results });
    }
    return json({ error: "Not found." }, 404);
  } catch (err) { console.error("public/crm POST failed:", err?.message); return json({ error: "Something went wrong." }, 500); }
}
