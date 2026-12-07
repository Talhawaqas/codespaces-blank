// src/lib/hospitality/kitchen.js -- Kitchen display (KDS) and table ordering (owner decision, Dec 2026).
//
// Kitchen tickets come from two places:
//   - a POS sale of a dish whose till product is linked to a menu item (src/lib/hospitality/menu.js), after the sale is saved;
//   - a guest ordering from the QR code on their table (public, no sign-in). The guest does NOT pay online: the order goes to
//     the kitchen and the bill is settled at the till as usual.
// Tickets move NEW -> PREPARING -> READY -> SERVED (or CANCELLED by staff). Prices on a table order are worked out here from
// the published menu, never taken from the guest's browser. Tickets live in the existing hospitality collection.
import { randomBytes } from "node:crypto";
import { getOrgCollections, toObjectId } from "../orgs.js";
import { hcol, KINDS, CAN, fail, clean, nowIso, oid, sid, intIn, logH, emitH, requireLocation, notifyRoles, nextNumber, ensureHospitalityIndexes } from "./store.js";
import { appUrl } from "../engagement/messages.js";

export const TICKET_FLOW = { NEW: ["PREPARING", "CANCELLED"], PREPARING: ["READY", "CANCELLED"], READY: ["SERVED"], SERVED: [], CANCELLED: [] };
export const OPEN_TICKETS = ["NEW", "PREPARING", "READY"];
const MAX_LINES = 30;

const ticketView = (t, now = Date.now()) => ({
  id: sid(t._id), number: t.number, source: t.source, status: t.status, locationId: sid(t.locationId), table: t.tableLabel || null, guestName: t.guestName || null,
  saleNumber: t.saleNumber || null, lines: t.lines, note: t.note || null, totalMinor: t.totalMinor ?? null, currency: t.currency || null, paid: t.source === "POS",
  createdAt: t.createdAt, updatedAt: t.updatedAt, ageMinutes: Math.max(0, Math.floor((now - Date.parse(t.createdAt)) / 60000)), history: t.history || [],
});

async function insertTicket(orgId, doc) {
  await ensureHospitalityIndexes();
  const c = await hcol(); const org = toObjectId(orgId);
  const prior = await c.findOne({ orgId: org, kind: KINDS.ticket, ticketKey: doc.ticketKey });
  if (prior) return { ticket: prior, repeated: true };
  const number = await nextNumber(orgId, "kitchen_ticket");
  const t = { orgId: org, kind: KINDS.ticket, status: "NEW", number, createdAt: nowIso(), updatedAt: nowIso(), history: [{ status: "NEW", at: nowIso(), by: doc.createdBy || null }], ...doc };
  try { t._id = (await c.insertOne(t)).insertedId; } catch (e) {
    if (e?.code === 11000) return { ticket: await c.findOne({ orgId: org, kind: KINDS.ticket, ticketKey: doc.ticketKey }), repeated: true };
    throw e;
  }
  emitH(orgId, "kitchen.ticket_created", String(t._id), { number, source: t.source, table: t.tableLabel || null });
  notifyRoles({ orgId, locationId: t.locationId, roles: ["kitchen"], title: `New ${t.source === "TABLE" ? `table ${t.tableLabel} ` : ""}order #${number}`, body: t.lines.map((l) => `${l.quantity} x ${l.name}`).join(", ").slice(0, 200), type: "kitchen_ticket", sourceId: t._id, actionUrl: "/business?view=hospitality&section=kitchen" });
  return { ticket: t };
}

/** After a POS sale is saved: one kitchen ticket for the dishes linked to menu items. Never affects the sale itself. */
export async function ticketFromSale({ orgId, sale }) {
  try {
    const ids = (sale.lines || []).filter((l) => l.productType === "NON_STOCK").map((l) => l.productId);
    if (!ids.length) return null;
    const { products } = await getOrgCollections();
    const linked = new Set((await products.find({ _id: { $in: ids }, orgId: toObjectId(orgId), recipeMenuItemId: { $exists: true } }, { projection: { _id: 1 } }).toArray()).map((p) => String(p._id)));
    const lines = sale.lines.filter((l) => linked.has(String(l.productId))).map((l) => ({ name: l.name, quantity: l.quantity, options: [], note: l.note || null }));
    if (!lines.length) return null;
    const c = await hcol();
    const loc = await c.findOne({ orgId: toObjectId(orgId), kind: KINDS.location, warehouseId: sale.warehouseId, deletedAt: null });
    if (!loc) return null; // no restaurant location uses this till's warehouse
    const r = await insertTicket(orgId, { ticketKey: `sale:${sid(sale._id)}`, source: "POS", locationId: loc._id, saleNumber: sale.saleNumber, lines, createdBy: sale.cashierEmail || null });
    return r.ticket;
  } catch (e) { console.error("kitchen ticket from sale failed:", e?.message); return null; }
}

