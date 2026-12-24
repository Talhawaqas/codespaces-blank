// app/api/orgs/code/repos/route.js -- POST { orgId, name, description }: owner/admin creates a private repository.
import { codeGate, fromResult, failure } from "../_lib.js";
import { createRepo } from "../../../../../lib/code/service.js";
export const dynamic = "force-dynamic";

export async function POST(req) {
  try {
    let body = {}; try { body = (await req.json()) ?? {}; } catch { /* empty */ }
    const g = await codeGate(req, body.orgId); if (g.response) return g.response;
    return fromResult(await createRepo({ orgId: body.orgId, membership: g.membership, actorEmail: g.email, name: body.name, description: body.description }));
  } catch (e) { return failure("repos POST", e); }
}
