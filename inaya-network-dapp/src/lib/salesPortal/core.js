// src/lib/salesPortal/core.js -- Inaya Sales Partner Portal (SOW 30 Nov 2026).
// Partners (independent Account Managers) work in /sales; Inaya management works in /partners. Identity is Inaya's own
// magic-link session (orgs.js); partners get NO org membership, so no Business OS access. Management access comes from
// membership of Inaya's own company (owner/admin = manager, financeRole manager/controller = finance, salesRole manager).
// All records live in calendar_records under kind "sp_*", scoped to the home company id, and every partner-owned record
// carries partnerId; partner reads always filter by the partner resolved from the session (never from the client).
import { ObjectId } from "mongodb";
import { getOrgCollections, getRawSessionToken, getSession, getMembership, normalizeEmail, isValidEmail, toObjectId } from "../orgs.js";
import { ccol, clean, nowIso } from "../commerce/store.js";
import { logOrgActivity } from "../org-activity-log.js";
import { payoutSummary } from "./payout.js";

export const homeOrgId = () => process.env.SALES_HOME_ORG_ID || "6a77f7e863e4b60eafb658b3";
export const K = { partner: "sp_partner", onboard: "sp_onboard", material: "sp_material", ack: "sp_ack", lead: "sp_lead", opp: "sp_opp", task: "sp_task", activity: "sp_activity", support: "sp_support", announce: "sp_announce", policy: "sp_policy", ledger: "sp_ledger", payout: "sp_payout" };
export const PARTNER_STATUS = ["invited", "onboarding", "active", "suspended", "offboarded"];
export const LEAD_STATUS = ["submitted", "under_review", "duplicate_review", "clarification", "approved", "rejected", "expired", "converted", "closed_lost"];
export const STAGES = [["new", "New lead"], ["contacted", "Contacted"], ["discovery_scheduled", "Discovery scheduled"], ["discovery_done", "Discovery completed"], ["demo_scheduled", "Demo scheduled"], ["demo_done", "Demo completed"], ["proposal_sent", "Proposal sent"], ["negotiation", "Negotiation"], ["won", "Won"], ["lost", "Lost"], ["disqualified", "Disqualified"]];
export const TASK_TYPES = ["call", "email", "demo", "follow_up", "proposal", "meeting", "other"];
export const ACTIVITY_TYPES = ["call", "email", "meeting", "demo", "proposal", "follow_up", "note"];
export const RATE_PACKAGES = ["business", "enterprise", "elite"]; // rates can be set for these; Elite is enterprise + its `elite` part
export const PACKAGES = ["business", "enterprise"]; // commissionable (agreement Schedule A); Starter/Professional are not
export const DEFAULT_CHECKLIST = [
  ["profile", "Personal and professional profile, contact details and time zone", "partner"],
  ["agreement_issued", "Contractor agreement issued", "management"],
  ["agreement_signed", "Signed agreement received and recorded", "management"],
  ["commission_ack", "Commission plan acknowledged", "partner"],
  ["conduct_ack", "Sales conduct rules acknowledged", "partner"],
  ["lead_policy_ack", "Lead registration policy acknowledged", "partner"],
  ["product_training", "Product training completed", "partner"],
  ["pricing_training", "Pricing and packages training completed", "partner"],
  ["demo_training", "Demo and presentation training completed", "partner"],
  ["channels", "Approved communication channels explained", "management"],
  ["activation", "Founder/management approval to activate", "management"],
];
const FREE_MAIL = new Set(["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com", "aol.com", "proton.me", "protonmail.com", "live.com", "msn.com", "ymail.com", "gmx.com", "mail.com"]);
const DAY = 86400000;

export class SalesError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
export const fail = (status, message, code) => { throw new SalesError(status, message, code); };
const oid = (v) => (v instanceof ObjectId ? v : ObjectId.isValid(String(v)) ? new ObjectId(String(v)) : fail(400, "Invalid id.", "BAD_ID"));
const sid = (v) => (v ? String(v) : null);
const t = (v, n = 200) => clean(v, n) || "";
export async function col() { return ccol(); }
const scope = () => ({ orgId: oid(homeOrgId()) });

export async function audit(actor, action, recordId, metadata = {}) {
  await logOrgActivity({ orgId: oid(homeOrgId()), recordType: "SALES_PORTAL", recordId: recordId ? oid(String(recordId)) : null, actorEmail: actor, action, metadata }).catch(() => {});
}

// ---------------------------------------------------------------- identity
async function sessionEmail(req) { const s = await getSession(getRawSessionToken(req)); return s ? normalizeEmail(s.email) : null; }

/** Partner context from the session. Suspended/offboarded partners are refused on every call. */
export async function partnerFromRequest(req, { type = "am" } = {}) {
  const email = await sessionEmail(req); if (!email) fail(401, "Please sign in.", "NO_SESSION");
  const c = await col(); const p = await c.findOne({ ...scope(), kind: K.partner, email });
  // Account Managers (type "am", the default) and affiliates (type "affiliate") never use each other's portal.
  if (!p || (p.type || "am") !== type) fail(403, type === "affiliate" ? "This email is not an approved Inaya affiliate." : type === "csm" ? "This email is not on Inaya's Customer Success team." : "This email is not an Inaya sales partner.", "NOT_PARTNER");
  if (["applied", "rejected"].includes(p.status)) fail(403, "Your application has not been approved.", "NOT_APPROVED");
  if (["suspended", "offboarded"].includes(p.status)) fail(403, "Your sales partner access is not active. Contact Inaya.", "PARTNER_INACTIVE");
  return p;
}

