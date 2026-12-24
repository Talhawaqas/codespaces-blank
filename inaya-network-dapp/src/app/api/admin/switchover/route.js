// /api/admin/switchover -- Inaya success manager runs "Switch to Inaya" for a company (admin session only), and only while
// the company's owner/admin has turned on "Let Inaya set this up for me" (7 days, can be withdrawn). See lib/switchover.js.
//   GET                          -> companies that currently allow help
//   GET  ?orgId=..               -> that company's switches
//   POST { orgId, action: "plan", converted[], source? } | { orgId, action: "run", planId }
import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "../../../../lib/admin-auth";
import { adminActorName } from "../../../../lib/licensing/config.js";
import { getOrgCollections } from "../../../../lib/orgs.js";
import { planSwitch, runSwitch, listSwitches, EXPORT_HELP } from "../../../../lib/switchover.js";
import { badInput } from "../../../../lib/badInput.js";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
const H = { "Cache-Control": "no-store" };
const out = (r) => NextResponse.json(r, { status: r?.error ? r.status || 400 : 200, headers: H });
const actor = () => `${adminActorName()} (Inaya success manager)`;

export async function GET(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const orgId = new URL(req.url).searchParams.get("orgId");
  if (orgId) return out(await listSwitches({ orgId, actorEmail: actor(), assisted: true }));
  const { orgs } = await getOrgCollections(); const now = new Date().toISOString();
  const list = await orgs.find({ "switchoverGrant.expiresAt": { $gt: now }, "switchoverGrant.revokedAt": null }, { projection: { name: 1, switchoverGrant: 1 } }).limit(200).toArray();
  return out({ companies: list.map((o) => ({ orgId: String(o._id), name: o.name || "(no name)", allowedBy: o.switchoverGrant.grantedBy, until: o.switchoverGrant.expiresAt })), help: EXPORT_HELP });
}

export async function POST(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  let b; try { b = ((await req.json()) ?? {}); } catch { return NextResponse.json({ error: "Send JSON." }, { status: 400 }); }
  if (!/^[a-f0-9]{24}$/i.test(String(b?.orgId || ""))) return NextResponse.json({ error: "orgId is required." }, { status: 400 });
  try {
    const ctx = { orgId: b.orgId, actorEmail: actor(), assisted: true };
    if (b.action === "plan") return out(await planSwitch({ ...ctx, converted: b.converted, departmentId: b.departmentId || null, source: b.source || null }));
    if (b.action === "run") return out(await runSwitch({ ...ctx, planId: b.planId }));
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("admin/switchover failed:", String(err?.message || "").slice(0, 160));
    return NextResponse.json({ error: "Could not complete this. Run the plan again." }, { status: 500 });
  }
}
