// src/lib/crm/crmPlus.js
//
// CRM gap closure (29 Dec 2026), from the NetSuite / Salesforce / Gedys feature comparison:
//   1. duplicate protection + merge          5. social media messages and mentions in the CRM
//   2. website lead-capture forms            6. two-way email: replies logged, opens tracked
//   3. lead scoring that learns from deals   7. upsell and repeat-purchase (renewal) suggestions
//   4. complaints management                 8. free contact enrichment from the company website
//   plus one timeline per customer across every channel, and AI-personalised, well-timed sequence emails.
// No new database collections: everything lives in crm_contacts, crm_activities, crm_deals, sales_orders,
// support tickets and the org document (crmSettings).

import crypto from "node:crypto";
import { getOrgCollections, toObjectId } from "../orgs.js";

const DAY = 86400000;
export const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com", "msn.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "mail.com", "yandex.com", "zoho.com"]);
export const ACTIVITY_TYPES_PLUS = ["FORM", "SOCIAL", "EMAIL_IN"];

// ------------------------------------------------------------------ 1. duplicates
export const normEmail = (e) => String(e || "").trim().toLowerCase() || null;
/** Last 10 digits, so "+92 300 1234567" and "0300-1234567" match. Fewer than 7 digits is not a phone. */
export function normPhone(p) {
  const d = String(p || "").replace(/\D/g, "");
  return d.length >= 7 ? d.slice(-10) : null;
}
export const normName = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]/g, " ").replace(/\b(ltd|llc|inc|pvt|limited|co|corp|the)\b/g, " ").replace(/\s+/g, " ").trim() || null;

/** Why two contacts look like the same person. Empty list = not a duplicate. */
export function duplicateReasons(a, b) {
  const r = [];
  if (normEmail(a.email) && normEmail(a.email) === normEmail(b.email)) r.push("same email");
  if (normPhone(a.phone) && normPhone(a.phone) === normPhone(b.phone)) r.push("same phone");
  if (normName(a.name) && normName(a.name) === normName(b.name) && normName(a.company) && normName(a.company) === normName(b.company)) r.push("same name and company");
  return r;
}

export async function findDuplicates({ orgId, contact, excludeId = null, limit = 5 }) {
  const { crmContacts } = await getOrgCollections();
  const or = [];
  const email = normEmail(contact.email);
  if (email) or.push({ email });
  const phone = normPhone(contact.phone);
  if (phone) or.push({ phone: { $regex: phone.split("").join("\\D*") + "$" } });
  if (contact.name && contact.company) or.push({ name: { $regex: `^${escapeRe(String(contact.name).trim())}$`, $options: "i" } });
  if (!or.length) return [];
  const found = await crmContacts.find({ orgId: toObjectId(orgId), deletedAt: null, $or: or, ...(excludeId ? { _id: { $ne: toObjectId(excludeId) } } : {}) }).limit(25).toArray();
  return found.map((c) => ({ contact: c, reasons: duplicateReasons(contact, c) })).filter((m) => m.reasons.length).slice(0, limit);
}

/** Moves everything from `mergeId` onto `keepId`, fills the kept record's empty fields, and retires the other one. */
export async function mergeContacts({ orgId, keepId, mergeId, actorEmail }) {
  if (String(keepId) === String(mergeId)) return { error: "Pick two different contacts.", status: 400 };
  const c = await getOrgCollections();
  const org = toObjectId(orgId); const keep = toObjectId(keepId); const drop = toObjectId(mergeId);
  const [k, d] = await Promise.all([c.crmContacts.findOne({ _id: keep, orgId: org, deletedAt: null }), c.crmContacts.findOne({ _id: drop, orgId: org, deletedAt: null })]);
  if (!k || !d) return { error: "Contact not found.", status: 404 };
  const fill = {};
  for (const f of ["email", "phone", "company", "notes", "taxId", "paymentTerms", "billingAddress", "shippingAddress", "source", "website"]) if (!k[f] && d[f]) fill[f] = d[f];
  if (k.type === "LEAD" && d.type === "CUSTOMER") fill.type = "CUSTOMER";
  const handles = [...new Set([...(k.socialHandles || []), ...(d.socialHandles || [])])];
  const now = new Date().toISOString();
  const moved = {};
  for (const [name, coll] of [["activities", c.crmActivities], ["deals", c.crmDeals], ["salesOrders", c.salesOrders]]) {
    if (!coll) continue;
    const r = await coll.updateMany({ orgId: org, contactId: drop }, { $set: { contactId: keep } });
    moved[name] = r.modifiedCount;
  }
  await c.crmContacts.updateOne({ _id: keep }, { $set: { ...fill, socialHandles: handles, updatedAt: now } });
  await c.crmContacts.updateOne({ _id: drop }, { $set: { deletedAt: now, mergedInto: keep, updatedAt: now } });
  await c.crmActivities.insertOne({ orgId: org, contactId: keep, departmentId: k.departmentId, type: "NOTE", subject: "Contacts merged", body: `Merged "${d.name}" into this contact (${Object.entries(moved).map(([n, v]) => `${v} ${n}`).join(", ")}).`, at: now, createdByEmail: actorEmail, createdAt: now });
  return { kept: String(keep), merged: String(drop), moved, filled: Object.keys(fill) };
}

