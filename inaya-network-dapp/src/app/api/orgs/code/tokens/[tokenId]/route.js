// app/api/orgs/code/tokens/[tokenId]/route.js -- DELETE ?orgId=: revoke your git token (owner/admin: anyone's).
import { codeGate, fromResult, failure } from "../../_lib.js";
import { revokeCodeToken } from "../../../../../../lib/code/service.js";
export const dynamic = "force-dynamic";

export async function DELETE(req, { params }) {
  try {
    const { tokenId } = await params;
    const orgId = new URL(req.url).searchParams.get("orgId");
    const g = await codeGate(req, orgId); if (g.response) return g.response;
    return fromResult(await revokeCodeToken({ orgId, membership: g.membership, actorEmail: g.email, tokenId }));
  } catch (e) { return failure("token DELETE", e); }
}