/** Management context: membership of Inaya's own company. */
export async function managerFromRequest(req) {
  const email = await sessionEmail(req); if (!email) fail(401, "Please sign in.", "NO_SESSION");
  const m = await getMembership(homeOrgId(), email);
  const roles = new Set();
  if (m && ["owner", "admin"].includes(m.role)) { roles.add("manager"); roles.add("finance"); }
  if (m?.salesRole === "manager") roles.add("manager");
  if (m && ["manager", "controller"].includes(m.financeRole)) roles.add("finance");
  // Finance preparer (Finance & Sales Operations Lead): reviews the ledger, prepares payout batches, records payment
  // references. Approval of commission and payouts is the owner's alone (Team Member Agreement clause 3).
  if (m && m.financePreparer === true && ["staff", "manager", "controller"].includes(m.financeRole)) roles.add("prep");
  if (roles.has("finance")) roles.add("prep");
  if (!roles.size) fail(403, "Only Inaya management can open the partner console.", "NOT_MANAGER");
  return { email, roles: [...roles], isOwner: m.role === "owner" };
}
const NEED_MSG = { finance: "Only finance can do this.", prep: "Only finance can do this.", owner: "Only the owner can approve this.", manager: "Only sales management can do this." };
export const need = (ctx, role) => { const ok = role === "owner" ? ctx.isOwner : ctx.roles.includes(role); if (!ok) fail(403, NEED_MSG[role] || "Not allowed.", "FORBIDDEN"); };

/** Used by /api/orgs/login/request: an active sales partner may receive a sign-in link. */
export async function isSignInPartner(email) {
  const c = await col(); const p = await c.findOne({ ...scope(), kind: K.partner, email: normalizeEmail(email) });
  return !!p && (p.type || "am") === "am" && !["suspended", "offboarded"].includes(p.status);
}

// ---------------------------------------------------------------- partners (management)
export const partnerView = (p, full = false) => ({ id: sid(p._id), name: p.name, email: p.email, status: p.status, timeZone: p.timeZone || null, country: p.country || null, phone: full ? p.phone || null : undefined, title: p.title || null, activatedAt: p.activatedAt || null, lastLoginAt: p.lastLoginAt || null, createdAt: p.createdAt, termination: full ? p.termination || null : undefined, agreement: full ? p.agreement || null : undefined, rateOverride: p.rateOverride || null });

export async function invitePartner(ctx, { name, email }) {
  need(ctx, "manager"); const e = normalizeEmail(email);
  if (!e || !isValidEmail(e)) fail(400, "Enter a valid email.", "BAD_EMAIL");
  const c = await col(); if (await c.findOne({ ...scope(), kind: K.partner, email: e })) fail(409, "This person is already a partner.", "EXISTS");
  const doc = { ...scope(), kind: K.partner, email: e, name: t(name, 120) || e, status: "invited", createdAt: nowIso(), createdBy: ctx.email, checklist: DEFAULT_CHECKLIST.map(([key, label, by]) => ({ key, label, by, done: false })) };
  const r = await c.insertOne(doc); await audit(ctx.email, "SALES_PARTNER_INVITED", r.insertedId, { email: e });
  try { const { sendSalesInviteEmail } = await import("./mail.js"); await sendSalesInviteEmail({ to: e, name: doc.name }); } catch (err) { console.error("sales invite email failed:", err.message); }
  return partnerView({ ...doc, _id: r.insertedId }, true);
}
export async function listPartners(ctx) { const c = await col(); return (await c.find({ ...scope(), kind: K.partner, type: { $nin: ["affiliate", "csm"] } }).sort({ createdAt: -1 }).toArray()).map((p) => ({ ...partnerView(p, true), payout: payoutSummary(p), checklist: p.checklist || [], checklistDone: (p.checklist || []).filter((x) => x.done).length, checklistTotal: (p.checklist || []).length })); }

async function partnerById(id) { const c = await col(); const p = await c.findOne({ ...scope(), kind: K.partner, _id: oid(id) }); if (!p) fail(404, "Partner not found.", "NOT_FOUND"); return p; }

/** Lifecycle: activate (all checklist items done), suspend (revokes sessions), reinstate, offboard (records termination). */
export async function setPartnerStatus(ctx, id, { action, reason, endDate, terminationType }) {
  need(ctx, "manager"); const p = await partnerById(id); const c = await col(); const why = t(reason, 500);
  if (p.type === "affiliate") fail(409, "Manage affiliates from the Affiliates tab.", "AFFILIATE");
  const set = { updatedAt: nowIso(), updatedBy: ctx.email };
  if (action === "activate") {
    const open = (p.checklist || []).filter((x) => !x.done && x.key !== "activation"); if (open.length) fail(409, `Onboarding is not complete: ${open.map((x) => x.label).join("; ")}.`, "ONBOARDING_OPEN");
    if (!["onboarding", "invited", "suspended"].includes(p.status)) fail(409, `A ${p.status} partner can't be activated.`, "BAD_STATE");
    Object.assign(set, { status: "active", activatedAt: p.activatedAt || nowIso(), activatedBy: ctx.email, checklist: (p.checklist || []).map((x) => (x.key === "activation" ? { ...x, done: true, doneAt: nowIso(), doneBy: ctx.email } : x)) });
  } else if (action === "suspend") { if (!why) fail(400, "Give a reason.", "REASON"); Object.assign(set, { status: "suspended", suspendedAt: nowIso(), suspendReason: why }); }
  else if (action === "offboard") {
    if (!["without_cause", "for_cause", "resigned"].includes(terminationType)) fail(400, "Choose how the engagement ended: Inaya without cause, Inaya for cause, or the partner resigned.", "TERMINATION_TYPE");
    if (!why) fail(400, "Give a reason.", "REASON");
    const end = endDate ? new Date(endDate) : new Date(); if (isNaN(end)) fail(400, "Invalid end date.", "BAD_DATE");
    Object.assign(set, { status: "offboarded", termination: { type: terminationType, endDate: end.toISOString(), reason: why, recordedBy: ctx.email, recordedAt: nowIso() } });
  } else fail(400, "Unknown action.", "BAD_ACTION");
  await c.updateOne({ _id: p._id }, { $set: set });
  if (["suspend", "offboard"].includes(action)) { const { sessions } = await getOrgCollections(); await sessions.deleteMany({ email: p.email }); }
  await audit(ctx.email, `SALES_PARTNER_${action.toUpperCase()}`, p._id, { reason: why || null, terminationType: terminationType || null });
  return partnerView({ ...p, ...set }, true);
}

