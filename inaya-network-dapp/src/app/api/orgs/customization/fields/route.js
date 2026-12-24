// app/api/orgs/customization/fields/route.js -- custom fields (src/lib/customization/fields.js).
//   GET  ?orgId[&entity]                       -> definitions this member may see
//   GET  ?orgId&entity&recordId                -> one record's values (+ definitions)
//   GET  ?orgId&entity&search=...              -> ids of records whose searchable fields match
//   GET  ?orgId&entity&format=csv              -> all values as CSV (owner/admin; HR manager for employees)
//   POST { orgId, action: "define", entity, fields, version }        (owner/admin)
//   POST { orgId, action: "set", entity, recordId, values }          (members with access to the record)
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../../lib/orgs.js";
import * as F from "../../../../../lib/customization/fields.js";
import { badInput } from "../../../../../lib/badInput.js";

export const dynamic = "force-dynamic";
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });

async function run(req, fn) {
  try {
    let body = {};
    if (req.method !== "GET") { const raw = await req.text(); if (raw.length > 200_000) return json({ error: "Too large." }, 413); try { body = JSON.parse(raw || "{}") ?? {}; } catch { return json({ error: "Body must be JSON." }, 400); } }
    const url = new URL(req.url);
    const orgId = url.searchParams.get("orgId") || body.orgId;
    if (!/^[a-f0-9]{24}$/i.test(String(orgId || ""))) return json({ error: "orgId is required." }, 400);
    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return json({ error: auth.error }, auth.status);
    const out = await fn({ orgId, membership: auth.membership, actorEmail: auth.session.email, body, url });
    return out instanceof Response ? out : json(out);
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    if (err instanceof F.FieldsError || err?.status) return json({ error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status || 400);
    console.error("custom fields route failed:", err?.name, String(err?.message || "").slice(0, 200));
    return json({ error: "Something went wrong." }, 500);
  }
}

export const GET = (req) => run(req, async ({ orgId, membership, url }) => {
  const entity = url.searchParams.get("entity");
  const recordId = url.searchParams.get("recordId");
  if (entity && url.searchParams.get("format") === "csv") {
    const { csv } = await F.exportValues({ orgId, membership, entity });
    return new Response(`﻿${csv}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="custom-fields-${entity}.csv"`, "Cache-Control": "no-store" } });
  }
  if (entity && url.searchParams.has("search")) return F.searchValues({ orgId, membership, entity, q: url.searchParams.get("search") });
  if (entity && recordId) return F.getValues({ orgId, membership, entity, recordId });
  return F.getDefinitions({ orgId, membership, entity: entity || null });
});

export const POST = (req) => run(req, ({ orgId, membership, actorEmail, body }) => {
  if (body.action === "define") return F.saveDefinitions({ orgId, membership, actorEmail, entity: body.entity, fields: body.fields, version: body.version });
  if (body.action === "set") return F.setValues({ orgId, membership, actorEmail, entity: body.entity, recordId: body.recordId, values: body.values });
  return Promise.reject(new F.FieldsError(400, "Unknown action."));
});
