// /api/orgs/documents-automation/word-templates -- a company's own Word design for invoices and purchase orders.
// GET    ?orgId                                   -> which designs are in place, and the fields a file may use
// GET    ?orgId&documentType&file=starter         -> an example Word file to start from
// GET    ?orgId&documentType&file=own             -> the company's uploaded file
// GET    ?orgId&documentType&file=record&sourceId -> one invoice or purchase order in the company's design
// PUT    { orgId, documentType, filename, dataBase64 }   DELETE { orgId, documentType }   (owner or admin)
import { NextResponse } from "next/server";
import { authed, fail, respond, readJson, limited } from "../_lib.js";
import { WORD_TYPES, WORD_MIME, starterWordTemplate } from "../../../../../lib/documentAutomation/wordTemplate.js";
import { listWordTemplates, saveWordTemplate, removeWordTemplate, readWordTemplate, fillFromRecord } from "../../../../../lib/documentAutomation/wordTemplateStore.js";

export const dynamic = "force-dynamic";
const word = (buffer, filename) => new NextResponse(buffer, { headers: { "Content-Type": WORD_MIME, "Content-Disposition": `attachment; filename="${String(filename).replace(/[^A-Za-z0-9 ._-]/g, "_")}"`, "Content-Length": String(buffer.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });

export async function GET(req) {
  try {
    const q = new URL(req.url).searchParams; const orgId = q.get("orgId"); const documentType = q.get("documentType"); const file = q.get("file");
    const a = await authed(req, orgId); if (a.response) return a.response;
    if (!file) return respond(await listWordTemplates({ orgId }));
    if (!Object.hasOwn(WORD_TYPES, documentType || "")) return respond({ error: "Choose Invoice or Purchase order.", status: 400 });
    if (file === "starter") return word(await starterWordTemplate(documentType), `${WORD_TYPES[documentType]} example.docx`);
    const rl = await limited(req, { action: "word", max: 120, key: a.email }); if (rl) return rl;
    const r = file === "own" ? await readWordTemplate({ orgId, documentType }) : file === "record" ? await fillFromRecord({ orgId, documentType, sourceId: String(q.get("sourceId") || ""), membership: a.membership, email: a.email }) : { error: "Unknown file.", status: 400 };
    return r.error ? respond(r) : word(r.buffer, r.filename);
  } catch (err) { return fail(err, "word-templates GET"); }
}

async function change(req, run, max) {
  const j = await readJson(req, max); if (j.error) return respond(j); const { orgId } = j.body;
  const a = await authed(req, orgId); if (a.response) return a.response;
  const rl = await limited(req, { action: "word-save", max: 30, key: a.email }); if (rl) return rl;
  return respond(await run({ ...j.body, membership: a.membership, actorEmail: a.email }));
}
export async function PUT(req) { try { return await change(req, saveWordTemplate, 1_600_000); } catch (err) { return fail(err, "word-templates PUT"); } }
export async function DELETE(req) { try { return await change(req, removeWordTemplate); } catch (err) { return fail(err, "word-templates DELETE"); } }