export async function setChecklistItem(ctx, partner, key, done, note) {
  const p = ctx ? await partnerById(partner) : partner;
  const item = (p.checklist || []).find((x) => x.key === key); if (!item) fail(404, "Checklist item not found.", "NOT_FOUND");
  if (key === "activation") fail(400, "Activation is done with the Activate action.", "USE_ACTIVATE");
  if (ctx) need(ctx, "manager"); else if (item.by !== "partner") fail(403, "Inaya management completes this step.", "MANAGEMENT_STEP");
  const actor = ctx ? ctx.email : p.email;
  const checklist = p.checklist.map((x) => (x.key === key ? { ...x, done: !!done, doneAt: done ? nowIso() : null, doneBy: done ? actor : null, note: t(note, 300) || x.note || null } : x));
  const c = await col(); const status = p.status === "invited" ? "onboarding" : p.status;
  await c.updateOne({ _id: p._id }, { $set: { checklist, status } }); await audit(actor, "SALES_ONBOARDING_ITEM", p._id, { key, done: !!done });
  return checklist;
}
export async function recordAgreement(ctx, id, { signedAt, reference, documentUrl }) {
  need(ctx, "manager"); const p = await partnerById(id); const c = await col();
  const agreement = { signedAt: signedAt ? new Date(signedAt).toISOString() : nowIso(), reference: t(reference, 200) || null, documentUrl: /^https:\/\//.test(String(documentUrl || "")) ? String(documentUrl).slice(0, 500) : null, recordedBy: ctx.email, recordedAt: nowIso() };
  await c.updateOne({ _id: p._id }, { $set: { agreement } }); await setChecklistItem(ctx, String(p._id), "agreement_signed", true, "Recorded by management");
  await audit(ctx.email, "SALES_AGREEMENT_RECORDED", p._id, { reference: agreement.reference }); return agreement;
}

/** An agreed rate for ONE partner that replaces the policy rate (founder decision 27 Dec 2026, for a rate promised
 *  before the policy changed). Owner only; shown to the partner in their own portal so their numbers match their offer. */
export async function setPartnerRates(ctx, id, { rates, reason, effectiveFrom, clear }) {
  if (!ctx.isOwner) fail(403, "Only the owner can agree a different commission rate.", "OWNER_ONLY");
  const p = await partnerById(id); const c = await col();
  if (p.type === "affiliate") fail(409, "Affiliate rates come from the affiliate terms.", "AFFILIATE");
  if (clear) {
    await c.updateOne({ _id: p._id }, { $unset: { rateOverride: "" } });
    await audit(ctx.email, "SALES_PARTNER_RATE_CLEARED", p._id, {}); return null;
  }
  const why = t(reason, 500); if (!why) fail(400, "Give the reason for the agreed rate.", "REASON");
  const out = {};
  for (const [pk, r] of Object.entries(rates || {})) {
    if (!RATE_PACKAGES.includes(pk)) fail(400, "Rates can be set for Business, Enterprise and Elite.", "PACKAGE");
    const o = {};
    for (const b of ["annual", "monthly"]) {
      if (r?.[b] === undefined || r?.[b] === null || r?.[b] === "") continue;
      const v = Number(r[b]); if (!(v >= 0 && v <= 0.5)) fail(400, "Rates must be between 0% and 50%.", "RATE");
      o[b] = v;
    }
    if (Object.keys(o).length) out[pk] = o;
  }
  if (!Object.keys(out).length) fail(400, "Set at least one rate.", "EMPTY");
  const from = effectiveFrom ? String(effectiveFrom).slice(0, 10) : nowIso().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) fail(400, "Enter the date it applies from.", "BAD_DATE");
  const rateOverride = { rates: out, reason: why, effectiveFrom: from, setBy: ctx.email, setAt: nowIso() };
  await c.updateOne({ _id: p._id }, { $set: { rateOverride } });
  await audit(ctx.email, "SALES_PARTNER_RATE_SET", p._id, { rates: out, effectiveFrom: from });
  return rateOverride;
}
/** The rates that apply to one partner: the policy, with any agreed rate of theirs on top from its date. */
export function ratesFor(partner, policy, at) {
  const base = policy.rates || DEFAULT_POLICY.rates; const o = partner?.rateOverride;
  if (!o?.rates) return base;
  if (at && Date.parse(String(at).slice(0, 10)) < Date.parse(o.effectiveFrom)) return base;
  const out = { ...base };
  for (const [pk, r] of Object.entries(o.rates)) out[pk] = { ...(base[pk] || DEFAULT_POLICY.rates[pk] || {}), ...r };
  return out;
}

// ---------------------------------------------------------------- partner profile
export async function updateProfile(p, input) {
  const c = await col(); const set = { name: t(input.name, 120) || p.name, phone: t(input.phone, 40) || null, country: t(input.country, 60) || null, timeZone: t(input.timeZone, 60) || null, title: t(input.title, 120) || null, updatedAt: nowIso() };
  await c.updateOne({ _id: p._id }, { $set: set });
  if (set.name && set.timeZone && set.country) await setChecklistItem(null, { ...p, ...set }, "profile", true);
  return partnerView({ ...p, ...set }, true);
}
export async function touchLogin(p) { const c = await col(); await c.updateOne({ _id: p._id }, { $set: { lastLoginAt: nowIso() } }); }

