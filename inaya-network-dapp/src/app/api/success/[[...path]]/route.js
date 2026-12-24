// app/api/success/[[...path]]/route.js -- Inaya Customer Success portal API (/success). Every call resolves the Customer
// Success Manager from the Inaya session; they only ever see and change the customers assigned to them.
import { NextResponse } from "next/server";
import * as S from "../../../../lib/salesPortal/core.js";
import * as CS from "../../../../lib/salesPortal/success.js";

export const dynamic = "force-dynamic";
const ok = (d) => NextResponse.json(d);
function err(e) { if (e instanceof S.SalesError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status }); console.error("success api:", e); return NextResponse.json({ error: "Something went wrong." }, { status: 500 }); }
async function body(req) { try { return ((await req.json()) ?? {}); } catch { return {}; } }

export async function GET(req) {
  try {
    const p = await CS.csmFromRequest(req); await S.touchLogin(p);
    const [accounts, support, materials, acks, announcements] = await Promise.all([CS.myAccounts(p), S.mySupport(p), S.listMaterials({ audience: "csm" }), S.myAcks(p), S.listAnnouncements(p)]);
    return ok({ partner: S.partnerView(p, true), checklist: p.checklist || [], accounts, dashboard: CS.dashboardFrom(accounts), fees: CS.feeLines(accounts), rates: CS.FEES, trainings: CS.TRAININGS, goLiveDays: CS.GO_LIVE_DAYS, support, materials, acks, announcements });
  } catch (e) { return err(e); }
}

export async function POST(req, { params }) {
  try {
    const path = (await params)?.path || []; const p = await CS.csmFromRequest(req); const b = await body(req); const [a, id, sub] = path;
    if (a === "assistant") { const AS = await import("../../../../lib/salesPortal/successAssistant.js"); return ok(await AS.ask(p, b)); }
    if (a === "profile") return ok({ partner: await S.updateProfile(p, b) });
    if (a === "checklist") return ok({ checklist: await S.setChecklistItem(null, p, b.key, b.done !== false, b.note) });
    if (a === "ack") return ok(await S.acknowledge(p, b.materialId));
    if (a === "support" && !id) return ok({ request: await S.createSupport(p, { ...b, category: b.category || "Customer Success" }) });
    if (a === "support" && id) return ok(await S.replySupport(p.email, { partnerId: p._id }, id, { text: b.text }));
    if (a === "announcements" && id && sub === "ack") return ok(await S.ackAnnouncement(p, id));
    if (p.status !== "active") return NextResponse.json({ error: "Finish My Onboarding first; Inaya activates your account before you work with customers.", code: "NOT_ACTIVE" }, { status: 403 });
    if (a === "accounts" && id && sub === "step") return ok({ account: await CS.setStep(p, id, b) });
    if (a === "accounts" && id && sub === "golive") return ok({ account: await CS.confirmGoLive(p, id, b) });
    if (a === "accounts" && id && sub === "checkin") return ok({ account: await CS.recordCheckin(p, id, b) });
    if (a === "accounts" && id && sub === "risk") return ok({ account: await CS.setRisk(p, id, b) });
    if (a === "accounts" && id && sub === "note") return ok({ account: await CS.addNote(p, id, b) });
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  } catch (e) { return err(e); }
}
