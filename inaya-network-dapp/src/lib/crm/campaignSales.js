// src/lib/crm/campaignSales.js -- which sales came from which campaign.
// Email campaigns come from Email Campaigns (`marketing_records`). Anything else -- a flyer, a fair, a Facebook advert -- is a
// `crm_camp` record in `calendar_records`; the same record keeps the cost of an email campaign (same id).
// How a sale is linked: (1) a won deal that names the campaign, chosen by hand or taken from the customer's last click; (2) an order
// or shop sale of a customer who clicked the email in the 30 days before. The last click wins. A customer whose won deal already
// counts for a campaign never counts again there with an order, so nothing is added up twice.
import { getOrgCollections, canManageOrg, canAccessDepartment } from "../orgs.js";
import { canViewCampaigns, engagementCollections } from "../engagement/store.js";
import { ccol, oid, sid, clean, fail, nowIso, audit } from "../commerce/store.js";
import { isDate, r2, usd, today } from "../erp/kit.js";
import { getAccessibleScope } from "../document-permissions.js";
import { leadsSales } from "./forecast.js";

export const CAMP = "crm_camp"; export const WINDOW_DAYS = 30; const DAY = 86400000;
export const CHANNELS = ["EMAIL", "SOCIAL", "SEARCH_ADS", "PRINT", "EVENT", "REFERRAL", "PHONE", "OTHER"];
const SOLD = ["CONFIRMED", "BACKORDERED", "FULFILLED", "INVOICED", "COMPLETED"]; const low = (e) => String(e || "").toLowerCase();

export async function campaignExists(orgId, id) { const _id = oid(id); if (!_id) return false; const { marketing } = await engagementCollections(); return !!(await marketing.findOne({ _id, orgId: oid(orgId), kind: "campaign" }, { projection: { _id: 1 } })) || !!(await (await ccol()).findOne({ _id, orgId: oid(orgId), kind: CAMP }, { projection: { _id: 1 } })); }
export async function campaignNames(orgId, ids) {
  const list = [...new Set(ids.map(sid))].map(oid).filter(Boolean); if (!list.length) return {}; const { marketing } = await engagementCollections(); const q = { orgId: oid(orgId), _id: { $in: list } };
  const [a, b] = await Promise.all([marketing.find({ ...q, kind: "campaign" }, { projection: { name: 1 } }).toArray(), (await ccol()).find({ ...q, kind: CAMP, name: { $ne: null } }, { projection: { name: 1 } }).toArray()]); return Object.fromEntries([...b, ...a].map((x) => [sid(x._id), x.name]));
}
export async function listCampaignChoices(orgId) {
  const { marketing } = await engagementCollections(); const o = oid(orgId);
  const [mails, own] = await Promise.all([marketing.find({ orgId: o, kind: "campaign", "stats.sent": { $gt: 0 } }, { projection: { name: 1 } }).sort({ _id: -1 }).limit(200).toArray(), (await ccol()).find({ orgId: o, kind: CAMP, name: { $ne: null }, archived: { $ne: true } }, { projection: { name: 1, channel: 1 } }).sort({ _id: -1 }).limit(200).toArray()]);
  return [...own.map((x) => ({ id: sid(x._id), name: x.name, channel: x.channel })), ...mails.map((x) => ({ id: sid(x._id), name: x.name, channel: "EMAIL" }))];
}
/** The campaign email this customer clicked last, if that was in the last 30 days. */
export async function lastClick({ orgId, contact, now = Date.now() }) {
  if (!contact) return null; const { marketing } = await engagementCollections(); const since = new Date(now - WINDOW_DAYS * DAY).toISOString(); const who = [{ contactId: contact._id }, ...(contact.email ? [{ email: low(contact.email) }] : [])];
  const s = await marketing.find({ orgId: oid(orgId), kind: "send", campaignId: { $ne: null }, clickedAt: { $gte: since }, $or: who }, { projection: { campaignId: 1, clickedAt: 1 } }).sort({ clickedAt: -1 }).limit(1).next(); if (!s) return null;
  const id = sid(s.campaignId); const name = (await campaignNames(orgId, [id]))[id]; return name ? { campaignId: id, name, clickedAt: s.clickedAt } : null;
}
export async function saveCampaign({ orgId, membership, actorEmail, input = {} }) {
  if (!leadsSales(membership)) return fail("Only a manager can add campaigns or costs.", 403);
  const c = await ccol(); const o = oid(orgId); const _id = input.id ? oid(input.id) : null; const old = _id ? await c.findOne({ _id, orgId: o, kind: CAMP }) : null; let mail = null;
  if (input.id && !old?.name) { const { marketing } = await engagementCollections(); mail = _id && (await marketing.findOne({ _id, orgId: o, kind: "campaign" }, { projection: { name: 1 } })); if (!mail) return fail("Campaign not found.", 404); }
  const num = input.cost === undefined ? old?.cost ?? null : input.cost === null || input.cost === "" ? null : input.cost; if (num !== null && !(Number.isFinite(num) && num >= 0 && num <= 1e12)) return fail("The cost must be a number, zero or more.");
  const doc = { cost: num === null ? null : r2(num), updatedAt: nowIso() };
  if (!mail) {
    doc.name = clean(input.name ?? old?.name, 120); if (doc.name.length < 2) return fail("Give the campaign a name."); doc.channel = input.channel ?? old?.channel ?? "OTHER"; if (!CHANNELS.includes(doc.channel) || doc.channel === "EMAIL") return fail("Choose where the campaign ran.");
    doc.startedOn = input.startedOn === undefined ? old?.startedOn || today() : input.startedOn; if (!(typeof doc.startedOn === "string" && isDate(doc.startedOn))) return fail("The start date isn't valid."); doc.archived = input.archived === undefined ? !!old?.archived : input.archived === true;
    if (!old && (await c.countDocuments({ orgId: o, kind: CAMP })) >= 1000) return fail("At most 1,000 campaigns.");
  } else doc.name = null;
  let id = _id; if (_id) await c.updateOne({ _id, orgId: o, kind: CAMP }, { $set: doc, $setOnInsert: { createdBy: actorEmail, createdAt: nowIso() } }, { upsert: true }); else id = (await c.insertOne({ orgId: o, kind: CAMP, ...doc, createdBy: actorEmail, createdAt: nowIso() })).insertedId;
  await audit({ orgId, actorEmail, recordType: "SALES_CAMPAIGN", recordId: id, action: old || mail ? "SALES_CAMPAIGN_CHANGED" : "SALES_CAMPAIGN_ADDED", metadata: { name: doc.name || mail?.name, cost: doc.cost } });
  return { campaign: { id: sid(id), name: doc.name || mail?.name, cost: doc.cost } };
}