export async function listTickets({ orgId, membership, locationId, includeDone = false, now = Date.now() }) {
  if (!CAN.kitchen(membership)) return fail("You don't have access to the kitchen display.", 403);
  const got = await requireLocation(orgId, membership, locationId); if (got.error) return got;
  const c = await hcol(); const org = toObjectId(orgId);
  const open = await c.find({ orgId: org, kind: KINDS.ticket, locationId: got.location._id, status: { $in: OPEN_TICKETS } }).sort({ createdAt: 1 }).limit(200).toArray();
  const done = includeDone ? await c.find({ orgId: org, kind: KINDS.ticket, locationId: got.location._id, status: { $in: ["SERVED", "CANCELLED"] }, updatedAt: { $gte: new Date(now - 3 * 3600000).toISOString() } }).sort({ updatedAt: -1 }).limit(50).toArray() : [];
  return { tickets: open.map((t) => ticketView(t, now)), done: done.map((t) => ticketView(t, now)), flow: TICKET_FLOW, can: { cancel: CAN.kitchen(membership) } };
}

export async function moveTicket({ orgId, membership, actorEmail, id, to, reason }) {
  if (!CAN.kitchen(membership)) return fail("You don't have access to the kitchen display.", 403);
  const c = await hcol(); const org = toObjectId(orgId);
  const t = await c.findOne({ _id: oid(id), orgId: org, kind: KINDS.ticket });
  if (!t) return fail("Ticket not found.", 404);
  const got = await requireLocation(orgId, membership, sid(t.locationId)); if (got.error) return got;
  if (!(TICKET_FLOW[t.status] || []).includes(to)) return fail(`A ${t.status.toLowerCase()} ticket can't move to ${String(to).toLowerCase()}.`, 409);
  if (to === "CANCELLED" && !clean(reason, 200)) return fail("Say why the order is cancelled.");
  const step = { status: to, at: nowIso(), by: actorEmail, ...(to === "CANCELLED" ? { reason: clean(reason, 200) } : {}) };
  const r = await c.findOneAndUpdate({ _id: t._id, status: t.status }, { $set: { status: to, updatedAt: step.at }, $push: { history: step } }, { returnDocument: "after" });
  const doc = r?.value !== undefined ? r.value : r;
  if (!doc) return fail("Someone else just updated this ticket. Refresh and try again.", 409);
  if (to === "CANCELLED") await logH({ orgId, recordType: "KITCHEN_TICKET", recordId: t._id, actorEmail, action: "KITCHEN_TICKET_CANCELLED", previousState: t.status, newState: to, metadata: { number: t.number, reason: step.reason } });
  if (to === "READY") emitH(orgId, "kitchen.ticket_ready", `${t._id}:ready`, { number: t.number, table: t.tableLabel || null });
  return { ticket: ticketView(doc) };
}

// ---- table ordering (QR on the table) ----
export async function tableOrderLink({ orgId, membership, actorEmail, locationId, tableId, action = "get" }) {
  if (!CAN.manage(membership)) return fail("Only a manager can set up table ordering.", 403);
  const got = await requireLocation(orgId, membership, locationId); if (got.error) return got;
  await ensureHospitalityIndexes();
  const c = await hcol();
  const t = await c.findOne({ _id: oid(tableId), orgId: toObjectId(orgId), kind: KINDS.table, locationId: got.location._id, deletedAt: null });
  if (!t) return fail("Table not found.", 404);
  let token = t.orderToken || null;
  if (action === "off") token = null;
  else if (action === "new" || (action === "on" && !token)) token = randomBytes(18).toString("base64url");
  if (token !== (t.orderToken || null)) {
    await c.updateOne({ _id: t._id }, token ? { $set: { orderToken: token } } : { $unset: { orderToken: "" } });
    await logH({ orgId, recordType: "TABLE", recordId: t._id, actorEmail, action: token ? "TABLE_ORDERING_LINK_SET" : "TABLE_ORDERING_OFF", metadata: { table: t.label, replaced: !!t.orderToken } });
  }
  return { table: t.label, enabled: !!token, url: token ? `${appUrl()}/order/${token}` : null };
}

async function byOrderToken(token) {
  if (typeof token !== "string" || token.length < 20 || token.length > 60) return null;
  const c = await hcol();
  const table = await c.findOne({ kind: KINDS.table, orderToken: token, deletedAt: null });
  if (!table || table.active === false) return null;
  const loc = await c.findOne({ _id: table.locationId, orgId: table.orgId, kind: KINDS.location, deletedAt: null });
  if (!loc) return null;
  const { orgs } = await getOrgCollections();
  const org = await orgs.findOne({ _id: table.orgId }, { projection: { name: 1 } });
  return org ? { table, loc, org } : null;
}

