// src/lib/priceQuotes.js -- saved price quotes for the pricing calculator's handoff (Pricing calculator SOW, 28 Dec 2026).
// A buyer who goes on to pay or to send a request gets a short reference (IQ-XXXXXX). The configuration, the exact amount,
// the price-list version and the route are saved under it, so Admin sees what was chosen and the payment can be matched.
// Stored in calendar_records (kind "price_quote"): the live database has no room for a new collection.
// Saving a quote or opening Payoneer never marks anything paid: activation stays on /admin/billing.

import { connectToDatabase } from "./mongodb.js";
import { quote, CATALOG_VERSION } from "./priceQuote.js";
import { publicBuyLinks } from "./invoicing.js";

const KIND = "price_quote";
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
const newRef = () => "IQ-" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
const col = async () => (await connectToDatabase()).db.collection("calendar_records");

/** The quote plus where it can be paid: { quote, payLink } with route "assisted" when a card link is missing. */
export async function quoteWithRoute(selection) {
  const q = quote(selection);
  if (q.route !== "buy") return { quote: q, payLink: "" };
  const link = (await publicBuyLinks().catch(() => ({})))[q.selection.currency] || "";
  if (link) return { quote: q, payLink: link };
  return { quote: { ...q, route: "assisted", reason: `Card payment in ${q.selection.currency} is not open right now. Send your selection and we will reply with how to pay.` }, payLink: "" };
}

/** Saves the selection under a new reference, after pricing it again on the server (never trusting a total from the page). */
export async function saveQuote({ selection, email = null }) {
  const { quote: q, payLink } = await quoteWithRoute(selection);
  if (q.status === "invalid") return { error: q.reason, status: 400 };
  const c = await col();
  let ref = newRef(); for (let i = 0; i < 5 && (await c.findOne({ kind: KIND, ref }, { projection: { _id: 1 } })); i++) ref = newRef();
  const cleanEmail = typeof email === "string" && /^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email.trim()) ? email.trim().toLowerCase() : null;
  const doc = {
    kind: KIND, orgId: null, ref, createdAt: new Date(), status: "quoted", email: cleanEmail,
    selection: q.selection, packageName: q.packageName, currency: q.selection.currency, route: q.route, quoteStatus: q.status, reason: q.reason || null,
    lines: q.lines, setup: q.setup, dueToday: q.dueToday, recurring: q.recurring, nowIncluded: q.nowIncluded, catalogVersion: CATALOG_VERSION,
  };
  await c.insertOne(doc);
  return { ref, quote: q, payLink };
}

export async function getQuote(ref) {
  if (typeof ref !== "string" || !/^IQ-[A-Z2-9]{6}$/.test(ref.trim().toUpperCase())) return null;
  return (await col()).findOne({ kind: KIND, ref: ref.trim().toUpperCase() }, { projection: { _id: 0 } });
}

/** Admin: the latest saved quotes, newest first, with whether today's prices still give the same total. */
export async function listQuotes(limit = 100) {
  const rows = await (await col()).find({ kind: KIND }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(Math.min(500, Math.max(1, limit))).toArray();
  return rows.map((r) => ({ ...r, priceChanged: r.catalogVersion !== CATALOG_VERSION && quote(r.selection).dueToday !== r.dueToday }));
}

/** A request sent from a quote: the quote is marked, never paid. */
export async function markQuoteRequested(ref, orgId) {
  if (!ref) return;
  await (await col()).updateOne({ kind: KIND, ref: String(ref).toUpperCase(), status: "quoted" }, { $set: { status: "requested", requestedAt: new Date(), requestOrgId: orgId || null } });
}
