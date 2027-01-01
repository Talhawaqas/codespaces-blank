// /api/admin/demo-company -- the fictional demo company for showing Business OS (admin session only).
// Each presenter has their own copy, so demos can run at the same time (S5).
//   GET                                                   -> every copy
//   POST { action: "create", presenters }                 -> a copy for each presenter who has none yet
//   POST { action: "reset", orgId }                       -> resets one copy to the starting data (in place)
//   POST { action: "reset" }                              -> resets every copy
//   POST { action: "all_on", orgId }                      -> every switch and the whole package on for one copy
//   POST { action: "remove", confirm: "REMOVE", orgId? }  -> deletes one copy, or every copy
import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "../../../../lib/admin-auth";
import { adminActorName } from "../../../../lib/licensing/config.js";
import { demoStatus, buildDemo, resetDemo, resetAll, removeDemo, enableAllOnDemo, DEMO_COUNTS, DEMO_NAME } from "../../../../lib/demoCompany.js";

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
  let b; try { b = ((await req.json()) ?? {}); } catch { return NextResponse.json({ error: "Send JSON." }, { status: 400 }); }
  const actor = adminActorName();
  if (b?.action === "create") return out(await buildDemo({ presenters: b.presenters ?? [], actor }));
  if (b?.action === "reset") return out(b.orgId ? await resetDemo({ orgId: b.orgId, actor }) : await resetAll({ actor }));
  if (b?.action === "all_on") return out(await enableAllOnDemo({ orgId: b.orgId, actor }));
  if (b?.action === "remove") { if (b.confirm !== "REMOVE") return out({ error: "Type REMOVE to confirm.", status: 400 }); return out(await removeDemo({ orgId: b.orgId || null, actor })); }
  return out({ error: "Unknown action.", status: 400 });
}