// ------------------------------------------------------------------ 2. website lead forms
export const LEAD_FIELDS = ["name", "email", "phone", "company", "message"];

export function validateLeadForm(f) {
  const name = String(f?.name || "").trim().slice(0, 80);
  if (!name) return { error: "Give the form a name." };
  if (!f?.departmentId) return { error: "Choose the department that receives the leads." };
  const fields = (Array.isArray(f.fields) && f.fields.length ? f.fields : ["name", "email", "phone", "company", "message"]).filter((x) => LEAD_FIELDS.includes(x));
  if (!fields.includes("name") || !(fields.includes("email") || fields.includes("phone"))) return { error: "A form needs a name field and an email or phone field." };
  const thanks = String(f.thanks || "Thank you. We will be in touch soon.").trim().slice(0, 300);
  return { form: { key: f.key && /^[a-f0-9]{24}$/.test(f.key) ? f.key : crypto.randomBytes(12).toString("hex"), name, departmentId: String(f.departmentId), fields, thanks, enabled: f.enabled !== false, assignTo: f.assignTo ? String(f.assignTo).toLowerCase().slice(0, 200) : null } };
}

export async function saveLeadForm({ orgId, form }) {
  const v = validateLeadForm(form);
  if (v.error) return { error: v.error, status: 400 };
  const { orgs, departments } = await getOrgCollections();
  const dep = await departments.findOne({ _id: toObjectId(v.form.departmentId), orgId: toObjectId(orgId) }, { projection: { _id: 1 } });
  if (!dep) return { error: "Department not found.", status: 404 };
  const org = await orgs.findOne({ _id: toObjectId(orgId) }, { projection: { crmSettings: 1 } });
  const forms = (org?.crmSettings?.leadForms || []).filter((x) => x.key !== v.form.key);
  if (forms.length >= 20) return { error: "20 forms at most.", status: 400 };
  await orgs.updateOne({ _id: toObjectId(orgId) }, { $set: { "crmSettings.leadForms": [...forms, v.form] } });
  return { form: v.form };
}

export function cleanLeadInput(form, raw) {
  const v = {};
  for (const f of form.fields) v[f] = String(raw?.[f] ?? "").trim().slice(0, f === "message" ? 3000 : 200);
  if (!v.name) return { error: "Please enter your name." };
  if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) return { error: "Please enter a valid email address." };
  if (!v.email && !normPhone(v.phone)) return { error: "Please enter an email address or phone number." };
  const utm = {};
  for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "page", "referrer"]) if (raw?.[k]) utm[k] = String(raw[k]).slice(0, 300);
  return { value: v, utm };
}

/** A public form post. A bot that fills the hidden "website" field is answered "ok" but nothing is saved. */
export async function submitLeadForm({ formKey, raw }) {
  if (!/^[a-f0-9]{24}$/.test(String(formKey || ""))) return { error: "Form not found.", status: 404 };
  const { orgs } = await getOrgCollections();
  const org = await orgs.findOne({ "crmSettings.leadForms.key": formKey }, { projection: { crmSettings: 1 } });
  const form = org?.crmSettings?.leadForms?.find((f) => f.key === formKey);
  if (!form || !form.enabled) return { error: "Form not found.", status: 404 };
  if (raw?.website) return { ok: true, thanks: form.thanks, ignored: true };
  const c = cleanLeadInput(form, raw);
  if (c.error) return { error: c.error, status: 400 };
  return { ...(await upsertInboundContact({ orgId: org._id, departmentId: form.departmentId, person: c.value, source: { kind: "WEB_FORM", form: form.name, ...c.utm }, activity: { type: "FORM", subject: `Website form: ${form.name}`, body: c.value.message || null, extra: { utm: c.utm } } })), thanks: form.thanks };
}

/** Finds the person (duplicate rules) or creates a LEAD, then logs the activity on them. Shared by forms, social and email. */
export async function upsertInboundContact({ orgId, departmentId, person, source, activity, handle = null }) {
  const { crmContacts, crmActivities, departments } = await getOrgCollections();
  const org = toObjectId(orgId);
  let contact = null;
  if (handle) contact = await crmContacts.findOne({ orgId: org, deletedAt: null, socialHandles: handle });
  if (!contact) contact = (await findDuplicates({ orgId, contact: person, limit: 1 }))[0]?.contact || null;
  const now = new Date().toISOString();
  let created = false;
  if (!contact) {
    let dep = departmentId ? toObjectId(departmentId) : null;
    if (!dep) dep = (await departments.findOne({ orgId: org }, { sort: { createdAt: 1 }, projection: { _id: 1 } }))?._id;
    if (!dep) return { error: "This company has no department to receive leads.", status: 409 };
    const doc = { orgId: org, departmentId: dep, type: "LEAD", name: String(person.name || person.email || handle || "Unknown").slice(0, 200), email: normEmail(person.email), phone: person.phone ? String(person.phone).trim() : null, company: person.company || null, notes: null, source, socialHandles: handle ? [handle] : [], createdByEmail: "lead-capture@system", createdAt: now, updatedAt: now, deletedAt: null };
    const r = await crmContacts.insertOne(doc);
    contact = { ...doc, _id: r.insertedId };
    created = true;
  } else if (handle && !(contact.socialHandles || []).includes(handle)) {
    await crmContacts.updateOne({ _id: contact._id }, { $addToSet: { socialHandles: handle } });
  }
  const a = { orgId: org, contactId: contact._id, departmentId: contact.departmentId, dealId: null, type: activity.type, subject: activity.subject || null, body: activity.body || null, at: activity.at || now, ...(activity.extra || {}), createdByEmail: "lead-capture@system", createdAt: now };
  const ar = await crmActivities.insertOne(a);
  return { ok: true, contactId: String(contact._id), created, activityId: String(ar.insertedId) };
}