/** Every campaign with its cost, clicks, deals, orders and what came back for the money. */
export async function campaignSales({ orgId, membership, email, days = 365 }) {
  if (!leadsSales(membership) && !canViewCampaigns(membership)) return fail("Managers and the marketing team can see this.", 403);
  const n = Math.floor(Number(days)); if (!(n >= 1 && n <= 1095)) return fail("Choose a period of up to three years."); const o = oid(orgId); const since = new Date(Date.now() - n * DAY).toISOString(); const { marketing } = await engagementCollections(); const { salesOrders, crmContacts } = await getOrgCollections();
  const [mails, own, sends, { visibleDeals }] = await Promise.all([
    marketing.find({ orgId: o, kind: "campaign", "stats.sent": { $gt: 0 } }, { projection: { name: 1, stats: 1, updatedAt: 1 } }).sort({ _id: -1 }).limit(1000).toArray(), (await ccol()).find({ orgId: o, kind: CAMP }).limit(2000).toArray(),
    marketing.find({ orgId: o, kind: "send", campaignId: { $ne: null }, clickedAt: { $gte: since } }, { projection: { email: 1, contactId: 1, campaignId: 1, clickedAt: 1 } }).limit(50000).toArray(), getAccessibleScope({ orgId, membership, email, only: ["visibleDeals"] })]);
  const costs = new Map(own.map((x) => [sid(x._id), x.cost ?? null])); const base = (x) => ({ ...x, cost: costs.get(x.id) ?? null, deals: 0, openValue: 0, wonDeals: 0, wonValue: 0, orders: 0, orderValue: 0, customers: new Set() });
  const rows = new Map([...own.filter((x) => x.name && !x.archived).map((x) => base({ id: sid(x._id), name: x.name, channel: x.channel, startedOn: x.startedOn, sent: null, clicked: null })), ...mails.map((x) => base({ id: sid(x._id), name: x.name, channel: "EMAIL", startedOn: null, sent: x.stats?.sent || 0, clicked: x.stats?.clicked || 0 }))].map((x) => [x.id, x]));
  const wonBy = new Set();
  for (const d of visibleDeals) { const r = d.campaignId && rows.get(sid(d.campaignId)); if (!r || (d.closedAt || d.createdAt) < since) continue; const v = Number.isFinite(d.value) ? d.value : 0; r.deals += 1; if (d.status === "WON") { r.wonDeals += 1; r.wonValue += v; r.customers.add(sid(d.contactId)); wonBy.add(`${r.id}|${sid(d.contactId)}`); } else if (d.status !== "LOST") r.openValue += v; }
  // orders after a click
  const clicksOf = new Map(); const byMail = new Map(); for (const s of sends) if (s.contactId) (clicksOf.get(sid(s.contactId)) || clicksOf.set(sid(s.contactId), []).get(sid(s.contactId))).push(s); else (byMail.get(low(s.email)) || byMail.set(low(s.email), []).get(low(s.email))).push(s);
  if (byMail.size) for (const c of await crmContacts.find({ orgId: o, email: { $in: [...byMail.keys()] }, deletedAt: null }, { projection: { email: 1 } }).toArray()) clicksOf.set(sid(c._id), [...(clicksOf.get(sid(c._id)) || []), ...byMail.get(low(c.email))]);
  let left = 0; const rate = new Map(); const inUsd = async (v, cur) => { const k = String(cur || "USD").toUpperCase(); if (!rate.has(k)) { const u = await usd(1000000, k, today()); rate.set(k, u.error ? null : u.usd / 1000000); } return rate.get(k) === null ? null : v * rate.get(k); };
  if (clicksOf.size) for (const s of await salesOrders.find({ orgId: o, contactId: { $in: [...clicksOf.keys()].map(oid) }, status: { $in: SOLD }, deletedAt: { $in: [null] }, "onlinePayment.state": { $nin: ["AWAITING_PAYMENT", "PENDING_BANK_TRANSFER"] }, createdAt: { $gte: since } }, { projection: { contactId: 1, channel: 1, departmentId: 1, createdAt: 1, completedAt: 1, totals: 1, refundedMinor: 1, total: 1, subtotal: 1, currency: 1 } }).limit(50000).toArray()) {
    if (!canManageOrg(membership) && s.departmentId && !canAccessDepartment(membership, s.departmentId)) continue; const at = s.completedAt || s.createdAt; const t = Date.parse(at);
    const k = clicksOf.get(sid(s.contactId)).filter((x) => x.clickedAt <= at && t - Date.parse(x.clickedAt) <= WINDOW_DAYS * DAY).sort((a, b) => (a.clickedAt < b.clickedAt ? 1 : -1))[0]; const r = k && rows.get(sid(k.campaignId)); if (!r || wonBy.has(`${r.id}|${sid(s.contactId)}`)) continue;
    const v = await inUsd(s.totals?.totalMinor !== undefined ? (s.totals.totalMinor - (s.refundedMinor || 0)) / 100 : s.total ?? s.subtotal ?? 0, s.currency); if (v === null) { left += 1; continue; } r.orders += 1; r.orderValue += v; r.customers.add(sid(s.contactId));
  }
  const out = [...rows.values()].map((r) => { const earned = r2(r.wonValue + r.orderValue); return { ...r, openValue: r2(r.openValue), wonValue: r2(r.wonValue), orderValue: r2(r.orderValue), customers: r.customers.size, earned, back: r.cost ? r2(earned / r.cost) : null }; }).sort((a, b) => b.earned - a.earned || b.openValue - a.openValue);
  const add = (k) => r2(out.reduce((s, r) => s + (r[k] || 0), 0)); return { days: n, windowDays: WINDOW_DAYS, campaigns: out, total: { cost: add("cost"), openValue: add("openValue"), wonValue: add("wonValue"), orderValue: add("orderValue"), earned: add("earned") }, leftOut: left, can: { edit: leadsSales(membership) } };
}
