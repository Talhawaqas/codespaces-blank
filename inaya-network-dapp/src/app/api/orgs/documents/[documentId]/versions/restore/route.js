// app/api/orgs/documents/[documentId]/versions/restore/route.js
// POST { orgId }  -- make this (older) version the current version of its document again. Needs EDIT access and no
// lock held by someone else. Signing requests open on the version that stops being current are superseded, exactly as
// when a new version is uploaded. Nothing is deleted: every version stays in the history.
import { NextResponse } from "next/server";
import { getOrgCollections, ensureOrgIndexes, requireMembership, canAccessDepartment, toObjectId } from "../../../../../../../lib/orgs.js";
import { getDocumentAccessLevel, meetsLevel } from "../../../../../../../lib/document-permissions.js";
import { lockedByOther } from "../../../../../../../lib/filelocks.js";
import { logDocumentActivity } from "../../../../../../../lib/document-workflow.js";
import { supersedeActiveSigningRequests } from "../../../../../../../lib/signing-workflow.js";
import { restoreVersion } from "../../../../../../../lib/documentVersions.js";
import { badInput } from "../../../../../../../lib/badInput.js";

export async function POST(req, { params }) {
  params = await params;
  try {
    const { documentId } = params;
    const { orgId } = (await req.json().catch(() => ({}))) ?? {};
    if (!orgId || typeof orgId !== "string") return NextResponse.json({ error: "orgId is required." }, { status: 400 });
    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const { orgDocuments } = await getOrgCollections();
    const doc = await orgDocuments.findOne({ _id: toObjectId(documentId), orgId: toObjectId(orgId), deletedAt: null });
    if (!doc || !canAccessDepartment(auth.membership, doc.departmentId)) return NextResponse.json({ error: "Document not found." }, { status: 404 });
    const level = await getDocumentAccessLevel({ orgId, doc, membership: auth.membership, email: auth.session.email });
    if (!meetsLevel(level, "EDIT")) return NextResponse.json({ error: "You don't have permission to restore a version of this document." }, { status: 403 });
    const lockHeld = lockedByOther(doc, auth.session.email);
    if (lockHeld) return NextResponse.json({ error: `This file is locked by ${lockHeld.byEmail} until ${lockHeld.expiresAt}.` }, { status: 423 });
    const r = await restoreVersion({ orgId, doc, actorEmail: auth.session.email });
    if (r.error) return NextResponse.json({ error: r.error }, { status: r.status });
    let superseded = 0;
    if (r.previousCurrent) superseded = (await supersedeActiveSigningRequests({ orgId, oldDocumentId: r.previousCurrent, actorEmail: auth.session.email }).catch(() => null))?.supersededCount || 0;
    await logDocumentActivity({ organizationId: orgId, documentId: doc._id.toString(), actorId: auth.session.email, action: "VERSION_RESTORED", previousState: null, newState: null, metadata: { version: r.version, previousCurrent: r.previousCurrent } });
    return NextResponse.json({ ...r, supersededSigningRequests: superseded });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("document version restore failed:", err?.message);
    return NextResponse.json({ error: "Could not restore that version." }, { status: 500 });
  }
}
