// src/lib/salesPortal/success.js -- Inaya Customer Success portal (/success), owner request 20 Dec 2026.
// For Customer Success Managers (independent contractors, e.g. Svetoslav Simeonov, agreement of 20 Dec 2026):
// Inaya assigns a won customer; the CSM holds kickoff within 3 business days, sets up the workspace, imports data, runs
// 2/3/4 trainings (Professional/Business/Enterprise), confirms go-live (target 14 days from kickoff, 30 for Enterprise)
// and checks in during the first 60 days. Fee per customer: Elite $600 (up to 100 users) or $1,200 (more), Enterprise $250, Business $150, Professional $100, Starter
// none; half earned at go-live, half 60 days later if the customer is still active and paying (Inaya confirms).
// CSMs are sales-portal partners with type "csm" (same calendar_records collection, kinds "sp_partner"/"sp_cs_account",
// no new collection). A CSM sees only the accounts assigned to them; every read filters by the session's partner.
// Fee approval is the owner's alone; the finance preparer records the payment reference after approval.
import { ObjectId } from "mongodb";
import { normalizeEmail, isValidEmail } from "../orgs.js";
import { clean, nowIso } from "../commerce/store.js";
import { col, homeOrgId, fail, audit, need, partnerFromRequest, partnerView } from "./core.js";
import { ELITE } from "../regionalPricing.js";
import { payoutSummary } from "./payout.js";

export const KIND = "sp_cs_account";
export const PARTNER = "sp_partner";
export const FEES = { elite_large: 1200, elite: 600, enterprise: 250, business: 150, professional: 100, starter: 0 };
/** Pure: the fee line for a customer's plan: Elite is Enterprise with the Elite part, and pays more above 100 users. */
export const packageFor = (planId, org) => (planId === "enterprise" && org?.addOns?.elite === true ? (ELITE.users + (org.extraUsers || 0) >= ELITE.largeSetupFrom ? "elite_large" : "elite") : planId in FEES ? planId : null);
export const TRAININGS = { elite_large: 4, elite: 4, enterprise: 4, business: 3, professional: 2, starter: 1 };
export const GO_LIVE_DAYS = { elite_large: 30, elite: 30, enterprise: 30, business: 14, professional: 14, starter: 14 };
export const KICKOFF_BUSINESS_DAYS = 3;
export const SECOND_HALF_DAYS = 60;
const DAY = 864e5;
export const CSM_CHECKLIST = [
  ["profile", "Profile, contact details and time zone", "partner"],
  ["agreement_signed", "Signed contractor agreement received and recorded", "management"],
  ["payment_details", "Payment method agreed (USD or PKR) and details received", "management"],
  ["mfa", "Two-step sign-in (MFA) turned on for the Inaya account", "partner"],
  ["conduct_ack", "Conduct, data-protection and confidentiality rules read", "partner"],
  ["product_training", "Business OS walkthrough with Inaya completed", "partner"],
  ["demo_practice", "Practised setup and imports in a demo company", "partner"],
  ["training_plan", "Standard training-session plan prepared", "partner"],
  ["activation", "Inaya approval to take customers", "management"],
];

const oid = (v) => (v instanceof ObjectId ? v : ObjectId.isValid(String(v)) ? new ObjectId(String(v)) : fail(400, "Invalid id.", "BAD_ID"));
const sid = (v) => (v ? String(v) : null);
const t = (v, n = 200) => clean(v, n) || "";
const scope = () => ({ orgId: oid(homeOrgId()) });
const iso = (ms) => new Date(ms).toISOString();

/** Add business days (Mon-Fri) to a time; weekends are skipped. */
export function addBusinessDays(ms, n) { let d = new Date(ms); let left = n; while (left > 0) { d = new Date(d.getTime() + DAY); const w = d.getUTCDay(); if (w !== 0 && w !== 6) left--; } return d.getTime(); }

export function stepsFor(pkg) {
  const S = [["kickoff", "Kickoff call with the customer and their Account Manager"], ["workspace_setup", "Workspace set up: users and roles, branches, warehouses, taxes, modules"], ["data_import", "Data imported: products, customers, suppliers, staff, opening balances"]];
  if (["enterprise", "elite", "elite_large"].includes(pkg)) S.push(["migration", "Move from the customer's old system supported"]);
  for (let i = 1; i <= (TRAININGS[pkg] || 2); i++) S.push([`training_${i}`, `Training session ${i}`]);
  return S.map(([key, label]) => ({ key, label, done: false, doneAt: null, note: null }));
}

