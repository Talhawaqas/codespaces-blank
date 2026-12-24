// app/api/admin/cleanup/route.js -- Founder cleanup tools (admin session only). See src/lib/adminCleanup.js.
//   GET ?view=storage                      -> Filebase objects with a status each (read-only)
//   GET ?view=companies                    -> internal / test companies that can be deleted (read-only)
//   GET ?view=company&orgId=               -> what deleting that company would remove (read-only)
//   POST { action: "delete_unused", keys[], confirmCount }   -> deletes ticked files that nothing uses
//   POST { action: "delete_company", orgId, confirmName }    -> deletes one test company
//   POST { action: "delete_companies", orgIds[], confirmCount } -> deletes several test companies
import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "../../../../lib/admin-auth";
import { storageReport, deleteUnusedObjects, testCompanies, companyDeletePreview, deleteTestCompany, deleteTestCompanies } from "../../../../lib/adminCleanup.js";
import { adminActorName } from "../../../../lib/licensing/config.js";
import { badInput } from "../../../../lib/badInput.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const H = { "Cache-Control": "no-store" };
const out = (r) => NextResponse.json(r, { status: r.status || 200, headers: H });

export async function GET(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const url = new URL(req.url);
  try {
    const view = url.searchParams.get("view");
    if (view === "storage") return out(await storageReport());
    if (view === "companies") return out({ companies: await testCompanies() });
    if (view === "company") return out(await companyDeletePreview(url.searchParams.get("orgId")));
    return NextResponse.json({ error: "view must be storage, companies or company." }, { status: 400 });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("admin/cleanup GET failed:", String(err?.message || "").slice(0, 120));
    return NextResponse.json({ error: err?.status === 503 ? err.message : "Could not load this." }, { status: err?.status || 500, headers: H });
  }
}

export async function POST(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  let body; try { body = ((await req.json()) ?? {}); } catch { return NextResponse.json({ error: "Body must be JSON." }, { status: 400 }); }
  try {
    if (body?.action === "delete_unused") return out(await deleteUnusedObjects({ keys: body.keys, confirmCount: body.confirmCount, actor: adminActorName() }));
    if (body?.action === "delete_companies") return out(await deleteTestCompanies({ orgIds: body.orgIds, confirmCount: body.confirmCount, actor: adminActorName() }));
    if (body?.action === "delete_company") return out(await deleteTestCompany({ orgId: body.orgId, confirmName: body.confirmName, actor: adminActorName() }));
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("admin/cleanup POST failed:", String(err?.message || "").slice(0, 120));
    return NextResponse.json({ error: "That did not finish. Nothing more was changed; try again." }, { status: 500, headers: H });
  }
}
