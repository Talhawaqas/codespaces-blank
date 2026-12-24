// app/api/orgs/code/repos/[repo]/route.js -- PATCH { orgId, archived }: owner/admin archives (read-only) or restores.
import { codeGate, fromResult, failure } from "../../_lib.js";
import { setRepoArchived } from "../../../../../../lib/code/service.js";
export const dynamic = "force-dynamic";

export async function PATCH(req, { params }) {
  try {
    const { repo } = await params;
    let body = {}; try { body = (await req.json()) ?? {}; } catch { /* empty */ }
    const g = await codeGate(req, body.orgId); if (g.response) return g.response;
    return fromResult(await setRepoArchived({ orgId: body.orgId, membership: g.membership, actorEmail: g.email, name: decodeURIComponent(repo), archived: body.archived !== false }));
  } catch (e) { return failure("repo PATCH", e); }
}