/** Deadlines and fee position of an account, from its dates. Pure: used by views, the dashboard and tests. */
export function schedule(a, now = Date.now()) {
  const assigned = Date.parse(a.assignedAt); const kickoffStep = (a.steps || []).find((s) => s.key === "kickoff");
  const kickoffDue = addBusinessDays(assigned, KICKOFF_BUSINESS_DAYS);
  const kickoffAt = kickoffStep?.done && kickoffStep.doneAt ? Date.parse(kickoffStep.doneAt) : null;
  const goLiveTarget = (kickoffAt || kickoffDue) + (GO_LIVE_DAYS[a.package] || 14) * DAY;
  const live = a.goLiveAt ? Date.parse(a.goLiveAt) : null;
  const due = [];
  if (["assigned", "in_progress"].includes(a.status)) {
    if (!kickoffAt) due.push({ key: "kickoff", label: "Kickoff call", date: iso(kickoffDue), overdue: now > kickoffDue });
    due.push({ key: "go_live", label: "Target go-live", date: iso(goLiveTarget), overdue: now > goLiveTarget });
  }
  if (a.status === "live" && live) {
    for (const d of [30, 60]) { const k = `checkin_${d}`; if (!(a.checkins || {})[k]) due.push({ key: k, label: `Day-${d} check-in`, date: iso(live + d * DAY), overdue: now > live + d * DAY }); }
  }
  return { kickoffDue: iso(kickoffDue), kickoffAt: kickoffAt ? iso(kickoffAt) : null, goLiveTarget: iso(goLiveTarget), secondHalfDue: live ? iso(live + SECOND_HALF_DAYS * DAY) : null, due };
}

export const accountView = (a, forManager = false) => ({
  id: sid(a._id), partnerId: sid(a.partnerId), customerName: a.customerName, customerOrgId: sid(a.customerOrgId), package: a.package, billing: a.billing || null,
  amName: a.amName || null, contactName: a.contactName || null, contactEmail: a.contactEmail || null, contactPhone: a.contactPhone || null, timeZone: a.timeZone || null,
  meetingTool: a.meetingTool || null, handoverNotes: a.handoverNotes || "", status: a.status, assignedAt: a.assignedAt, goLiveAt: a.goLiveAt || null,
  steps: a.steps || [], checkins: a.checkins || {}, risk: a.risk || null, notes: (a.notes || []).slice(-50), fee: a.fee, ...schedule(a),
  ...(forManager ? { assignedBy: a.assignedBy, cancelled: a.cancelled || null } : {}),
});

// ---------------------------------------------------------------- CSM identity and onboarding
export async function inviteCsm(ctx, { name, email }) {
  need(ctx, "manager"); const e = normalizeEmail(email); if (!e || !isValidEmail(e)) fail(400, "Enter a valid email.", "BAD_EMAIL");
  const c = await col(); if (await c.findOne({ ...scope(), kind: PARTNER, email: e })) fail(409, "This email already has a partner account.", "EXISTS");
  const doc = { ...scope(), kind: PARTNER, type: "csm", email: e, name: t(name, 120) || e, status: "invited", createdAt: nowIso(), createdBy: ctx.email, checklist: CSM_CHECKLIST.map(([key, label, by]) => ({ key, label, by, done: false })) };
  const r = await c.insertOne(doc); await audit(ctx.email, "CS_MANAGER_INVITED", r.insertedId, { email: e });
  try { const { sendSuccessEmail } = await import("./mail.js"); await sendSuccessEmail("invite", { to: e, name: doc.name }); } catch (err) { console.error("csm invite email failed:", err.message); }
  return partnerView({ ...doc, _id: r.insertedId }, true);
}
export const csmFromRequest = (req) => partnerFromRequest(req, { type: "csm" });
export async function isSignInCsm(email) { const c = await col(); const p = await c.findOne({ ...scope(), kind: PARTNER, type: "csm", email: normalizeEmail(email) }); return !!p && !["suspended", "offboarded"].includes(p.status); }
export async function listCsms(ctx) {
  need(ctx, "manager"); const c = await col();
  return (await c.find({ ...scope(), kind: PARTNER, type: "csm" }).sort({ createdAt: -1 }).toArray()).map((p) => ({ ...partnerView(p, true), payout: payoutSummary(p), checklist: p.checklist || [], checklistDone: (p.checklist || []).filter((x) => x.done).length, checklistTotal: (p.checklist || []).length }));
}

