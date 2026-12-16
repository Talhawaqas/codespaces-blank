// /api/admin/demo-company -- launch gap 7.1: the fictional demo company for showing Business OS (admin session only).
//   GET                                         -> status
//   POST { action: "create", presenters }       -> builds it (presenters: emails added as admins)
//   POST { action: "reset", presenters? }       -> deletes and rebuilds it from the same fictional data
//   POST { action: "remove", confirm: "REMOVE" } -> deletes it
import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "../../../../lib/admin-auth";
import { adminActorName } from "../../../../lib/licensing/config.js";
import { demoStatus, buildDemo, removeDemo, DEMO_COUNTS, DEMO_NAME } from "../../../../lib/demoCompany.js";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
const H = { "Cache-Control": "no-store" };
const out = (r) => NextResponse.json(r, { status: r?.error ? r.status || 400 : 200, headers: H });

export async function GET(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  return out({ ...(await demoStatus()), counts: DEMO_COUNTS, demoName: DEMO_NAME });
}

export async function POST(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  let b; try { b = await req.json(); } catch { return NextResponse.json({ error: "Send JSON." }, { status: 400 }); }
  const actor = adminActorName();
  if (b?.action === "create") return out(await buildDemo({ presenters: b.presenters ?? [], actor }));
  if (b?.action === "reset") return out(await buildDemo({ presenters: b.presenters ?? null, reset: true, actor }));
  if (b?.action === "remove") { if (b.confirm !== "REMOVE") return out({ error: "Type REMOVE to confirm.", status: 400 }); return out(await removeDemo({ actor })); }
  return out({ error: "Unknown action.", status: 400 });
}