// ------------------------------------------------------------------ 3. lead scoring that learns
/** The facts a lead score can use. Same list for training (on closed deals) and for scoring. */
export function leadFeatures({ contact, activityCount = 0 }) {
  const f = [];
  const domain = normEmail(contact.email)?.split("@")[1];
  f.push(contact.email ? "has email" : "no email");
  if (domain) f.push(FREE_MAIL.has(domain) ? "personal email" : "business email");
  f.push(contact.phone ? "has phone" : "no phone");
  f.push(contact.company ? "company known" : "company unknown");
  f.push(`source: ${contact.source?.kind ? contact.source.kind.toLowerCase().replace(/_/g, " ") : "added by staff"}`);
  f.push(activityCount >= 5 ? "5+ interactions" : activityCount >= 2 ? "2-4 interactions" : activityCount === 1 ? "1 interaction" : "no interactions");
  return f;
}

/** Naive Bayes with add-one smoothing on WON vs LOST deals. Needs 20 closed deals with 5 of each to be trusted. */
export function trainLeadModel(samples) {
  const won = samples.filter((s) => s.won).length; const lost = samples.length - won;
  if (samples.length < 20 || won < 5 || lost < 5) return { ready: false, won, lost, needed: "20 closed deals, at least 5 won and 5 lost" };
  const counts = {};
  for (const s of samples) for (const f of new Set(s.features)) { counts[f] ||= { won: 0, lost: 0 }; counts[f][s.won ? "won" : "lost"]++; }
  const weights = {};
  for (const [f, c] of Object.entries(counts)) weights[f] = Math.log((c.won + 1) / (won + 2)) - Math.log((c.lost + 1) / (lost + 2));
  return { ready: true, won, lost, prior: Math.log(won / lost), weights };
}

export function scoreWithModel(model, features) {
  let logit = model.prior; const reasons = [];
  for (const f of features) {
    const w = model.weights[f];
    if (w === undefined) continue;
    logit += w;
    if (Math.abs(w) >= 0.15) reasons.push({ label: f, effect: w > 0 ? "raises" : "lowers", weight: Math.round(w * 100) / 100 });
  }
  const p = 1 / (1 + Math.exp(-logit));
  const score = Math.round(p * 100);
  reasons.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  return { score, winChance: score, band: score >= 60 ? "HOT" : score >= 30 ? "WARM" : "COLD", reasons: reasons.slice(0, 6) };
}

export async function learnedScore({ orgId, contact }) {
  const { crmDeals, crmContacts, crmActivities } = await getOrgCollections();
  const org = toObjectId(orgId);
  const closed = await crmDeals.find({ orgId: org, deletedAt: null, status: { $in: ["WON", "LOST"] } }, { projection: { contactId: 1, status: 1 } }).sort({ updatedAt: -1 }).limit(2000).toArray();
  const ids = [...new Set(closed.map((d) => String(d.contactId)).filter(Boolean))].map(toObjectId);
  const [contacts, acts] = await Promise.all([
    crmContacts.find({ orgId: org, _id: { $in: ids } }).toArray(),
    crmActivities.aggregate([{ $match: { orgId: org, contactId: { $in: [...ids, contact._id] } } }, { $group: { _id: "$contactId", n: { $sum: 1 } } }]).toArray(),
  ]);
  const byId = new Map(contacts.map((c) => [String(c._id), c])); const actN = new Map(acts.map((a) => [String(a._id), a.n]));
  const samples = closed.filter((d) => byId.has(String(d.contactId))).map((d) => ({ won: d.status === "WON", features: leadFeatures({ contact: byId.get(String(d.contactId)), activityCount: actN.get(String(d.contactId)) || 0 }) }));
  const model = trainLeadModel(samples);
  if (!model.ready) return { learned: false, why: `Learning starts after ${model.needed} (now ${model.won} won, ${model.lost} lost). Until then the rule-based score is used.` };
  return { learned: true, basedOn: { won: model.won, lost: model.lost }, ...scoreWithModel(model, leadFeatures({ contact, activityCount: actN.get(String(contact._id)) || 0 })) };
}

// ------------------------------------------------------------------ 4. complaints
export const COMPLAINT_SEVERITY = { LOW: { priority: "NORMAL", targetHours: 120 }, MEDIUM: { priority: "HIGH", targetHours: 72 }, HIGH: { priority: "URGENT", targetHours: 24 } };
const PRIORITY_RANK = { LOW: 0, NORMAL: 1, HIGH: 2, URGENT: 3 };