// ---------------------------------------------------------------- accounts (assignment by Inaya)
export async function assignCustomer(ctx, input) {
  need(ctx, "manager"); const c = await col();
  const p = await c.findOne({ ...scope(), kind: PARTNER, type: "csm", _id: oid(input.partnerId) }); if (!p) fail(404, "Customer Success Manager not found.", "NOT_FOUND");
  if (p.status !== "active") fail(409, "Activate this Customer Success Manager before assigning customers.", "NOT_ACTIVE");
  const pkg = String(input.package || "").toLowerCase(); if (!(pkg in FEES)) fail(400, "Choose the package: Starter, Professional, Business, Enterprise or Elite.", "PACKAGE");
  const customerName = t(input.customerName, 160); if (!customerName) fail(400, "Add the customer's company name.", "CUSTOMER");
  const email = input.contactEmail ? normalizeEmail(input.contactEmail) : null; if (email && !isValidEmail(email)) fail(400, "Contact email is not valid.", "BAD_EMAIL");
  const amount = FEES[pkg];
  const doc = { ...scope(), kind: KIND, partnerId: p._id, customerName, customerOrgId: input.customerOrgId && ObjectId.isValid(String(input.customerOrgId)) ? new ObjectId(String(input.customerOrgId)) : null,
    package: pkg, billing: ["annual", "monthly"].includes(input.billing) ? input.billing : null, amName: t(input.amName, 120) || null, contactName: t(input.contactName, 120) || null, contactEmail: email,
    contactPhone: t(input.contactPhone, 40) || null, timeZone: t(input.timeZone, 60) || null, meetingTool: ["google_meet", "zoom"].includes(input.meetingTool) ? input.meetingTool : null, handoverNotes: t(input.handoverNotes, 4000),
    status: "assigned", assignedAt: nowIso(), assignedBy: ctx.email, steps: stepsFor(pkg), checkins: {}, notes: [],
    fee: { currency: "USD", total: amount, first: { amount: amount / 2, status: amount ? "not_earned" : "none" }, second: { amount: amount / 2, status: amount ? "not_earned" : "none" } } };
  const r = await c.insertOne(doc); await audit(ctx.email, "CS_ACCOUNT_ASSIGNED", r.insertedId, { partnerId: String(p._id), package: pkg });
  try { const { sendSuccessEmail } = await import("./mail.js"); await sendSuccessEmail("assigned", { to: p.email, name: p.name }); } catch (err) { console.error("csm assigned email failed:", err.message); }
  return accountView({ ...doc, _id: r.insertedId }, true);
}

async function ownAccount(p, id) { const c = await col(); const a = await c.findOne({ ...scope(), kind: KIND, _id: oid(id), partnerId: p._id }); if (!a) fail(404, "Customer not found.", "NOT_FOUND"); return a; }
export async function myAccounts(p) { const c = await col(); return (await c.find({ ...scope(), kind: KIND, partnerId: p._id }).sort({ assignedAt: -1 }).limit(500).toArray()).map((a) => accountView(a)); }
export async function allAccounts(ctx) { if (!ctx.roles.includes("manager")) need(ctx, "prep"); const c = await col(); return (await c.find({ ...scope(), kind: KIND }).sort({ assignedAt: -1 }).limit(2000).toArray()).map((a) => accountView(a, true)); }

/** The CSM ticks a step (kickoff, setup, import, migration, trainings). Go-live and check-ins have their own actions. */
export async function setStep(p, id, { key, done = true, note }) {
  const a = await ownAccount(p, id); if (["cancelled", "completed"].includes(a.status)) fail(409, "This customer is closed.", "CLOSED");
  if (a.goLiveAt && key !== "migration" && !String(key).startsWith("training_")) fail(409, "Go-live is confirmed; setup steps can't be changed.", "LIVE");
  if (!(a.steps || []).some((s) => s.key === key)) fail(404, "Step not found.", "NOT_FOUND");
  const steps = a.steps.map((s) => (s.key === key ? { ...s, done: !!done, doneAt: done ? nowIso() : null, note: t(note, 500) || s.note || null } : s));
  const status = a.status === "assigned" ? "in_progress" : a.status;
  const c = await col(); await c.updateOne({ _id: a._id }, { $set: { steps, status, updatedAt: nowIso() } }); await audit(p.email, "CS_STEP", a._id, { key, done: !!done });
  return accountView({ ...a, steps, status });
}

