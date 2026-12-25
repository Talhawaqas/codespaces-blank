// app/api/orgs/documents/[documentId]/retrieve/route.js
//
// GET /api/orgs/documents/:documentId/retrieve?orgId=...
//
// The ONLY route in this codebase that returns a document's cidAlpha/
// cidBeta — the list endpoint deliberately never does (metadata only).
// This is the "Secure Document Retrieval" chain from the SOW: authenticate
// -> identify org -> check membership -> resolve document permission ->
// only then hand back the encrypted-content pointers. VIEW-level access
// is enough (viewing IS retrieving, for an encrypted document — the actual
// content stays unreadable without the client-side passkey, which this
// route never sees).
//
// Knowing a documentId or a CID never substitutes for this check — a
// request for a document in a different org 404s the same way
// document-workflow.js's org isolation does (requireDocumentAccess scopes
// the lookup by orgId), and a fabricated/foreign CID was never stored
// against this document in the first place, so there's nothing to "guess"
// into working.

import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../../../lib/orgs.js";
import { requireDocumentAccess } from "../../../../../../lib/document-permissions.js";
import { getOrgProfile } from "../../../../../../lib/industry-config.js";
import { logGovernmentDocumentRead } from "../../../../../../lib/government-audit.js";
import { chunkedForReader } from "../../../../../../lib/chunkedStorage.js";
import { badInput } from "../../../../../../lib/badInput.js";
import { finishLater } from "../../../../../../lib/finishLater.js";

export async function GET(req, { params }) {
  params = await params; // Next.js 15: params is a Promise (SQA 17 Nov 2026)
  try {
    const { documentId } = params;
    const orgId = new URL(req.url).searchParams.get("orgId");
    if (!orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });

    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const access = await requireDocumentAccess({ orgId, documentId, membership: auth.membership, email: auth.session.email, minLevel: "VIEW" });
    if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });

    // Government & Public Sector Sovereign OS SOW, Phase 1 (§B "chain of
    // custody") — government-vertical orgs get a stricter bar than the
    // general default: every READ is chain-logged, not just mutations.
    // Gated to the "government" vertical only so no other org's retrieve
    // behavior or latency changes; best-effort (never blocks the real
    // response), same resilience discipline as health-audit.js's
    // chainSafely().
    const profile = await getOrgProfile(orgId);
    if (profile?.vertical === "government") {
      finishLater(logGovernmentDocumentRead({ orgId, documentId, actorEmail: auth.session.email, metadata: { filename: access.doc.filename } })
        .catch((err) => console.error("government document read audit failed (non-fatal):", err.message)));
    }

    // Government security profile (Competitive Expansion SOW P5): when the organization chose a government profile, every read gets the enhanced access record. Non-blocking.
    finishLater(import("../../../../../../lib/compliance/governmentProfile.js").then((g) => g.recordAccess({ orgId, actorEmail: auth.session.email, membership: auth.membership, documentId, filename: access.doc.filename, departmentId: access.doc.departmentId, action: "READ", policyDecision: "permission " + access.accessLevel, ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null })).catch(() => {}));

    return NextResponse.json({
      filename: access.doc.filename,
      sizeBytes: access.doc.sizeBytes,
      cidAlpha: access.doc.cidAlpha,
      cidBeta: access.doc.cidBeta,
      yourAccessLevel: access.accessLevel,
      // Chunked large files: both manifests with short-lived signed download links (null for every other document).
      chunked: await chunkedForReader(access.doc),
    });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/documents/[documentId]/retrieve failed:", err);
    return NextResponse.json({ error: "Could not retrieve the document." }, { status: 500 });
  }
}