export async function markComplaint({ orgId, ticketId, severity = "MEDIUM", category = null, actorEmail }) {
  if (!COMPLAINT_SEVERITY[severity]) return { error: "severity must be LOW, MEDIUM or HIGH.", status: 400 };
  const { supportTickets } = await supportColl();
  const t = await supportTickets.findOne({ _id: toObjectId(ticketId), orgId: toObjectId(orgId) });
  if (!t) return { error: "Ticket not found.", status: 404 };
  const rule = COMPLAINT_SEVERITY[severity];
  const now = new Date().toISOString();
  const priority = PRIORITY_RANK[t.priority] >= PRIORITY_RANK[rule.priority] ? t.priority : rule.priority;
  const complaint = { severity, category: category ? String(category).slice(0, 80) : t.category || null, openedAt: t.complaint?.openedAt || now, dueAt: new Date(Date.parse(t.complaint?.openedAt || now) + rule.targetHours * 3600000).toISOString(), markedBy: actorEmail, rootCause: t.complaint?.rootCause || null, resolution: t.complaint?.resolution || null, escalatedAt: t.complaint?.escalatedAt || null };
  await supportTickets.updateOne({ _id: t._id }, { $set: { complaint, priority, priorityRank: PRIORITY_RANK[priority], updatedAt: now }, $addToSet: { tags: "complaint" } });
  return { ticketId: String(t._id), number: t.number, complaint, priority };
}

export async function closeComplaint({ orgId, ticketId, rootCause, resolution, actorEmail }) {
  if (!String(rootCause || "").trim() || !String(resolution || "").trim()) return { error: "Record the root cause and what was done.", status: 400 };
  const { supportTickets } = await supportColl();
  const r = await supportTickets.findOneAndUpdate({ _id: toObjectId(ticketId), orgId: toObjectId(orgId), complaint: { $exists: true } }, { $set: { "complaint.rootCause": String(rootCause).slice(0, 1000), "complaint.resolution": String(resolution).slice(0, 2000), "complaint.closedAt": new Date().toISOString(), "complaint.closedBy": actorEmail } }, { returnDocument: "after" });
  const t = r?.value ?? r;
  if (!t) return { error: "Complaint not found.", status: 404 };
  return { ticketId: String(t._id), complaint: t.complaint };
}

export function complaintSummary(tickets, now = Date.now()) {
  const open = tickets.filter((t) => !t.complaint.closedAt);
  const closed = tickets.filter((t) => t.complaint.closedAt);
  const hours = closed.map((t) => (Date.parse(t.complaint.closedAt) - Date.parse(t.complaint.openedAt)) / 3600000).filter((h) => h >= 0);
  const byCategory = {};
  for (const t of tickets) { const k = t.complaint.category || "General"; byCategory[k] = (byCategory[k] || 0) + 1; }
  return {
    open: open.length, closed: closed.length,
    overdue: open.filter((t) => Date.parse(t.complaint.dueAt) < now).length,
    averageHoursToClose: hours.length ? Math.round((hours.reduce((a, b) => a + b, 0) / hours.length) * 10) / 10 : null,
    closedOnTime: closed.length ? Math.round((closed.filter((t) => Date.parse(t.complaint.closedAt) <= Date.parse(t.complaint.dueAt)).length / closed.length) * 100) : null,
    byCategory, bySeverity: Object.fromEntries(Object.keys(COMPLAINT_SEVERITY).map((s) => [s, tickets.filter((t) => t.complaint.severity === s).length])),
  };
}

export async function listComplaints({ orgId, status = "OPEN" }) {
  const { supportTickets } = await supportColl();
  const q = { orgId: toObjectId(orgId), complaint: { $exists: true } };
  if (status === "OPEN") q["complaint.closedAt"] = { $exists: false };
  if (status === "CLOSED") q["complaint.closedAt"] = { $exists: true };
  const all = await supportTickets.find({ orgId: toObjectId(orgId), complaint: { $exists: true } }, { projection: { number: 1, subject: 1, status: 1, priority: 1, complaint: 1, requester: 1, assigneeEmail: 1, contactId: 1 } }).sort({ "complaint.dueAt": 1 }).limit(1000).toArray();
  const list = all.filter((t) => status === "ALL" || (status === "OPEN" ? !t.complaint.closedAt : !!t.complaint.closedAt));
  return { complaints: list.slice(0, 300).map((t) => ({ id: String(t._id), number: t.number, subject: t.subject, status: t.status, priority: t.priority, assignee: t.assigneeEmail || null, customer: t.requester?.email || null, ...t.complaint, overdue: !t.complaint.closedAt && Date.parse(t.complaint.dueAt) < Date.now() })), summary: complaintSummary(all) };
}

/** Run from the existing support tick: open complaints past their due time are escalated once to the managers. */
export async function escalateOverdueComplaints({ now = Date.now(), notify } = {}) {
  const { supportTickets } = await supportColl();
  const due = await supportTickets.find({ complaint: { $exists: true }, "complaint.closedAt": { $exists: false }, "complaint.escalatedAt": null, "complaint.dueAt": { $lt: new Date(now).toISOString() } }).limit(100).toArray();
  let n = 0;
  for (const t of due) {
    const claim = await supportTickets.updateOne({ _id: t._id, "complaint.escalatedAt": null }, { $set: { "complaint.escalatedAt": new Date(now).toISOString() } });
    if (!claim.modifiedCount) continue;
    n++;
    if (notify) await notify({ orgId: t.orgId, title: `Complaint overdue: ${t.number}`, body: `"${t.subject}" (${t.complaint.severity}) passed its target time without being resolved.`, dedupeKey: `complaint-overdue:${t._id}` }).catch(() => {});
  }
  return { escalated: n };
}