// ---------------------------------------------------------------- sales library + acknowledgements
export const materialView = (m) => ({ id: sid(m._id), title: m.title, category: m.category, description: m.description || "", url: m.url || null, body: m.body || "", version: m.version, status: m.status, required: !!m.required, ackKey: m.ackKey || null, effectiveFrom: m.effectiveFrom || null, audience: m.audience || "am", updatedAt: m.updatedAt || m.createdAt });
export async function saveMaterial(ctx, input) {
  need(ctx, "manager"); const c = await col();
  const fields = { title: t(input.title, 160), category: t(input.category, 60) || "General", description: t(input.description, 600), body: t(input.body, 20000), url: /^https:\/\//.test(String(input.url || "")) ? String(input.url).slice(0, 500) : null, required: !!input.required, ackKey: ["commission_ack", "conduct_ack", "lead_policy_ack"].includes(input.ackKey) ? input.ackKey : null, effectiveFrom: input.effectiveFrom || null, audience: ["am", "affiliate", "csm", "all"].includes(input.audience) ? input.audience : "am" };
  if (!fields.title) fail(400, "Give the material a title.", "TITLE");
  if (input.id) {
    const prev = await c.findOne({ ...scope(), kind: K.material, _id: oid(input.id) }); if (!prev) fail(404, "Material not found.", "NOT_FOUND");
    await c.updateOne({ _id: prev._id }, { $set: { status: "archived", archivedAt: nowIso(), supersededBy: null } });
    const doc = { ...scope(), kind: K.material, ...fields, version: (prev.version || 1) + 1, status: "current", seriesId: prev.seriesId || prev._id, createdAt: nowIso(), createdBy: ctx.email };
    const r = await c.insertOne(doc); await c.updateOne({ _id: prev._id }, { $set: { supersededBy: r.insertedId } });
    await audit(ctx.email, "SALES_MATERIAL_VERSION", r.insertedId, { title: doc.title, version: doc.version }); return materialView({ ...doc, _id: r.insertedId });
  }
  const doc = { ...scope(), kind: K.material, ...fields, version: 1, status: "current", createdAt: nowIso(), createdBy: ctx.email };
  const r = await c.insertOne(doc); await c.updateOne({ _id: r.insertedId }, { $set: { seriesId: r.insertedId } });
  await audit(ctx.email, "SALES_MATERIAL_PUBLISHED", r.insertedId, { title: doc.title }); return materialView({ ...doc, _id: r.insertedId });
}
export async function archiveMaterial(ctx, id) { need(ctx, "manager"); const c = await col(); await c.updateOne({ ...scope(), kind: K.material, _id: oid(id) }, { $set: { status: "archived", archivedAt: nowIso() } }); await audit(ctx.email, "SALES_MATERIAL_ARCHIVED", id); return { ok: true }; }
export async function listMaterials({ includeArchived = false, audience } = {}) { const c = await col(); const aud = audience === "affiliate" ? { audience: { $in: ["affiliate", "all"] } } : audience === "csm" ? { audience: { $in: ["csm", "all"] } } : audience === "am" ? { audience: { $in: [null, "am", "all"] } } : {}; return (await c.find({ ...scope(), kind: K.material, ...aud, ...(includeArchived ? {} : { status: "current" }) }).sort({ category: 1, title: 1 }).toArray()).map(materialView); }
export async function acknowledge(p, materialId) {
  const c = await col(); const m = await c.findOne({ ...scope(), kind: K.material, _id: oid(materialId), status: "current" }); if (!m) fail(404, "Material not found.", "NOT_FOUND");
  await c.updateOne({ ...scope(), kind: K.ack, partnerId: p._id, materialId: m._id, version: m.version }, { $setOnInsert: { ...scope(), kind: K.ack, partnerId: p._id, materialId: m._id, seriesId: m.seriesId || m._id, version: m.version, at: nowIso() } }, { upsert: true });
  if (m.ackKey) await setChecklistItem(null, await c.findOne({ _id: p._id }), m.ackKey, true, `Acknowledged ${m.title} v${m.version}`);
  await audit(p.email, "SALES_MATERIAL_ACK", m._id, { version: m.version }); return { ok: true };
}
export async function myAcks(p) { const c = await col(); return (await c.find({ ...scope(), kind: K.ack, partnerId: p._id }).toArray()).map((a) => `${a.materialId}:${a.version}`); }

// ---------------------------------------------------------------- leads
const normDomain = (v) => { let s = String(v || "").trim().toLowerCase(); if (!s) return null; s = s.replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0]; return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : null; };
const normName = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\b(ltd|llc|inc|pvt|limited|co|corp|company|the)\b/g, "").replace(/\s+/g, " ").trim();
export function dupKeys({ company, country, website, email }) {
  const keys = []; const d = normDomain(website); if (d) keys.push(`d:${d}`);
  const e = normalizeEmail(email || ""); if (e && e.includes("@")) { keys.push(`e:${e}`); const ed = e.split("@")[1]; if (!FREE_MAIL.has(ed)) keys.push(`d:${ed}`); }
  const n = normName(company); if (n) keys.push(`n:${n}|${String(country || "").toLowerCase().trim()}`);
  return [...new Set(keys)];
}
export function protection(lead, policy) {
  if (!lead.approvedAt) return { protectedUntil: null, extended: false, active: false };
  const days = policy?.protectionDays || 90; const start = Date.parse(lead.approvedAt); let until = start + days * DAY; let extended = false;
  if (lead.qualifyingActivityAt && Date.parse(lead.qualifyingActivityAt) <= until) { until += (policy?.extensionDays || 90) * DAY; extended = true; }
  return { protectedUntil: new Date(until).toISOString(), extended, active: Date.now() <= until };
}
export const leadView = (l, policy, forManager = false) => ({ id: sid(l._id), company: l.company, website: l.website || null, country: l.country, region: l.region || null, industry: l.industry || null, contactName: l.contactName || null, contactEmail: l.contactEmail || null, contactPhone: l.contactPhone || null, contactRole: l.contactRole || null, companySize: l.companySize || null, interest: l.interest || null, source: l.source || null, need: l.need || null, firstContactAt: l.firstContactAt || null, nextAction: l.nextAction || null, notes: l.notes || null, status: l.status, reviewNote: l.reviewNote || null, submittedAt: l.submittedAt, approvedAt: l.approvedAt || null, ...protection(l, policy), ...(forManager ? { partnerId: sid(l.partnerId), ownerHistory: l.ownerHistory || [], dupReason: l.dupReason || null, disputes: l.disputes || [] } : {}) });

