// src/lib/mcp/audit.js -- AI Gateway audit events in the company's tamper-evident activity log (recordType AI_GATEWAY).
// Records who, which assistant, which tool, tier, outcome, duration and a correlation id; never arguments or results
// (a sha256 fingerprint of the arguments only), so business payloads don't end up in logs.
import { createHash } from "node:crypto";
import { toObjectId } from "../orgs.js";
import { logOrgActivity } from "../org-activity-log.js";

export const fingerprint = (args) => createHash("sha256").update(JSON.stringify(args || {})).digest("hex").slice(0, 16);
export async function recordCall({ ctx, tool, tier, outcome, ms, correlationId, args, error }) {
  await logOrgActivity({ orgId: toObjectId(ctx.orgId), recordType: "AI_GATEWAY", recordId: toObjectId(ctx.grantId), actorEmail: ctx.email, action: "AI_TOOL_CALL", previousState: null, newState: null,
    metadata: { tool, tier, outcome, ms, correlationId, client: ctx.clientName, args: fingerprint(args), ...(error ? { error: String(error).slice(0, 120) } : {}) } }).catch(() => {});
}
export async function activity({ orgId, email = null, limit = 50 }) {
  const { connectToDatabase } = await import("../mongodb.js"); const { db } = await connectToDatabase();
  const rows = await db.collection("org_activity").find({ orgId: toObjectId(orgId), recordType: "AI_GATEWAY", ...(email ? { actorEmail: String(email).toLowerCase() } : {}) }).sort({ _id: -1 }).limit(limit).toArray();
  return rows.map((r) => ({ at: r.createdAt || r._id.getTimestamp().toISOString(), person: r.actorEmail, action: r.action, tool: r.metadata?.tool || null, outcome: r.metadata?.outcome || null, client: r.metadata?.client || null }));
}