async function supportColl() {
  const { getSupportCollections } = await import("../support/db.js");
  return getSupportCollections();
}

// ------------------------------------------------------------------ 5. social media
const POSITIVE = ["love", "great", "thanks", "thank you", "excellent", "amazing", "good", "happy", "perfect", "recommend", "best", "awesome", "shukriya", "zabardast"];
const NEGATIVE = ["bad", "worst", "terrible", "awful", "angry", "refund", "broken", "scam", "never again", "disappointed", "late", "rude", "complaint", "not working", "useless", "bekaar"];
/** A free word-list sentiment, good enough to flag the angry ones for a person to read first. */
export function quickSentiment(text) {
  const t = ` ${String(text || "").toLowerCase()} `;
  const pos = POSITIVE.filter((w) => t.includes(w)).length; const neg = NEGATIVE.filter((w) => t.includes(w)).length;
  return neg > pos ? "NEGATIVE" : pos > neg ? "POSITIVE" : "NEUTRAL";
}

export function socialSignature(secret, timestamp, rawBody) {
  return crypto.createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

export function verifySocialDelivery({ secret, timestamp, signature, rawBody, now = Date.now() }) {
  if (!secret || !timestamp || !signature) return false;
  if (Math.abs(now - Number(timestamp) * 1000) > 5 * 60000) return false;
  const want = Buffer.from(socialSignature(secret, timestamp, rawBody)); const got = Buffer.from(String(signature));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

export const SOCIAL_PLATFORMS = ["facebook", "instagram", "linkedin", "x", "tiktok", "youtube", "google", "whatsapp", "other"];

export function cleanSocialEvent(e) {
  const platform = SOCIAL_PLATFORMS.includes(String(e?.platform || "").toLowerCase()) ? String(e.platform).toLowerCase() : "other";
  const kind = ["message", "mention", "comment", "review"].includes(e?.kind) ? e.kind : "mention";
  const author = String(e?.handle || e?.author || "").trim().replace(/^@/, "").slice(0, 100);
  const text = String(e?.text || "").trim().slice(0, 4000);
  if (!author || !text) return { error: "handle and text are required." };
  return { value: { platform, kind, handle: `${platform}:${author.toLowerCase()}`, name: String(e?.name || author).slice(0, 200), text, url: /^https:\/\//.test(e?.url || "") ? String(e.url).slice(0, 500) : null, at: e?.at && !Number.isNaN(Date.parse(e.at)) ? new Date(e.at).toISOString() : new Date().toISOString(), email: normEmail(e?.email) } };
}

export async function receiveSocial({ orgId, event }) {
  const c = cleanSocialEvent(event);
  if (c.error) return { error: c.error, status: 400 };
  const v = c.value; const sentiment = quickSentiment(v.text);
  return upsertInboundContact({
    orgId, person: { name: v.name, email: v.email }, handle: v.handle, source: { kind: "SOCIAL", platform: v.platform },
    activity: { type: "SOCIAL", subject: `${v.platform} ${v.kind} from @${v.handle.split(":")[1]}`, body: v.text, at: v.at, extra: { social: { platform: v.platform, kind: v.kind, url: v.url, sentiment } } },
  }).then((r) => ({ ...r, sentiment }));
}

// ------------------------------------------------------------------ 6. email: replies in, opens tracked
export function openToken(secret, activityId) {
  return crypto.createHmac("sha256", secret).update(`crm-open:${activityId}`).digest("hex").slice(0, 24);
}
export function trackingSecret() { return process.env.CRM_TRACKING_SECRET || process.env.NEXTAUTH_SECRET || process.env.JWT_SECRET || ""; }

export function openPixelUrl(baseUrl, activityId) {
  const s = trackingSecret();
  if (!s || !baseUrl) return null;
  return `${baseUrl.replace(/\/$/, "")}/api/public/crm/open/${activityId}.${openToken(s, activityId)}.gif`;
}

export async function recordOpen({ activityId, token, now = new Date() }) {
  const s = trackingSecret();
  if (!s || !/^[a-f0-9]{24}$/.test(String(activityId)) || openToken(s, activityId) !== token) return { ok: false };
  const { crmActivities } = await getOrgCollections();
  await crmActivities.updateOne({ _id: toObjectId(activityId), type: "EMAIL" }, [{ $set: { opens: { $add: [{ $ifNull: ["$opens", 0] }, 1] }, openedAt: { $ifNull: ["$openedAt", now.toISOString()] }, lastOpenedAt: now.toISOString() } }]);
  return { ok: true };
}

/** Called after the support inbox has handled a message: a mail from a CRM contact also lands on their timeline. */
export async function logInboundEmail({ orgId, from, subject, text, messageId, at }) {
  const email = normEmail(from);
  if (!email) return { skipped: "no sender" };
  const { crmContacts, crmActivities } = await getOrgCollections();
  const contact = await crmContacts.findOne({ orgId: toObjectId(orgId), email, deletedAt: null });
  if (!contact) return { skipped: "not a CRM contact" };
  if (messageId && await crmActivities.findOne({ orgId: toObjectId(orgId), contactId: contact._id, messageId }, { projection: { _id: 1 } })) return { skipped: "already logged" };
  const now = new Date().toISOString();
  await crmActivities.insertOne({ orgId: toObjectId(orgId), contactId: contact._id, departmentId: contact.departmentId, dealId: null, type: "EMAIL_IN", subject: String(subject || "(no subject)").slice(0, 300), body: String(text || "").slice(0, 5000), at: at || now, messageId: messageId || null, createdByEmail: email, createdAt: now });
  return { logged: true, contactId: String(contact._id) };
}

// ------------------------------------------------------------------ 7. upsell and repeat-purchase suggestions
const LIVE_ORDER = { status: { $nin: ["CANCELLED", "DRAFT", "RETURNED"] } };

/** Pure: "customers who bought X also bought Y" + "buys every N days, due again". */
export function buildSuggestions({ contactOrders, allOrders, now = Date.now(), productNames = {} }) {
  const mine = new Set(); const history = {};
  for (const o of contactOrders) for (const l of o.lines || []) {
    const p = String(l.productId); mine.add(p);
    (history[p] ||= []).push(Date.parse(o.createdAt));
  }
  const together = {};
  for (const o of allOrders) {
    const ps = [...new Set((o.lines || []).map((l) => String(l.productId)))];
    if (!ps.some((p) => mine.has(p))) continue;
    for (const p of ps) if (!mine.has(p)) together[p] = (together[p] || 0) + 1;
  }
  const upsell = Object.entries(together).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([productId, n]) => ({ productId, name: productNames[productId] || null, reason: `Bought together with this customer's products in ${n} other orders` }));
  const repeat = [];
  for (const [productId, times] of Object.entries(history)) {
    const t = [...new Set(times)].filter(Number.isFinite).sort((a, b) => a - b);
    if (t.length < 2) continue;
    const gaps = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b);
    const every = gaps[Math.floor(gaps.length / 2)];
    if (every < DAY) continue;
    const dueAt = t[t.length - 1] + every;
    if (dueAt <= now + 7 * DAY) repeat.push({ productId, name: productNames[productId] || null, everyDays: Math.round(every / DAY), lastBought: new Date(t[t.length - 1]).toISOString().slice(0, 10), dueOn: new Date(dueAt).toISOString().slice(0, 10), overdue: dueAt < now });
  }
  repeat.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  return { upsell, repeat };
}

export async function suggestionsFor({ orgId, contactId }) {
  const c = await getOrgCollections();
  const org = toObjectId(orgId);
  const contactOrders = await c.salesOrders.find({ orgId: org, contactId: toObjectId(contactId), ...LIVE_ORDER }, { projection: { lines: 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(200).toArray();
  if (!contactOrders.length) return { upsell: [], repeat: [], note: "This customer has no orders yet." };
  const allOrders = await c.salesOrders.find({ orgId: org, ...LIVE_ORDER }, { projection: { lines: 1 } }).sort({ createdAt: -1 }).limit(3000).toArray();
  const names = {};
  for (const o of [...contactOrders, ...allOrders]) for (const l of o.lines || []) if (l.name || l.productName) names[String(l.productId)] = l.name || l.productName;
  return buildSuggestions({ contactOrders, allOrders, productNames: names });
}

// ------------------------------------------------------------------ 8. free enrichment from the company website
export function companyDomain(contact) {
  const fromSite = String(contact.website || "").replace(/^https?:\/\//i, "").split(/[/?#]/)[0].toLowerCase();
  if (fromSite && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(fromSite)) return fromSite.replace(/^www\./, "");
  const d = normEmail(contact.email)?.split("@")[1];
  return d && !FREE_MAIL.has(d) && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) ? d : null;
}

export function parseCompanyPage(html) {
  const pick = (re) => { const m = String(html).match(re); return m ? decode(m[1]).trim().slice(0, 300) : null; };
  const socials = {};
  for (const [k, re] of [["linkedin", /https:\/\/(?:www\.)?linkedin\.com\/company\/[A-Za-z0-9_.-]+/], ["facebook", /https:\/\/(?:www\.)?facebook\.com\/[A-Za-z0-9_.-]+/], ["instagram", /https:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9_.-]+/], ["x", /https:\/\/(?:www\.)?(?:x|twitter)\.com\/[A-Za-z0-9_]+/]]) {
    const m = String(html).match(re); if (m) socials[k] = m[0];
  }
  return {
    name: pick(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)/i) || pick(/<title[^>]*>([^<]+)<\/title>/i),
    description: pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i) || pick(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)/i),
    socials,
  };
}

export async function enrichContact({ orgId, contactId, fetchText }) {
  const { crmContacts } = await getOrgCollections();
  const contact = await crmContacts.findOne({ _id: toObjectId(contactId), orgId: toObjectId(orgId), deletedAt: null });
  if (!contact) return { error: "Contact not found.", status: 404 };
  const domain = companyDomain(contact);
  if (!domain) return { error: "No company website to read: add a business email or a website first (free email addresses like Gmail have no company site).", status: 400 };
  let html;
  try { html = await fetchText(`https://${domain}/`); } catch (e) { return { error: `Could not read ${domain}: ${e.message}`, status: 502 }; }
  const info = parseCompanyPage(html);
  const enrichment = { source: "company website (free)", domain, website: `https://${domain}`, ...info, at: new Date().toISOString() };
  const set = { enrichment, updatedAt: enrichment.at };
  if (!contact.company && info.name) set.company = info.name.split(/[|\-–:]/)[0].trim().slice(0, 200);
  if (!contact.website) set.website = enrichment.website;
  await crmContacts.updateOne({ _id: contact._id }, { $set: set });
  return { enrichment, filled: Object.keys(set).filter((k) => !["enrichment", "updatedAt"].includes(k)) };
}

// ------------------------------------------------------------------ one timeline across every channel
export function mergeTimeline(parts, limit = 300) {
  return parts.flat().filter((x) => x && x.at).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limit);
}