export async function registerLead(p, input) {
  if (p.status !== "active") fail(403, "You can register leads once Inaya has activated your account.", "NOT_ACTIVE");
  const f = { company: t(input.company, 160), website: t(input.website, 200), country: t(input.country, 60), region: t(input.region, 60), industry: t(input.industry, 80), contactName: t(input.contactName, 120), contactEmail: normalizeEmail(input.contactEmail || "") || "", contactPhone: t(input.contactPhone, 40), contactRole: t(input.contactRole, 120), companySize: t(input.companySize, 40), interest: PACKAGES.concat(["unsure"]).includes(input.interest) ? input.interest : "unsure", source: t(input.source, 80), need: t(input.need, 1500), firstContactAt: input.firstContactAt || null, nextAction: t(input.nextAction, 300), notes: t(input.notes, 2000) };
  if (!f.company || !f.country) fail(400, "Company name and country are required.", "REQUIRED");
  // Founder decision 30 Nov 2026: partners sell outside Pakistan; Inaya sells there directly for now.
  const host = String(f.website || "").replace(/^[a-z]+:\/\//i, "").split("/")[0].toLowerCase();
  if ((p.type || "am") === "am" && /^\s*(pakistan|pk)\s*$/i.test(f.country) || /\.pk$/.test(host) || /\.pk$/i.test(String(f.contactEmail || ""))) fail(400, "Pakistan is outside your territory: Inaya sells there directly. If you have a Pakistan lead, tell Inaya through Support.", "OUT_OF_TERRITORY");
  if (!f.website && !f.contactEmail) fail(400, "Give the company website or a business email so the lead can be checked.", "NEED_KEY");
  if (f.contactEmail && !isValidEmail(f.contactEmail)) fail(400, "The business email isn't valid.", "BAD_EMAIL");
  const keys = dupKeys({ company: f.company, country: f.country, website: f.website, email: f.contactEmail });
  const c = await col(); const policy = await currentPolicy();
  const others = await c.find({ ...scope(), kind: K.lead, dupKeys: { $in: keys }, status: { $nin: ["rejected", "closed_lost"] } }).toArray();
  const liveOther = others.find((o) => o.status !== "expired" && (o.status !== "approved" || protection(o, policy).active));
  let dupReason = null;
  if (liveOther) dupReason = String(liveOther.partnerId) === String(p._id) ? "You have already registered this company." : "another_partner";
  if (!dupReason) {
    const { db } = await getOrgCollections(); const emails = f.contactEmail ? [f.contactEmail] : []; const dom = keys.filter((k) => k.startsWith("d:")).map((k) => k.slice(2));
    const inaya = await db.collection("sales_leads").findOne({ $or: [...(emails.length ? [{ email: { $in: emails } }] : []), ...dom.map((d) => ({ website: { $regex: d.replace(/\./g, "\\.") + "(/|$)", $options: "i" } })), ...dom.map((d) => ({ email: { $regex: "@" + d.replace(/\./g, "\\.") + "$", $options: "i" } }))] });
    if (inaya) dupReason = "inaya_contact";
  }
  if (dupReason === "You have already registered this company.") fail(409, dupReason, "OWN_DUPLICATE");
  const doc = { ...scope(), kind: K.lead, partnerId: p._id, ...f, dupKeys: keys, status: dupReason ? "duplicate_review" : "submitted", dupReason, submittedAt: nowIso(), ownerHistory: [{ partnerId: p._id, at: nowIso(), by: p.email, reason: "registered" }] };
  const r = await c.insertOne(doc); await audit(p.email, "SALES_LEAD_SUBMITTED", r.insertedId, { company: f.company, duplicateReview: !!dupReason });
  return { lead: leadView({ ...doc, _id: r.insertedId }, policy), notice: dupReason ? "This company needs management review before it can be approved. You'll be told the outcome." : "Submitted for review." };
}
export async function myLeads(p) { const c = await col(); const policy = await currentPolicy(); return (await c.find({ ...scope(), kind: K.lead, partnerId: p._id }).sort({ submittedAt: -1 }).toArray()).map((l) => leadView(l, policy)); }
async function ownLead(p, id) { const c = await col(); const l = await c.findOne({ ...scope(), kind: K.lead, _id: oid(id), partnerId: p._id }); if (!l) fail(404, "Lead not found.", "NOT_FOUND"); return l; }
export async function updateMyLead(p, id, input) {
  const l = await ownLead(p, id); const c = await col(); const set = {};
  for (const [k, n] of [["nextAction", 300], ["notes", 2000], ["contactName", 120], ["contactRole", 120], ["contactPhone", 40], ["need", 1500]]) if (input[k] !== undefined) set[k] = t(input[k], n);
  if (l.status === "clarification" && input.resubmit) set.status = l.dupReason ? "duplicate_review" : "submitted";
  if (input.dispute) { set.disputes = [...(l.disputes || []), { at: nowIso(), by: p.email, text: t(input.dispute, 1000) }]; if (["rejected", "duplicate_review"].includes(l.status)) set.status = "duplicate_review"; }
  await c.updateOne({ _id: l._id }, { $set: set }); await audit(p.email, input.dispute ? "SALES_LEAD_DISPUTE" : "SALES_LEAD_UPDATED", l._id, {});
  return leadView({ ...l, ...set }, await currentPolicy());
}
export async function allLeads(ctx, { status } = {}) { need(ctx, "manager"); const c = await col(); const policy = await currentPolicy(); return (await c.find({ ...scope(), kind: K.lead, ...(status ? { status } : {}) }).sort({ submittedAt: -1 }).limit(1000).toArray()).map((l) => leadView(l, policy, true)); }
export async function reviewLead(ctx, id, { decision, note, newPartnerId }) {
  need(ctx, "manager"); const c = await col(); const l = await c.findOne({ ...scope(), kind: K.lead, _id: oid(id) }); if (!l) fail(404, "Lead not found.", "NOT_FOUND");
  const why = t(note, 1000); const set = { reviewedAt: nowIso(), reviewedBy: ctx.email, reviewNote: why || null };
  if (decision === "approve") { if (!["submitted", "under_review", "duplicate_review", "clarification"].includes(l.status)) fail(409, `A ${l.status} lead can't be approved.`, "BAD_STATE"); if (l.status === "duplicate_review" && !why) fail(400, "Explain why this duplicate is approved.", "REASON"); Object.assign(set, { status: "approved", approvedAt: nowIso() }); }
  else if (decision === "reject") { if (!why) fail(400, "Give a reason.", "REASON"); set.status = "rejected"; }
  else if (decision === "clarify") { if (!why) fail(400, "Say what you need clarified.", "REASON"); set.status = "clarification"; }
  else if (decision === "reassign") { if (!why) fail(400, "Give a reason.", "REASON"); const np = await partnerById(newPartnerId); set.partnerId = np._id; set.ownerHistory = [...(l.ownerHistory || []), { partnerId: np._id, at: nowIso(), by: ctx.email, reason: why }]; }
  else fail(400, "Unknown decision.", "BAD_ACTION");
  await c.updateOne({ _id: l._id }, { $set: set });
  if (decision === "reassign") await c.updateMany({ ...scope(), kind: { $in: [K.opp, K.task, K.activity] }, leadId: l._id }, { $set: { partnerId: set.partnerId } });
  await audit(ctx.email, `SALES_LEAD_${decision.toUpperCase()}`, l._id, { note: why || null });
  return leadView({ ...l, ...set }, await currentPolicy(), true);
}
async function markQualifying(leadId) { const c = await col(); await c.updateOne({ ...scope(), kind: K.lead, _id: leadId, qualifyingActivityAt: { $exists: false } }, { $set: { qualifyingActivityAt: nowIso() } }); }

// ---------------------------------------------------------------- opportunities
export const oppView = (o) => ({ id: sid(o._id), leadId: sid(o.leadId), name: o.name, package: o.package, billing: o.billing, currency: o.currency, listPrice: o.listPrice, estimatedValue: o.estimatedValue, stage: o.stage, expectedClose: o.expectedClose || null, nextAction: o.nextAction || null, contacts: o.contacts || "", notes: o.notes || "", lossReason: o.lossReason || null, wonAt: o.wonAt || null, customer: o.customer || null, stageHistory: o.stageHistory || [], partnerId: sid(o.partnerId), createdAt: o.createdAt });
/** Published list price, read from the central price book (orgPlans.js / pkPricing.js); never stored elsewhere. */
export async function listPrice(pkg, billing, currency) {
  if (currency === "PKR") { const { PK_PACKAGES } = await import("../pkPricing.js"); const v = PK_PACKAGES[pkg]; return v ? (billing === "annual" ? v.yearly : v.monthly) : null; }
  const { PLANS } = await import("../orgPlans.js"); const plan = PLANS[pkg];
  return plan ? (billing === "annual" ? plan.priceYearly : plan.priceMonthly) : null;
}
export async function createOpp(p, input) {
  if (p.status !== "active") fail(403, "Your account is not active.", "NOT_ACTIVE");
  const l = await ownLead(p, input.leadId); if (!["approved"].includes(l.status)) fail(409, "Create opportunities from approved leads.", "LEAD_NOT_APPROVED");
  if (!protection(l, await currentPolicy()).active) fail(409, "This lead's protection has expired; ask management to review it.", "LEAD_EXPIRED");
  const pkg = PACKAGES.includes(input.package) ? input.package : fail(400, "Choose Business or Enterprise.", "PACKAGE");
  const billing = input.billing === "annual" ? "annual" : "monthly"; const currency = "USD"; // founder 30 Nov 2026: partners sell outside Pakistan, in USD only (Pakistan sales are handled by Inaya)
  const price = await listPrice(pkg, billing, currency);
  const doc = { ...scope(), kind: K.opp, partnerId: p._id, leadId: l._id, name: t(input.name, 160) || l.company, package: pkg, billing, currency, listPrice: price, estimatedValue: price, stage: "new", expectedClose: input.expectedClose || null, nextAction: t(input.nextAction, 300), contacts: t(input.contacts, 1000), notes: t(input.notes, 3000), stageHistory: [{ stage: "new", at: nowIso(), by: p.email }], createdAt: nowIso() };
  const c = await col(); const r = await c.insertOne(doc); await audit(p.email, "SALES_OPP_CREATED", r.insertedId, { lead: String(l._id) }); return oppView({ ...doc, _id: r.insertedId });
}
export async function myOpps(p) { const c = await col(); return (await c.find({ ...scope(), kind: K.opp, partnerId: p._id }).sort({ createdAt: -1 }).toArray()).map(oppView); }
export async function updateOpp(actor, scopeFilter, id, input) {
  const c = await col(); const o = await c.findOne({ ...scope(), kind: K.opp, _id: oid(id), ...scopeFilter }); if (!o) fail(404, "Opportunity not found.", "NOT_FOUND");
  const set = {}; for (const [k, n] of [["nextAction", 300], ["contacts", 1000], ["notes", 3000], ["name", 160]]) if (input[k] !== undefined) set[k] = t(input[k], n);
  if (input.expectedClose !== undefined) set.expectedClose = input.expectedClose || null;
  if (input.stage && input.stage !== o.stage) {
    if (!STAGES.some(([s]) => s === input.stage)) fail(400, "Unknown stage.", "STAGE");
    if (["won", "lost", "disqualified"].includes(o.stage)) fail(409, "This opportunity is closed.", "CLOSED");
    if (input.stage === "lost") { if (!t(input.lossReason, 300)) fail(400, "Give a loss reason.", "REASON"); set.lossReason = t(input.lossReason, 300); }
    set.stage = input.stage; set.stageHistory = [...(o.stageHistory || []), { stage: input.stage, at: nowIso(), by: actor }];
    if (input.stage === "won") set.wonAt = nowIso();
    if (["demo_done", "proposal_sent"].includes(input.stage)) await markQualifying(o.leadId);
    if (["lost", "disqualified"].includes(input.stage)) await c.updateOne({ _id: o.leadId }, { $set: { status: "closed_lost" } });
  }
  if (input.package || input.billing || input.listPrice || input.discount) fail(403, "Package, billing and price follow the published price list; ask management for any exception.", "PRICE_LOCKED");
  await c.updateOne({ _id: o._id }, { $set: set }); if (set.stage) await audit(actor, "SALES_OPP_STAGE", o._id, { from: o.stage, to: set.stage });
  return oppView({ ...o, ...set });
}
/** Management links a won opportunity to the real Inaya customer company (its license payments drive commission). */
export async function linkCustomer(ctx, id, { customerOrgId }) {
  need(ctx, "manager"); const c = await col(); const o = await c.findOne({ ...scope(), kind: K.opp, _id: oid(id) }); if (!o) fail(404, "Opportunity not found.", "NOT_FOUND");
  if (o.stage !== "won") fail(409, "Mark the opportunity won first.", "NOT_WON");
  const { db, orgs } = await getOrgCollections(); const org = await orgs.findOne({ _id: oid(customerOrgId) }, { projection: { name: 1 } }); if (!org) fail(404, "Customer company not found.", "NO_CUSTOMER");
  const taken = await c.findOne({ ...scope(), kind: K.opp, "customer.orgId": org._id, _id: { $ne: o._id } }); if (taken) fail(409, "This customer is already attributed to another opportunity.", "ATTRIBUTED");
  const lic = await db.collection("org_subscriptions").findOne({ orgId: org._id }, { projection: { planId: 1, billingCycle: 1, currency: 1 } });
  const customer = { orgId: org._id, name: org.name, linkedAt: nowIso(), linkedBy: ctx.email, planAtLink: lic?.planId || null, billingAtLink: lic?.billingCycle || null };
  await c.updateOne({ _id: o._id }, { $set: { customer } }); await c.updateOne({ _id: o.leadId }, { $set: { status: "converted" } });
  await audit(ctx.email, "SALES_CUSTOMER_LINKED", o._id, { customerOrgId: String(org._id) }); return oppView({ ...o, customer });
}
export async function allOpps(ctx) { need(ctx, "manager"); const c = await col(); return (await c.find({ ...scope(), kind: K.opp }).sort({ createdAt: -1 }).limit(2000).toArray()).map(oppView); }

// ---------------------------------------------------------------- tasks + activities
export const taskView = (x) => ({ id: sid(x._id), type: x.type, title: x.title, description: x.description || "", dueAt: x.dueAt, timeZone: x.timeZone || null, priority: x.priority, leadId: sid(x.leadId), oppId: sid(x.oppId), status: x.status, remind: !!x.remind, completedAt: x.completedAt || null });
async function ownRef(p, { leadId, oppId }) { const c = await col(); const out = {}; if (oppId) { const o = await c.findOne({ ...scope(), kind: K.opp, _id: oid(oppId), partnerId: p._id }); if (!o) fail(404, "Opportunity not found.", "NOT_FOUND"); out.oppId = o._id; out.leadId = o.leadId; } else if (leadId) { const l = await ownLead(p, leadId); out.leadId = l._id; } return out; }
export async function createTask(p, input) {
  const ref = await ownRef(p, input); const due = new Date(input.dueAt); if (isNaN(due)) fail(400, "Choose a due date.", "DUE");
  const doc = { ...scope(), kind: K.task, partnerId: p._id, ...ref, type: TASK_TYPES.includes(input.type) ? input.type : "other", title: t(input.title, 160) || "Follow up", description: t(input.description, 1000), dueAt: due.toISOString(), timeZone: t(input.timeZone, 60) || p.timeZone || null, priority: ["low", "normal", "high"].includes(input.priority) ? input.priority : "normal", status: "open", remind: input.remind !== false, createdAt: nowIso() };
  const c = await col(); const r = await c.insertOne(doc); return taskView({ ...doc, _id: r.insertedId });
}
export async function setTaskStatus(p, id, status) { if (!["open", "completed", "cancelled"].includes(status)) fail(400, "Unknown status.", "STATUS"); const c = await col(); const r = await c.findOneAndUpdate({ ...scope(), kind: K.task, _id: oid(id), partnerId: p._id }, { $set: { status, completedAt: status === "completed" ? nowIso() : null } }, { returnDocument: "after" }); const doc = r?.value ?? r; if (!doc) fail(404, "Task not found.", "NOT_FOUND"); return taskView(doc); }
export async function myTasks(p) { const c = await col(); return (await c.find({ ...scope(), kind: K.task, partnerId: p._id, status: { $ne: "cancelled" } }).sort({ dueAt: 1 }).limit(500).toArray()).map(taskView); }
export const activityView = (a) => ({ id: sid(a._id), type: a.type, summary: a.summary, at: a.at, leadId: sid(a.leadId), oppId: sid(a.oppId), verified: !!a.verified, edits: (a.edits || []).length, partnerId: sid(a.partnerId) });
export async function logActivity(p, input) {
  const ref = await ownRef(p, input); const type = ACTIVITY_TYPES.includes(input.type) ? input.type : "note";
  const doc = { ...scope(), kind: K.activity, partnerId: p._id, ...ref, type, summary: t(input.summary, 2000), at: input.at ? new Date(input.at).toISOString() : nowIso(), verified: false, source: "manual", createdAt: nowIso() };
  if (!doc.summary) fail(400, "Write what happened.", "SUMMARY");
  const c = await col(); const r = await c.insertOne(doc); if (["demo", "proposal"].includes(type) && ref.leadId) await markQualifying(ref.leadId);
  return activityView({ ...doc, _id: r.insertedId });
}
export async function editActivity(p, id, summary) { const c = await col(); const a = await c.findOne({ ...scope(), kind: K.activity, _id: oid(id), partnerId: p._id }); if (!a) fail(404, "Activity not found.", "NOT_FOUND"); await c.updateOne({ _id: a._id }, { $set: { summary: t(summary, 2000) }, $push: { edits: { at: nowIso(), previous: a.summary } } }); return { ok: true }; }
export async function myActivities(p) { const c = await col(); return (await c.find({ ...scope(), kind: K.activity, partnerId: p._id }).sort({ at: -1 }).limit(500).toArray()).map(activityView); }

// ---------------------------------------------------------------- support + announcements
export const supportView = (s) => ({ id: sid(s._id), category: s.category, subject: s.subject, description: s.description, priority: s.priority, status: s.status, oppId: sid(s.oppId), replies: s.replies || [], createdAt: s.createdAt, partnerId: sid(s.partnerId) });
export async function createSupport(p, input) { const doc = { ...scope(), kind: K.support, partnerId: p._id, category: t(input.category, 60) || "General", subject: t(input.subject, 160), description: t(input.description, 4000), priority: ["low", "normal", "high"].includes(input.priority) ? input.priority : "normal", status: "submitted", replies: [], createdAt: nowIso() }; if (!doc.subject) fail(400, "Add a subject.", "SUBJECT"); if (input.oppId) doc.oppId = (await ownRef(p, { oppId: input.oppId })).oppId; const c = await col(); const r = await c.insertOne(doc); return supportView({ ...doc, _id: r.insertedId }); }
export async function mySupport(p) { const c = await col(); return (await c.find({ ...scope(), kind: K.support, partnerId: p._id }).sort({ createdAt: -1 }).toArray()).map(supportView); }
export async function replySupport(actor, scopeFilter, id, { text, status }) { const c = await col(); const s = await c.findOne({ ...scope(), kind: K.support, _id: oid(id), ...scopeFilter }); if (!s) fail(404, "Request not found.", "NOT_FOUND"); const set = {}; if (status && ["submitted", "assigned", "in_progress", "waiting", "resolved", "closed"].includes(status)) set.status = status; const push = t(text, 4000) ? { replies: { at: nowIso(), by: actor, text: t(text, 4000) } } : undefined; await c.updateOne({ _id: s._id }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(push ? { $push: push } : {}) }); return { ok: true }; }
export async function allSupport(ctx) { need(ctx, "manager"); const c = await col(); return (await c.find({ ...scope(), kind: K.support }).sort({ createdAt: -1 }).limit(500).toArray()).map(supportView); }
export async function publishAnnouncement(ctx, input) { need(ctx, "manager"); const doc = { ...scope(), kind: K.announce, title: t(input.title, 160), body: t(input.body, 6000), category: t(input.category, 60) || "Update", requireAck: !!input.requireAck, publishedAt: nowIso(), author: ctx.email, acks: [] }; if (!doc.title) fail(400, "Add a title.", "TITLE"); const c = await col(); const r = await c.insertOne(doc); await audit(ctx.email, "SALES_ANNOUNCEMENT", r.insertedId, { title: doc.title }); return { id: String(r.insertedId) }; }
export async function listAnnouncements(p) { const c = await col(); return (await c.find({ ...scope(), kind: K.announce }).sort({ publishedAt: -1 }).limit(100).toArray()).map((a) => ({ id: sid(a._id), title: a.title, body: a.body, category: a.category, requireAck: a.requireAck, publishedAt: a.publishedAt, author: a.author, acked: p ? (a.acks || []).some((x) => String(x.partnerId) === String(p._id)) : undefined, ackCount: p ? undefined : (a.acks || []).length })); }
export async function ackAnnouncement(p, id) { const c = await col(); await c.updateOne({ ...scope(), kind: K.announce, _id: oid(id), "acks.partnerId": { $ne: p._id } }, { $push: { acks: { partnerId: p._id, at: nowIso() } } }); return { ok: true }; }

