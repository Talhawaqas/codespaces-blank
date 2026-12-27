// app/api/partners/[[...path]]/route.js -- Inaya Sales Partner Portal management API (/partners console).
// Access: membership of Inaya's own company. owner/admin = manager + finance; salesRole manager = manager;
// financeRole manager/controller = finance; a finance preparer = prep (review, prepare payout batches, record references).
// Approving commission or a payout batch is the OWNER's alone, never for a batch that pays the approver.
import { NextResponse } from "next/server";
import * as S from "../../../../lib/salesPortal/core.js";
import * as C from "../../../../lib/salesPortal/commission.js";
import * as A from "../../../../lib/salesPortal/affiliate.js";
import * as CS from "../../../../lib/salesPortal/success.js";
import * as PO from "../../../../lib/salesPortal/payout.js";
import { getOrgCollections } from "../../../../lib/orgs.js";

export const dynamic = "force-dynamic";
const ok = (d) => NextResponse.json(d);
function err(e) { if (e instanceof S.SalesError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status }); console.error("partners api:", e); return NextResponse.json({ error: "Something went wrong." }, { status: 500 }); }
async function body(req) { try { return ((await req.json()) ?? {}); } catch { return {}; } }

async function customers() {
  const { db, orgs } = await getOrgCollections();
  const lic = await db.collection("org_subscriptions").find({ licenseId: { $exists: true } }, { projection: { orgId: 1, planId: 1, billingCycle: 1, currency: 1, licenseStatus: 1 } }).limit(1000).toArray();
  const found = new Map((await orgs.find({ _id: { $in: lic.map((l) => l.orgId) } }, { projection: { name: 1, addOns: 1, extraUsers: 1 } }).toArray()).map((o) => [String(o._id), o]));
  return lic.map((l) => ({ orgId: String(l.orgId), name: found.get(String(l.orgId))?.name || "(unnamed)", plan: l.planId, csPackage: CS.packageFor(l.planId, found.get(String(l.orgId))), billing: l.billingCycle, currency: l.currency, status: l.licenseStatus }));
}

export async function GET(req) {
  try {
    const ctx = await S.managerFromRequest(req); const isMgr = ctx.roles.includes("manager");
    const out = { me: ctx, stages: S.STAGES, policy: await S.currentPolicy() };
    out.partners = await S.listPartners(ctx);
    if (isMgr) Object.assign(out, { leads: await S.allLeads(ctx), opps: await S.allOpps(ctx), support: await S.allSupport(ctx), materials: await S.listMaterials({ includeArchived: true }), announcements: await S.listAnnouncements(null), customers: await customers() });
    if (isMgr) Object.assign(out, { affiliates: await A.listAffiliates(ctx), affiliateQueue: await A.reviewQueue(ctx), affiliateProgramOn: A.affiliateOn() });
    if (isMgr) out.csms = await CS.listCsms(ctx);
    if (isMgr || ctx.roles.includes("prep")) out.csAccounts = await CS.allAccounts(ctx);
    if (ctx.roles.includes("prep")) { out.ledger = await C.allEntries(ctx); out.batches = await C.listBatches(ctx); out.opsLead = out.policy.opsLead ? { email: out.policy.opsLead.email, name: out.policy.opsLead.name } : null; }
    if (!ctx.isOwner && out.policy) out.policy = { ...out.policy, opsLead: out.policy.opsLead ? { name: out.policy.opsLead.name, email: out.policy.opsLead.email } : null };
    return ok(out);
  } catch (e) { return err(e); }
}

export async function POST(req, { params }) {
  try {
    const path = (await params)?.path || []; const ctx = await S.managerFromRequest(req); const b = await body(req); const [a, id, sub] = path;
    if (a === "success") {
      const [, x, y, z] = path;
      if (x === "csms") return ok({ csm: await CS.inviteCsm(ctx, b) });
      if (x === "accounts" && !y) return ok({ account: await CS.assignCustomer(ctx, b) });
      if (x === "accounts" && z === "second-half") return ok({ account: await CS.decideSecondHalf(ctx, y, b) });
      if (x === "accounts" && z === "approve") return ok({ account: await CS.approveFee(ctx, y, b) });
      if (x === "accounts" && z === "paid") return ok({ account: await CS.recordFeePaid(ctx, y, b) });
      if (x === "accounts" && z === "cancel") return ok({ account: await CS.cancelAccount(ctx, y, b) });
    }
    if (a === "affiliates" && sub === "review") return ok({ affiliate: await A.reviewAffiliate(ctx, id, b) });
    if (a === "referrals" && sub === "decide") return ok(await A.decideAttribution(ctx, id, b));
    if (a === "partners" && !id) return ok({ partner: await S.invitePartner(ctx, b) });
    if (a === "partners" && sub === "status") return ok({ partner: await S.setPartnerStatus(ctx, id, b) });
    if (a === "partners" && sub === "payout") return ok({ payout: await PO.setPayoutDetails(ctx, id, b) });
    if (a === "partners" && sub === "payout-reveal") return ok(await PO.revealPayoutAccount(ctx, id));
    if (a === "partners" && sub === "checklist") return ok({ checklist: await S.setChecklistItem(ctx, id, b.key, b.done !== false, b.note) });
    if (a === "partners" && sub === "rates") return ok({ rateOverride: await S.setPartnerRates(ctx, id, b) });
    if (a === "partners" && sub === "agreement") return ok({ agreement: await S.recordAgreement(ctx, id, b) });
    if (a === "leads" && sub === "review") return ok({ lead: await S.reviewLead(ctx, id, b) });
    if (a === "opps" && sub === "link") return ok({ opp: await S.linkCustomer(ctx, id, b) });
    if (a === "materials" && !id) return ok({ material: await S.saveMaterial(ctx, b) });
    if (a === "materials" && sub === "archive") return ok(await S.archiveMaterial(ctx, id));
    if (a === "announcements") return ok(await S.publishAnnouncement(ctx, b));
    if (a === "support" && id) { S.need(ctx, "manager"); return ok(await S.replySupport(ctx.email, {}, id, b)); }
    if (a === "policy") return ok({ policy: await S.savePolicy(ctx, b) });
    if (a === "commission" && id === "sync") { S.need(ctx, "prep"); return ok(await C.syncCommissions()); }
    if (a === "batches" && !id) return ok({ batch: await C.prepareBatch(ctx, b) });
    if (a === "batches" && sub === "decide") return ok(await C.decideBatch(ctx, id, b));
    if (a === "batches" && sub === "paid") return ok(await C.recordBatchPaid(ctx, id, b));
    if (a === "commission" && id === "approve") return ok(await C.approveEntries(ctx, b.ids));
    if (a === "commission" && id === "payout") return ok(await C.recordPayout(ctx, b));
    if (a === "commission" && sub === "adjust") return ok({ entry: await C.manualAdjustment(ctx, id, b) });
    if (a === "commission" && sub === "partial-refund") return ok({ entry: await C.partialRefund(ctx, id, b) });
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  } catch (e) { return err(e); }
}