export async function contactTimeline({ orgId, contactId }) {
  const c = await getOrgCollections();
  const org = toObjectId(orgId); const cid = toObjectId(contactId);
  const contact = await c.crmContacts.findOne({ _id: cid, orgId: org });
  if (!contact) return { error: "Contact not found.", status: 404 };
  const { supportTickets } = await supportColl().catch(() => ({}));
  const email = normEmail(contact.email);
  const [acts, orders, tickets, sends] = await Promise.all([
    c.crmActivities.find({ orgId: org, contactId: cid }).sort({ at: -1 }).limit(200).toArray(),
    c.salesOrders.find({ orgId: org, contactId: cid }, { projection: { number: 1, status: 1, total: 1, currency: 1, channel: 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(50).toArray(),
    supportTickets ? supportTickets.find({ orgId: org, $or: [{ contactId: cid }, ...(email ? [{ "requester.email": email }] : [])] }, { projection: { number: 1, subject: 1, status: 1, channel: 1, createdAt: 1, complaint: 1, phoneCall: 1 } }).sort({ createdAt: -1 }).limit(50).toArray() : [],
    email ? marketingSends(org, email) : [],
  ]);
  const items = mergeTimeline([
    acts.map((a) => ({ at: a.at, channel: channelOf(a), kind: a.type, title: a.subject || a.type, text: a.body ? String(a.body).slice(0, 400) : null, opened: a.openedAt || null, sentiment: a.social?.sentiment || null, ref: String(a._id) })),
    orders.map((o) => ({ at: o.createdAt, channel: o.channel && o.channel !== "MANUAL" ? "online store" : "sales", kind: "ORDER", title: `Order ${o.number} (${o.status})`, text: o.total != null ? `${o.currency || ""} ${o.total}`.trim() : null, ref: String(o._id) })),
    tickets.map((t) => ({ at: t.createdAt, channel: t.channel === "PHONE" ? "phone" : t.channel === "EMAIL" ? "email" : "support", kind: t.complaint ? "COMPLAINT" : "TICKET", title: `${t.complaint ? "Complaint" : "Ticket"} ${t.number}: ${t.subject}`, text: t.status, ref: String(t._id) })),
    sends.map((s) => ({ at: s.sentAt || s.createdAt, channel: "marketing email", kind: "CAMPAIGN", title: s.subject || "Marketing email", text: s.clickedAt ? "clicked" : s.openedAt ? "opened" : s.status, ref: String(s._id) })),
  ]);
  const channels = {};
  for (const i of items) channels[i.channel] = (channels[i.channel] || 0) + 1;
  return { contact: { id: String(contact._id), name: contact.name, email: contact.email, phone: contact.phone, company: contact.company, type: contact.type, socialHandles: contact.socialHandles || [], enrichment: contact.enrichment || null }, channels, items };
}

function channelOf(a) {
  if (a.type === "SOCIAL") return a.social?.platform || "social";
  if (a.type === "EMAIL" || a.type === "EMAIL_IN") return "email";
  if (a.type === "CALL") return "phone";
  if (a.type === "FORM") return "website";
  if (a.type === "MEETING") return "meeting";
  return "note";
}

async function marketingSends(org, email) {
  try {
    const { engagementCollections } = await import("../engagement/store.js");
    const { marketing } = await engagementCollections();
    return marketing.find({ orgId: org, kind: "send", email }, { projection: { subject: 1, status: 1, sentAt: 1, createdAt: 1, openedAt: 1, clickedAt: 1 } }).sort({ createdAt: -1 }).limit(50).toArray();
  } catch { return []; }
}

// ------------------------------------------------------------------ AI-personalised, well-timed sequence emails
/** The UTC hour this person most often opens email, from at least 3 past opens; null when we don't know yet. */
export function bestSendHour(openTimes) {
  const hours = (openTimes || []).map((t) => new Date(t).getUTCHours()).filter(Number.isFinite);
  if (hours.length < 3) return null;
  const n = Array(24).fill(0);
  for (const h of hours) n[h]++;
  return n.indexOf(Math.max(...n));
}

/** Moves a send time forward (never back, at most 23 hours) to the person's best hour. */
export function alignToHour(date, hour) {
  if (hour === null || hour === undefined) return date;
  const d = new Date(date);
  const out = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour, 0, 0));
  if (out < d) out.setUTCDate(out.getUTCDate() + 1);
  return out;
}

/** One short opening line written for this person. On any AI problem the email goes out unchanged. */
export async function personalisedOpening({ step, person, callModel, model }) {
  if (!callModel) return null;
  try {
    const r = await callModel({
      model, timeoutMs: 15000,
      system: "You write ONE friendly opening sentence (max 30 words) for a business email. Use only the facts given. No greeting line, no sign-off, no promises, prices or claims not in the facts. Plain text.",
      contents: [{ role: "user", parts: [{ text: JSON.stringify({ emailSubject: step.subject, recipient: { name: person.name || null, company: person.company || null }, recentHistory: person.history || [] }) }] }],
      config: { maxOutputTokens: 80, temperature: 0.6 },
    });
    const line = String(r?.text || "").replace(/\s+/g, " ").trim();
    return line && line.length <= 300 && !/https?:\/\//i.test(line) ? line : null;
  } catch { return null; }
}

function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function decode(s) { return String(s).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">"); }