// ---------------------------------------------------------------- commission policy (rates live ONLY here)
export const DEFAULT_POLICY = { version: 1, effectiveFrom: "2026-11-29", protectionDays: 90, extensionDays: 90, refundWindowDays: 90, monthlyMonths: 10, partialRefund: "proportional", resignTailDays: 30, annualTailDaysWithoutCause: 60, rates: { business: { annual: 0.15, monthly: 0.10 }, enterprise: { annual: 0.20, monthly: 0.15 }, elite: { annual: 0.25, monthly: 0.15 } }, source: "Independent Sales Representative Agreement v1.0, Schedule A and clauses 3, 4, 12; Elite annual 25% by the founder, 27 Dec 2026" };
export async function currentPolicy() { const c = await col(); const p = await c.find({ ...scope(), kind: K.policy }).sort({ version: -1 }).limit(1).next(); return p ? p.policy : DEFAULT_POLICY; }
/** The Finance & Sales Operations Lead's own commission (Team Member Agreement clause 4), kept in the same versioned policy.
 *  Personal details live only in the database, never in code. null = not configured. */
export function cleanOpsLead(v) {
  if (v === null) return null;
  if (!v || typeof v !== "object") return undefined;
  const email = normalizeEmail(v.email); if (!isValidEmail(email)) fail(400, "Enter the team member's email.", "OPS_EMAIL");
  const rate = Number(v.rate); if (!(rate > 0 && rate <= 0.2)) fail(400, "The team member's rate must be above 0% and at most 20%.", "OPS_RATE");
  const startDate = String(v.startDate || "").slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) fail(400, "Enter the start date.", "OPS_START");
  const months = Number(v.monthlyMonths || 10); if (!(Number.isInteger(months) && months >= 1 && months <= 36)) fail(400, "Monthly commission months must be 1 to 36.", "OPS_MONTHS");
  const endDate = v.endDate ? String(v.endDate).slice(0, 10) : null; const endType = endDate ? (["resigned", "without_cause", "for_cause"].includes(v.endType) ? v.endType : "resigned") : null;
  return { email, name: t(v.name, 80) || null, rate, startDate, monthlyMonths: months, packages: PACKAGES, endDate, endType };
}
export async function savePolicy(ctx, policy) {
  if (!ctx.isOwner) fail(403, "Only the owner can change the commission policy.", "OWNER_ONLY");
  const cur = await currentPolicy(); const next = { ...cur, ...policy, rates: { ...cur.rates, ...(policy.rates || {}) }, version: (cur.version || 1) + 1, effectiveFrom: policy.effectiveFrom || new Date().toISOString().slice(0, 10) };
  if ("opsLead" in (policy || {})) { const o = cleanOpsLead(policy.opsLead); if (o === undefined) fail(400, "Invalid team member commission.", "OPS"); next.opsLead = o; } else next.opsLead = cur.opsLead || null;
  for (const pk of PACKAGES) for (const b of ["annual", "monthly"]) { const r = Number(next.rates[pk]?.[b]); if (!(r >= 0 && r <= 0.5)) fail(400, "Rates must be between 0% and 50%.", "RATE"); }
  if (next.rates.elite) for (const b of ["annual", "monthly"]) { const r = Number(next.rates.elite[b]); if (!(r >= 0 && r <= 0.5)) fail(400, "Rates must be between 0% and 50%.", "RATE"); }
  const c = await col(); await c.insertOne({ ...scope(), kind: K.policy, version: next.version, policy: next, createdAt: nowIso(), createdBy: ctx.email }); await audit(ctx.email, "SALES_POLICY_VERSION", null, { version: next.version }); return next;
}
export { oid, sid, scope, DAY, t, normDomain, FREE_MAIL, partnerById };
