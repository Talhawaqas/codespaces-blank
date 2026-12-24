// app/api/orgs/hr/leave-requests/[leaveRequestId]/transition/route.js
//
// POST /api/orgs/hr/leave-requests/:leaveRequestId/transition
// Body: { orgId, action, note? } — action is one of: approve, reject, cancel
// (approve/reject require canManageHR; cancel is allowed for the
// requester's own PENDING request too — see leave-workflow.js.)

import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership, getOrgCollections } from "../../../../../../../lib/orgs.js";
import { transitionLeaveRequest } from "../../../../../../../lib/leave-workflow.js";
import { notifyDecision } from "../../../../../../../lib/business-notify.js";
import { badInput } from "../../../../../../../lib/badInput.js";

export async function POST(req, { params }) {
  params = await params; // Next.js 15: params is a Promise (SQA 17 Nov 2026)
  try {
    const { leaveRequestId } = params;
    const { orgId, action, note } = ((await req.json()) ?? {});
    if (!orgId || !action) return NextResponse.json({ error: "orgId and action are required." }, { status: 400 });

    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const result = await transitionLeaveRequest({ orgId, leaveRequestId, action, membership: auth.membership, actorEmail: auth.session.email, note });
    if (result.error) return NextResponse.json({ error: result.error }, { status: result.status });

    if (action === "approve" || action === "reject") {
      const leave = result.leaveRequest;
      const { employees } = await getOrgCollections();
      const employee = await employees.findOne({ _id: leave.employeeId }, { projection: { memberEmail: 1 } });
      await notifyDecision({
        orgId, recordType: "LEAVE_REQUEST", recordId: leave._id,
        label: `Your leave request (${String(leave.startDate).slice(0, 10)} to ${String(leave.endDate).slice(0, 10)})`,
        targetEmail: employee?.memberEmail, decision: leave.status, actorEmail: auth.session.email,
      });
    }

    return NextResponse.json({ status: result.leaveRequest.status, updatedAt: result.leaveRequest.updatedAt });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/hr/leave-requests/[leaveRequestId]/transition failed:", err);
    return NextResponse.json({ error: "Could not update the leave request." }, { status: 500 });
  }
}