// ------------------------------------------------------------------ 8b. the customer's own lead-generation tool
// Any tool with a web API (Apollo, Hunter, Clay, People Data Labs, a Zapier/Make hook...): the customer saves the
// tool's address and their own key (kept encrypted in the workflow credential store), and maps which answer fields
// fill which contact fields. Inaya pays nothing and never sees the key in plain text outside the call.
export const ENRICH_TARGETS = ["company", "title", "phone", "website", "linkedin", "industry", "employees", "country", "city"];

export function validateEnrichConnector(c) {
  let u;
  try { u = new URL(String(c?.url || "")); } catch { return { error: "Enter the tool's full https web address." }; }
  if (u.protocol !== "https:") return { error: "The address must start with https://." };
  const method = c.method === "GET" ? "GET" : "POST";
  const map = {};
  for (const [k, v] of Object.entries(c?.map || {})) if (ENRICH_TARGETS.includes(k) && /^[A-Za-z0-9_.\[\]-]{1,120}$/.test(String(v))) map[k] = String(v);
  if (!Object.keys(map).length) return { error: "Map at least one answer field to a contact field." };
  if (c.credentialId && !/^[a-f0-9]{24}$/.test(String(c.credentialId))) return { error: "Pick a saved key." };
  return { connector: { name: String(c.name || u.hostname).slice(0, 60), url: u.toString(), method, credentialId: c.credentialId || null, map, overwrite: !!c.overwrite } };
}

