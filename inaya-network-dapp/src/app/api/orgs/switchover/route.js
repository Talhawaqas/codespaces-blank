// /api/orgs/switchover -- "Switch to Inaya" (src/lib/switchover.js). Owner/admin of the company.
//   GET  ?orgId=..                                   -> past switches, whether Inaya may help, export instructions
//   POST { orgId, action: "plan", converted[], departmentId?, source?, storeChannelIds? } -> checks everything, saves a plan (no records written)
//   POST { orgId, action: "run", planId }            -> moves the data (insert-only, safe to repeat)
//   POST { orgId, action: "assist", allow: bool }    -> let an Inaya success manager set it up for 7 days, or withdraw
import { NextResponse } from "next/server";
import { requireMembership, ensureOrgIndexes } from "../../../../lib/orgs.js";
import { planSwitch, runSwitch, listSwitches, setAssistGrant, getAssistGrant, storeAsFile, EXPORT_HELP } from "../../../../lib/switchover.js";
import { badInput } from "../../../../lib/badInput.js";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
const out = (r) => NextResponse.json(r, { status: r?.error ? r.status || 400 : 200, headers: { "Cache-Control": "no-store" } });

export async function GET(req) {
  const orgId = new URL(req.url).searchParams.get("orgId");
  if (!orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });
  const auth = await requireMembership(req, orgId);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const list = await listSwitches({ orgId, membership: auth.membership, actorEmail: auth.session.email });
  if (list.error) return out(list);
  return out({ ...list, assist: await getAssistGrant({ orgId }), help: EXPORT_HELP });
}

export async function POST(req) {
  let b; try { b = (await req.json()) ?? {}; } catch { return NextResponse.json({ error: "Send JSON." }, { status: 400 }); }
  if (!b?.orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });
  try {
    await ensureOrgIndexes();
    const auth = await requireMembership(req, b.orgId);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const ctx = { orgId: b.orgId, membership: auth.membership, actorEmail: auth.session.email };
    if (b.action === "plan") {
      const extra = [];
      for (const id of (Array.isArray(b.storeChannelIds) ? b.storeChannelIds : []).slice(0, 3)) {
        const f = await storeAsFile({ orgId: b.orgId, membership: auth.membership, channelId: id }); if (f.error) return out(f); extra.push(f);
      }
      return out(await planSwitch({ ...ctx, converted: b.converted, departmentId: b.departmentId || null, source: b.source || null, extraConverted: extra }));
    }
    if (b.action === "run") return out(await runSwitch({ ...ctx, planId: b.planId }));
    if (b.action === "assist") return out(await setAssistGrant({ ...ctx, allow: b.allow === true }));
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/switchover failed:", String(err?.message || "").slice(0, 160));
    return NextResponse.json({ error: "Could not complete this. Nothing was half-saved: run the plan again." }, { status: 500 });
  }
}
