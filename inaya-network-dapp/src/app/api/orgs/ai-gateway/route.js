// /api/orgs/ai-gateway -- Admin > Integrations > AI Assistants (src/lib/mcp/policy.js).
//   GET ?orgId                                      -> entitlement, switch, policy, limits, connections (all for admins, own otherwise), recent activity
//   PATCH { orgId, enabled, membersMayConnect, approvalTools, disabledModules }   (owners/admins; module + approval controls Enterprise only)
//   POST  { orgId, action: "revoke", connectionId } | { orgId, action: "revokeAll", scope: "mine"|"company" }
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership, canManageOrg } from "../../../../lib/orgs.js";
import { gatewayAdmin, setPolicy, adminRevoke, revokeAll } from "../../../../lib/mcp/policy.js";
import { allTools } from "../../../../lib/mcp/catalog.js";
import { badInput } from "../../../../lib/badInput.js";
export const dynamic = "force-dynamic";
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });
const out = (r) => (r?.error ? json({ error: r.error }, r.status || 400) : json(r));
async function auth(req, orgId) { if (!orgId) return { res: json({ error: "orgId is required." }, 400) }; await ensureOrgIndexes(); const a = await requireMembership(req, orgId); return a.error ? { res: json({ error: a.error }, a.status) } : a; }
export async function GET(req) {
  try { const orgId = new URL(req.url).searchParams.get("orgId"); const a = await auth(req, orgId); if (a.res) return a.res;
    const d = await gatewayAdmin({ orgId, membership: a.membership });
    const byModule = {}; for (const t of allTools()) (byModule[t.module] ||= { read: 0, draft: 0, approval: 0 })[t.tier]++;
    return json({ ...d, endpoint: `${(process.env.NEXT_PUBLIC_SITE_URL || "https://www.inayanetwork.com").replace(/\/$/, "")}/api/mcp`, toolsByModule: byModule });
  } catch (e) { const bad = badInput(e); if (bad) return bad; console.error("ai-gateway GET failed:", e?.message); return json({ error: "Could not load AI assistant settings." }, 500); }
}
export async function PATCH(req) {
  try { let b = {}; try { b = (await req.json()) ?? {}; } catch { b = {}; } const a = await auth(req, b.orgId); if (a.res) return a.res;
    return out(await setPolicy({ orgId: b.orgId, membership: a.membership, actorEmail: a.session.email, input: b }));
  } catch (e) { const bad = badInput(e); if (bad) return bad; console.error("ai-gateway PATCH failed:", e?.message); return json({ error: "Could not save." }, 500); }
}
export async function POST(req) {
  try { let b = {}; try { b = (await req.json()) ?? {}; } catch { b = {}; } const a = await auth(req, b.orgId); if (a.res) return a.res;
    if (b.action === "undo") { const { undoChange } = await import("../../../../lib/mcp/changes.js"); return out(await undoChange({ orgId: b.orgId, membership: a.membership, actorEmail: a.session.email, changeId: String(b.changeId || "") })); }
    if (b.action === "revoke") return out(await adminRevoke({ orgId: b.orgId, membership: a.membership, actorEmail: a.session.email, grantId: String(b.connectionId || "") }));
    if (b.action === "revokeAll") { if (b.scope === "company" && !canManageOrg(a.membership)) return json({ error: "Only an owner or admin can disconnect everyone." }, 403); return out(await revokeAll({ orgId: b.orgId, email: b.scope === "company" ? null : a.session.email, by: a.session.email })); }
    return json({ error: "Unknown action." }, 400);
  } catch (e) { const bad = badInput(e); if (bad) return bad; console.error("ai-gateway POST failed:", e?.message); return json({ error: "Could not complete that." }, 500); }
}
