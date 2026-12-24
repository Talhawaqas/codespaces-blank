// /api/orgs/imports -- Launch Readiness SOW Phase 1: bring existing data into Business OS (src/lib/businessImport.js).
//   GET  ?orgId=..                    -> import history (owner/admin)
//   GET  ?template=product|customer|… -> CSV template (no sign-in needed; contains only example values)
//   POST { orgId, action: "preview"|"commit", type, table: { headers, rows }, mapping?, departmentId?, fileName? }
// The browser reads the CSV/Excel file and sends its rows; preview never writes.
import { NextResponse } from "next/server";
import { requireMembership, ensureOrgIndexes } from "../../../../lib/orgs.js";
import { previewImport, commitImport, listImports, templateCsv, IMPORT_TYPES } from "../../../../lib/businessImport.js";
import { badInput } from "../../../../lib/badInput.js";

export const dynamic = "force-dynamic";
const out = (r) => NextResponse.json(r, { status: r?.error ? r.status || 400 : 200 });

export async function GET(req) {
  const url = new URL(req.url);
  const template = url.searchParams.get("template");
  if (template) {
    const csv = templateCsv(template);
    if (!csv) return NextResponse.json({ error: "Unknown template." }, { status: 404 });
    return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="inaya-${template}-template.csv"` } });
  }
  const orgId = url.searchParams.get("orgId");
  if (!orgId) return NextResponse.json({ types: Object.fromEntries(Object.entries(IMPORT_TYPES).map(([k, t]) => [k, { label: t.label, needsDepartment: t.needsDepartment, fields: Object.fromEntries(Object.entries(t.fields).map(([f, [label, required]]) => [f, { label, required }])) }])) });
  const auth = await requireMembership(req, orgId);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
  return out(await listImports({ orgId, membership: auth.membership }));
}

export async function POST(req) {
  try {
    let body; try { body = (await req.json()) ?? {}; } catch { return NextResponse.json({ error: "Send JSON." }, { status: 400 }); }
    const { orgId, action, type, table, mapping, departmentId, fileName } = body || {};
    if (!orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });
    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const args = { orgId, membership: auth.membership, actorEmail: auth.session.email, type, table, mapping, departmentId, fileName };
    if (action === "preview") return out(await previewImport(args));
    if (action === "commit") return out(await commitImport(args));
    return NextResponse.json({ error: 'action must be "preview" or "commit".' }, { status: 400 });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/imports POST failed:", err?.message || err);
    return NextResponse.json({ error: "The import could not be processed." }, { status: 500 });
  }
}