/** Go-live: every setup step and training done. Earns the first half of the fee; the second half falls due 60 days later. */
export async function confirmGoLive(p, id, { date } = {}) {
  const a = await ownAccount(p, id); if (a.goLiveAt) fail(409, "Go-live is already confirmed.", "ALREADY_LIVE"); if (a.status === "cancelled") fail(409, "This customer is closed.", "CLOSED");
  const open = (a.steps || []).filter((s) => !s.done); if (open.length) fail(409, `Finish these first: ${open.map((s) => s.label).join("; ")}.`, "STEPS_OPEN");
  const when = date ? new Date(date) : new Date(); if (isNaN(when) || when.getTime() > Date.now() + DAY) fail(400, "Go-live date can't be in the future.", "BAD_DATE");
  const fee = { ...a.fee, first: a.fee.first.status === "not_earned" ? { ...a.fee.first, status: "earned", earnedAt: when.toISOString() } : a.fee.first, second: { ...a.fee.second, dueAt: iso(when.getTime() + SECOND_HALF_DAYS * DAY) } };
  const c = await col(); await c.updateOne({ _id: a._id }, { $set: { status: "live", goLiveAt: when.toISOString(), fee, updatedAt: nowIso() } }); await audit(p.email, "CS_GO_LIVE", a._id, {});
  return accountView({ ...a, status: "live", goLiveAt: when.toISOString(), fee });
}

export async function recordCheckin(p, id, { day, note }) {
  const a = await ownAccount(p, id); if (!a.goLiveAt) fail(409, "Check-ins start after go-live.", "NOT_LIVE");
  const k = `checkin_${Number(day)}`; if (!["checkin_30", "checkin_60"].includes(k)) fail(400, "Choose the day-30 or day-60 check-in.", "DAY");
  const summary = t(note, 2000); if (!summary) fail(400, "Write a short summary of the check-in.", "NOTE");
  const checkins = { ...(a.checkins || {}), [k]: { at: nowIso(), note: summary } };
  const c = await col(); await c.updateOne({ _id: a._id }, { $set: { checkins, updatedAt: nowIso() } }); await audit(p.email, "CS_CHECKIN", a._id, { day: Number(day) });
  return accountView({ ...a, checkins });
}

/** "At risk of cancelling": the agreement asks the CSM to tell Inaya early. Raising it emails nothing sensitive. */
export async function setRisk(p, id, { atRisk, note }) {
  const a = await ownAccount(p, id); const risk = atRisk ? { at: nowIso(), note: t(note, 1000) } : null; if (atRisk && !risk.note) fail(400, "Say why the customer is at risk.", "NOTE");
  const c = await col(); await c.updateOne({ _id: a._id }, { $set: { risk, updatedAt: nowIso() } }); await audit(p.email, atRisk ? "CS_RISK_RAISED" : "CS_RISK_CLEARED", a._id, {});
  return accountView({ ...a, risk });
}
export async function addNote(p, id, { text }) {
  const a = await ownAccount(p, id); const n = t(text, 2000); if (!n) fail(400, "Write a note.", "NOTE");
  const note = { at: nowIso(), by: p.email, text: n }; const c = await col(); await c.updateOne({ _id: a._id }, { $push: { notes: note } });
  return accountView({ ...a, notes: [...(a.notes || []), note] });
}

// ---------------------------------------------------------------- fees (management)
async function accountById(id) { const c = await col(); const a = await c.findOne({ ...scope(), kind: KIND, _id: oid(id) }); if (!a) fail(404, "Account not found.", "NOT_FOUND"); return a; }
async function saveFee(a, fee, actor, action, meta) { const c = await col(); await c.updateOne({ _id: a._id }, { $set: { fee, updatedAt: nowIso() } }); await audit(actor, action, a._id, meta); return accountView({ ...a, fee }, true); }

