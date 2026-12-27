// app/api/sales/[[...path]]/route.js -- Inaya Sales Partner Portal API (partners). Every call resolves the partner from
// the Inaya session; nothing a client sends can widen what it sees.
import { NextResponse } from "next/server";
import * as S from "../../../../lib/salesPortal/core.js";
import { partnerStatement } from "../../../../lib/salesPortal/commission.js";

export const dynamic = "force-dynamic";
const ok = (d) => NextResponse.json(d);
function err(e) { if (e instanceof S.SalesError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status }); console.error("sales api:", e); return NextResponse.json({ error: "Something went wrong." }, { status: 500 }); }
async function body(req) { try { return ((await req.json()) ?? {}); } catch { return {}; } }

export async function GET(req, { params }) {
  try {
    const path = (await params)?.path || []; const p = await S.partnerFromRequest(req);
    if (path[0] === "statement") return ok(await partnerStatement(p._id));
    await S.touchLogin(p);
    const policy = await S.currentPolicy();
    const [leads, opps, tasks, activities, support, materials, acks, announcements] = await Promise.all([S.myLeads(p), S.myOpps(p), S.myTasks(p), S.myActivities(p), S.mySupport(p), S.listMaterials({ audience: "am" }), S.myAcks(p), S.listAnnouncements(p)]);
    return ok({ partner: S.partnerView(p, true), checklist: p.checklist || [], policy: { rates: S.ratesFor(p, policy), policyRates: policy.rates, agreedRate: p.rateOverride ? { effectiveFrom: p.rateOverride.effectiveFrom } : null, protectionDays: policy.protectionDays, extensionDays: policy.extensionDays, monthlyMonths: policy.monthlyMonths, refundWindowDays: policy.refundWindowDays, version: policy.version }, stages: S.STAGES, taskTypes: S.TASK_TYPES, activityTypes: S.ACTIVITY_TYPES, leads, opps, tasks, activities, support, materials, acks, announcements });
  } catch (e) { return err(e); }
}

export async function POST(req, { params }) {
  try {
    const path = (await params)?.path || []; const p = await S.partnerFromRequest(req); const b = await body(req); const [a, id, sub] = path;
    if (a === "assistant") { const AS = await import("../../../../lib/salesPortal/assistant.js"); return ok(await AS.ask(p, b)); }
    if (a === "profile") return ok({ partner: await S.updateProfile(p, b) });
    if (a === "checklist") return ok({ checklist: await S.setChecklistItem(null, p, b.key, b.done !== false, b.note) });
    if (a === "ack") return ok(await S.acknowledge(p, b.materialId));
    if (a === "leads" && !id) return ok(await S.registerLead(p, b));
    if (a === "leads" && id) return ok({ lead: await S.updateMyLead(p, id, b) });
    if (a === "opps" && !id) return ok({ opp: await S.createOpp(p, b) });
    if (a === "opps" && id) return ok({ opp: await S.updateOpp(p.email, { partnerId: p._id }, id, b) });
    if (a === "tasks" && !id) return ok({ task: await S.createTask(p, b) });
    if (a === "tasks" && id) return ok({ task: await S.setTaskStatus(p, id, b.status) });
    if (a === "activities" && !id) return ok({ activity: await S.logActivity(p, b) });
    if (a === "activities" && id) return ok(await S.editActivity(p, id, b.summary));
    if (a === "support" && !id) return ok({ request: await S.createSupport(p, b) });
    if (a === "support" && id) return ok(await S.replySupport(p.email, { partnerId: p._id }, id, { text: b.text }));
    if (a === "announcements" && id && sub === "ack") return ok(await S.ackAnnouncement(p, id));
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  } catch (e) { return err(e); }
}