/** Reads "data.person.title" or "results[0].phone" from a JSON answer. */
export function pickPath(obj, path) {
  let cur = obj;
  for (const part of String(path).replace(/\[(\d+)\]/g, ".$1").split(".")) {
    if (cur == null) return null;
    cur = cur[part];
  }
  return cur == null || typeof cur === "object" ? null : String(cur).slice(0, 300);
}

export function enrichRequest(connector, contact) {
  const q = { email: contact.email || "", name: contact.name || "", company: contact.company || "", domain: companyDomain(contact) || "", phone: contact.phone || "" };
  if (connector.method === "GET") {
    const u = new URL(connector.url);
    for (const [k, v] of Object.entries(q)) if (v) u.searchParams.set(k, v);
    return { url: u.toString(), init: { method: "GET", headers: { accept: "application/json" } } };
  }
  return { url: connector.url, init: { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(q) } };
}

export function authHeaders(provider, secret) {
  if (provider === "http_bearer") return { authorization: `Bearer ${secret.token}` };
  if (provider === "http_header") return { [String(secret.headerName).toLowerCase()]: String(secret.value) };
  if (provider === "http_basic") return { authorization: `Basic ${Buffer.from(`${secret.username}:${secret.password}`).toString("base64")}` };
  return {};
}

export async function enrichWithTool({ orgId, contactId, fetchImpl = null, actorEmail }) {
  const { orgs, crmContacts } = await getOrgCollections();
  const org = await orgs.findOne({ _id: toObjectId(orgId) }, { projection: { crmSettings: 1 } });
  const connector = org?.crmSettings?.enrichConnector;
  if (!connector) return { error: "Connect your lead tool first (CRM settings, Enrichment).", status: 400 };
  const contact = await crmContacts.findOne({ _id: toObjectId(contactId), orgId: toObjectId(orgId), deletedAt: null });
  if (!contact) return { error: "Contact not found.", status: 404 };
  const { safeFetchText } = await import("../workflows/http.js");
  const req = enrichRequest(connector, contact);
  const host = new URL(req.url).hostname;
  if (connector.credentialId) {
    const { resolveCredential } = await import("../workflows/credentials.js");
    const cred = await resolveCredential({ orgId, credentialId: connector.credentialId, host, providerWanted: ["http_bearer", "http_header", "http_basic"], actorEmail });
    if (cred.error) return { error: cred.error, status: cred.status || 400 };
    Object.assign(req.init.headers, authHeaders(cred.provider, cred.secret));
  }
  let data;
  try {
    const res = await (fetchImpl || safeFetchText)(req.url, { method: req.init.method, headers: req.init.headers, body: req.init.body || null });
    if (!res.ok) return { error: `${connector.name} answered ${res.status}.`, status: 502 };
    data = JSON.parse(res.text);
  } catch (e) { return { error: `${connector.name} could not be reached: ${e.message}`, status: 502 }; }
  const found = {};
  for (const [field, path] of Object.entries(connector.map)) { const v = pickPath(data, path); if (v) found[field] = v; }
  const now = new Date().toISOString();
  const set = { "enrichment.tool": { source: connector.name, at: now, found }, updatedAt: now };
  for (const f of ["company", "phone", "website"]) if (found[f] && (connector.overwrite || !contact[f])) set[f] = found[f];
  await crmContacts.updateOne({ _id: contact._id }, { $set: set });
  return { source: connector.name, found, filled: ["company", "phone", "website"].filter((f) => set[f]) };
}