async function orderableItems(orgId, locationId) {
  const c = await hcol();
  const items = await c.find({ orgId, kind: KINDS.item, status: "active" }).sort({ displayOrder: 1, name: 1 }).limit(1000).toArray();
  return items.filter((i) => !(i.locationIds || []).length || i.locationIds.some((l) => String(l) === String(locationId)));
}

export async function publicTableMenu(token) {
  const f = await byOrderToken(token);
  if (!f) return fail("This table's ordering link isn't active. Please ask a member of staff.", 404);
  const { table, loc, org } = f;
  const c = await hcol();
  const [items, cats] = await Promise.all([orderableItems(table.orgId, loc._id), c.find({ orgId: table.orgId, kind: KINDS.category, deletedAt: null }).sort({ order: 1, name: 1 }).limit(300).toArray()]);
  const { ALLERGEN_DISCLAIMER } = await import("./menu.js");
  return {
    business: loc.senderName || org.name, location: loc.name, table: table.label, currency: loc.currency || items[0]?.currency || null,
    categories: cats.filter((x) => items.some((i) => String(i.categoryId) === String(x._id))).map((x) => ({ id: sid(x._id), name: x.name })),
    items: items.map((i) => ({ id: sid(i._id), categoryId: sid(i.categoryId), name: i.name, description: i.description || null, priceMinor: i.priceMinor, currency: i.currency, allergens: i.allergens || [], dietary: i.dietary || [], modifiers: i.modifiers || [] })),
    disclaimer: ALLERGEN_DISCLAIMER, payNote: "Order here and pay at the till or with your server when you're ready.",
  };
}

/** Pure: checks a guest's lines against the published menu and prices them. */
export function priceTableOrder(lines, itemsById) {
  if (!Array.isArray(lines) || !lines.length) return { error: "Your order is empty." };
  if (lines.length > MAX_LINES) return { error: `At most ${MAX_LINES} lines per order.` };
  const out = []; let total = 0; let currency = null;
  for (const l of lines) {
    const item = itemsById.get(String(l?.itemId));
    if (!item) return { error: "Something on your order is no longer available. Please refresh the menu." };
    const quantity = intIn(l.quantity, 1, 20); if (quantity === null) return { error: `Choose between 1 and 20 of ${item.name}.` };
    if (currency && item.currency !== currency) return { error: "Items with different currencies can't be ordered together." };
    currency = item.currency;
    const chosen = Array.isArray(l.options) ? l.options.slice(0, 40) : []; const options = []; let unit = item.priceMinor;
    for (const g of item.modifiers || []) {
      const picks = chosen.filter((x) => x?.group === g.name).map((x) => g.options.find((o) => o.name === x?.option)).filter(Boolean);
      if (g.required && !picks.length) return { error: `Choose a ${g.name.toLowerCase()} for ${item.name}.` };
      if (!g.multiple && picks.length > 1) return { error: `Choose only one ${g.name.toLowerCase()} for ${item.name}.` };
      for (const p of picks) { unit += p.priceDeltaMinor; options.push(`${g.name}: ${p.name}`); }
    }
    if (chosen.some((x) => !(item.modifiers || []).some((g) => g.name === x?.group && g.options.some((o) => o.name === x?.option)))) return { error: `One of the choices for ${item.name} isn't available.` };
    total += unit * quantity;
    out.push({ itemId: item._id, name: item.name, quantity, options, unitMinor: unit, note: clean(l.note, 140) || null });
  }
  return { lines: out, totalMinor: total, currency };
}

export async function publicTableOrder(token, body = {}) {
  const f = await byOrderToken(token);
  if (!f) return fail("This table's ordering link isn't active. Please ask a member of staff.", 404);
  if (body.website) return { ok: true, number: null }; // honeypot
  const idem = clean(body.idempotencyKey, 80); if (!idem) return fail("Missing request id. Reload the page and try again.");
  const { table, loc } = f;
  const items = await orderableItems(table.orgId, loc._id);
  const priced = priceTableOrder(body.lines, new Map(items.map((i) => [String(i._id), i])));
  if (priced.error) return fail(priced.error);
  const r = await insertTicket(String(table.orgId), { ticketKey: `table:${sid(table._id)}:${idem}`, source: "TABLE", locationId: loc._id, tableId: table._id, tableLabel: table.label,
    guestName: clean(body.name, 60) || null, note: clean(body.note, 300) || null, lines: priced.lines, totalMinor: priced.totalMinor, currency: priced.currency, createdBy: null });
  return { ok: true, number: r.ticket.number, totalMinor: r.ticket.totalMinor, currency: r.ticket.currency, table: table.label, repeated: !!r.repeated, payNote: "Your order has gone to the kitchen. Please pay at the till or with your server." };
}
