// POST /api/orgs/finance/ledger/entries/:entryId/reverse  { orgId, date? }
//   -> posts the reversing entry (once; a repeat returns the same reversal).
import { NextResponse } from "next/server";
import { reverseEntry } from "../../../../../../../../lib/ledger.js";
import { ledgerAuth, serializeEntry } from "../../../_lib.js";
import { badInput } from "../../../../../../../../lib/badInput.js";

export async function POST(req, { params }) {
  params = await params; // Next.js 15: params is a Promise (SQA 17 Nov 2026)
  try {
    let body = {}; try { body = (await req.json()) ?? {}; } catch { body = {}; }
    const { response, auth } = await ledgerAuth(req, body.orgId, { write: true });
    if (response) return response;
    const { entryId } = await params;
    const result = await reverseEntry({ orgId: body.orgId, entryId, date: body.date, actorEmail: auth.session.email });
    if (result.error) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ created: result.created, entry: serializeEntry(result.entry) });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("ledger/entries/[entryId]/reverse failed:", err);
    return NextResponse.json({ error: "Could not reverse the entry." }, { status: 500 });
  }
}
