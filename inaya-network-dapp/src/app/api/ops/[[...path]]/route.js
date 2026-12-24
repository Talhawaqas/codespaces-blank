// app/api/ops/[[...path]]/route.js -- Inaya Finance & Sales Operations portal API (/ops).
// The caller is resolved from the Inaya session (lib/opsPortal/core.js opsContext): the owner/admin, or the restricted finance
// preparer. Expenses, receipts and bank matching use the existing Business OS APIs; this route serves the dashboard, the
// monthly report, the owner's batch approvals and the owner's one-time setup.
import { NextResponse } from "next/server";
import * as O from "../../../../lib/opsPortal/core.js";
import * as W from "../../../../lib/opsPortal/work.js";
import * as R from "../../../../lib/opsPortal/records.js";
import { SalesError } from "../../../../lib/salesPortal/core.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const H = { "Cache-Control": "no-store" };
const ok = (d) => NextResponse.json(d, { headers: H });
function err(e) {
  if (e instanceof O.OpsError || e instanceof SalesError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status, headers: H });
  console.error("ops api:", e); return NextResponse.json({ error: "Something went wrong." }, { status: 500, headers: H });
}
async function body(req) { try { return ((await req.json()) ?? {}); } catch { return {}; } }

export async function GET(req, { params }) {
  try {
    const path = (await params)?.path || []; const ctx = await O.opsContext(req);
    if (path[0] === "report") {
      const url = new URL(req.url); const period = url.searchParams.get("period"); const format = url.searchParams.get("format");
      const r = await O.buildReport(ctx, period);
      await O.audit(ctx.email, "OPS_REPORT_DOWNLOADED", { period, format: format || "json" });
      if (format === "pdf") return new NextResponse(await O.reportPdf(r), { headers: { ...H, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="inaya-report-${period}.pdf"`, "X-Content-Type-Options": "nosniff" } });
      if (format === "csv") return new NextResponse(O.reportCsv(r), { headers: { ...H, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="inaya-report-${period}.csv"`, "X-Content-Type-Options": "nosniff" } });
      return ok(r);
    }
    const url = new URL(req.url); const period = url.searchParams.get("period") || null;
    if (path[0] === "receipts" && path[1] && path[2] === "file") {
      const f = await R.documentFile(ctx, path[1]); const inline = url.searchParams.get("download") !== "1" && /^(application\/pdf|image\/(png|jpeg|webp|gif))$/.test(f.contentType || "");
      const name = String(f.filename || "document").replace(/[^\w.\- ]/g, "_");
      return new NextResponse(f.buffer, { headers: { ...H, "Content-Type": f.contentType || "application/octet-stream", "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; object-src 'self'" } });
    }
    if (path[0] === "receipts") return ok({ receipts: await W.listReceipts(ctx) });
    if (path[0] === "export") { const x = await R.exportCsv(ctx, url.searchParams.get("type"), period); return new NextResponse(x.csv, { headers: { ...H, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${x.filename}"`, "X-Content-Type-Options": "nosniff" } }); }
    if (path[0] === "register") return ok({ expenses: await R.expenseRegister(ctx, period), documents: await R.documentRegister(ctx, period) });
    if (path[0] === "recon") return ok({ accounts: await R.reconciliation(ctx, period) });
    if (path[0] === "billing" && path[1] === "workbook") { const w = await R.billingWorkbook(ctx); return new NextResponse(w.buffer, { headers: { ...H, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${w.filename}"`, "X-Content-Type-Options": "nosniff" } }); }
    if (path[0] === "billing") return ok(await R.billingView(ctx));
    if (path[0] === "bank") return ok({ lines: await W.listBankLines() });
    return ok(await O.dashboard(ctx));
  } catch (e) { return err(e); }
}

export async function POST(req, { params }) {
  try {
    const path = (await params)?.path || []; const ctx = await O.opsContext(req); const b = await body(req); const [a, id, sub] = path;
    if (a === "receipts" && !id) return ok(await W.uploadReceipt(ctx, b));
    if (a === "receipts" && sub === "post") return ok(await W.postReceipt(ctx, id, b));
    if (a === "statements") return ok(await W.importStatement(ctx, b));
    if (a === "expenses" && sub === "paid") return ok(await R.recordPayment(ctx, id, b));
    if (a === "expenses" && sub === "attach") return ok(b.documentId ? await R.linkDocument(ctx, id, b.documentId) : await R.attachUpload(ctx, id, b));
    if (a === "recon") return ok(await R.saveReconciliation(ctx, b));
    if (a === "assistant") { const AS = await import("../../../../lib/opsPortal/assistant.js"); return ok(await AS.ask(ctx, b)); }
    if (a === "bank" && sub === "confirm") return ok(await W.confirmLine(ctx, id));
    if (a === "bank" && sub === "expense") return ok(await W.expenseFromLine(ctx, id, b));
    if (a === "report" && id === "send") return ok(await O.sendReport(ctx, b.period));
    if (a === "setup") return ok(await O.setup(ctx, b));
    if (a === "invite") return ok(await O.sendInvite(ctx, b, new URL(req.url).origin));
    if (a === "batches" && id && sub === "decide") {
      const C = await import("../../../../lib/salesPortal/commission.js");
      return ok(await C.decideBatch({ email: ctx.email, roles: ctx.role === "owner" ? ["prep", "finance"] : ["prep"], isOwner: ctx.isOwner }, id, b));
    }
    return NextResponse.json({ error: "Not found." }, { status: 404, headers: H });
  } catch (e) { return err(e); }
}