/** Day 60 reached: Inaya confirms whether the customer is still active and paying (earns the second half) or not (forfeit). */
export async function decideSecondHalf(ctx, id, { stillPaying, note }) {
  need(ctx, "manager"); const a = await accountById(id); const s = a.fee.second;
  if (s.status !== "not_earned") fail(409, "The second half is already decided.", "DECIDED");
  if (!s.dueAt || Date.now() < Date.parse(s.dueAt)) fail(409, "The second half can be decided 60 days after go-live.", "NOT_DUE");
  const fee = { ...a.fee, second: { ...s, status: stillPaying ? "earned" : "forfeited", earnedAt: stillPaying ? nowIso() : null, decidedBy: ctx.email, decisionNote: t(note, 500) || null } };
  if (a.status === "live") { const c = await col(); await c.updateOne({ _id: a._id }, { $set: { status: "completed" } }); a.status = "completed"; }
  return saveFee(a, fee, ctx.email, "CS_FEE_SECOND_HALF", { stillPaying: !!stillPaying });
}
export async function approveFee(ctx, id, { half }) {
  need(ctx, "owner"); const a = await accountById(id); if (!["first", "second"].includes(half)) fail(400, "Choose the first or second half.", "HALF");
  const h = a.fee[half]; if (h.status !== "earned") fail(409, "Only an earned fee can be approved.", "NOT_EARNED");
  return saveFee(a, { ...a.fee, [half]: { ...h, status: "approved", approvedAt: nowIso(), approvedBy: ctx.email } }, ctx.email, "CS_FEE_APPROVED", { half });
}
export async function recordFeePaid(ctx, id, { half, reference, paidAt, currency }) {
  need(ctx, "prep"); const a = await accountById(id); if (!["first", "second"].includes(half)) fail(400, "Choose the first or second half.", "HALF");
  const h = a.fee[half]; if (h.status !== "approved") fail(409, "The owner approves a fee before it is paid.", "NOT_APPROVED");
  const ref = t(reference, 120); if (!ref) fail(400, "Enter the transfer reference.", "REFERENCE");
  const when = paidAt ? new Date(paidAt) : new Date(); if (isNaN(when)) fail(400, "Invalid date.", "BAD_DATE");
  return saveFee(a, { ...a.fee, [half]: { ...h, status: "paid", paidAt: when.toISOString(), reference: ref, paidCurrency: ["USD", "PKR"].includes(currency) ? currency : "USD", recordedBy: ctx.email } }, ctx.email, "CS_FEE_PAID", { half });
}
/** Customer left or Inaya took the customer back before go-live: no fee. After go-live the earned half stays. */
export async function cancelAccount(ctx, id, { reason }) {
  need(ctx, "manager"); const a = await accountById(id); const why = t(reason, 500); if (!why) fail(400, "Give a reason.", "REASON"); if (a.status === "cancelled") fail(409, "Already closed.", "CLOSED");
  const fee = { ...a.fee, first: a.fee.first.status === "not_earned" ? { ...a.fee.first, status: "none" } : a.fee.first, second: a.fee.second.status === "not_earned" && !a.goLiveAt ? { ...a.fee.second, status: "none" } : a.fee.second };
  const c = await col(); await c.updateOne({ _id: a._id }, { $set: { status: "cancelled", cancelled: { at: nowIso(), by: ctx.email, reason: why }, fee } }); await audit(ctx.email, "CS_ACCOUNT_CANCELLED", a._id, {});
  return accountView({ ...a, status: "cancelled", fee }, true);
}

/** Fee lines for a statement: every half earned (or paid) in a month (YYYY-MM). */
export function feeLines(accounts, month) {
  const out = [];
  for (const a of accounts) for (const half of ["first", "second"]) { const h = a.fee?.[half]; if (!h || !h.earnedAt || !["earned", "approved", "paid"].includes(h.status)) continue; if (month && !h.earnedAt.startsWith(month)) continue; out.push({ accountId: a.id, customerName: a.customerName, package: a.package, half, amount: h.amount, status: h.status, earnedAt: h.earnedAt, paidAt: h.paidAt || null, reference: h.reference || null }); }
  return out.sort((x, y) => x.earnedAt.localeCompare(y.earnedAt));
}

/** The CSM's home: to-dos sorted by date, counts and fee totals. */
export function dashboardFrom(accounts, now = Date.now()) {
  const todo = []; for (const a of accounts) for (const d of a.due || []) todo.push({ accountId: a.id, customerName: a.customerName, ...d });
  for (const a of accounts) if (a.risk) todo.push({ accountId: a.id, customerName: a.customerName, key: "risk", label: "At risk: tell Inaya what's happening", date: a.risk.at, overdue: false });
  todo.sort((x, y) => x.date.localeCompare(y.date));
  const sum = (st) => accounts.reduce((n, a) => n + ["first", "second"].reduce((m, h) => m + (st.includes(a.fee?.[h]?.status) ? a.fee[h].amount : 0), 0), 0);
  return { todo, counts: { active: accounts.filter((a) => ["assigned", "in_progress"].includes(a.status)).length, live: accounts.filter((a) => a.status === "live").length, overdue: todo.filter((x) => x.overdue).length, atRisk: accounts.filter((a) => a.risk).length },
    fees: { earnedUnpaid: sum(["earned", "approved"]), paid: sum(["paid"]), pending: sum(["not_earned"]) } };
}
