// /api/admin/actions -- ERX pilots, for Inaya only (admin session). See src/lib/erx/pilot.js and docs/erx/runbook.md.
//   GET                                                       -> companies that take part, with their health and volume
//   GET ?company=<id or owner email>&q=<number>               -> one action by its number or the number of its record
//   POST { company, enabled, agreedBy? }                      -> starts or ends a company's part in the pilot
import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "../../../../lib/admin-auth";
import { adminActorName } from "../../../../lib/licensing/config.js";
import { pilots, setPilot, trace } from "../../../../lib/erx/pilot.js";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const out = (r) => NextResponse.json(r, { status: r?.error ? r.status || 400 : 200, headers: { "Cache-Control": "no-store" } });
const deny = () => NextResponse.json({ error: "Unauthorized." }, { status: 401 });

export async function GET(req) {
  if (!isAdminAuthenticated(req)) return deny(); const p = new URL(req.url).searchParams;
  return out(p.get("q") ? await trace({ company: p.get("company"), q: p.get("q") }) : await pilots());
}
export async function POST(req) {
  if (!isAdminAuthenticated(req)) return deny(); let b; try { b = ((await req.json()) ?? {}); } catch { return out({ error: "Send JSON." }); }
  if (typeof b?.enabled !== "boolean") return out({ error: "Say whether to switch it on or off." }); return out(await setPilot({ company: b.company, enabled: b.enabled, agreedBy: b.agreedBy, actor: adminActorName() }));
}
