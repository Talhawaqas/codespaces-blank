// src/lib/hospitality/deposits.js -- card deposits for online restaurant bookings (owner decision 8 Dec 2026).
//
// The deposit is paid through the restaurant's OWN Stripe or Safepay account, set up once in Online Store settings
// (the same keys and webhooks as the web shop; Inaya never holds the money or sees card data). The location's policy
// says how much per guest and from which party size. While the deposit is due the booking is REQUESTED and holds its
// table; the provider's confirmation (webhook, or the guest landing back on the manage page, both re-read from the
// provider) moves it to CONFIRMED (or PENDING_CONFIRMATION when the restaurant confirms by hand). An unpaid deposit
// releases the table after DEPOSIT_MINUTES. Refunds are made in the provider's dashboard and show on the booking.
import { toObjectId } from "../orgs.js";
import { ccol } from "../commerce/store.js";
import { OK } from "../online/stores.js";
import { hcol, KINDS, nowIso, sid, logH, notifyRoles } from "./store.js";
import { manageUrl } from "./messages.js";

export const DEPOSIT_MINUTES = 30;

/** Pure: the deposit a web booking needs under a location policy, in minor units (0 = none). */
export function depositFor(policy, partySize) {
  const per = Number(policy?.depositPerGuest || 0);
  if (!(per > 0) || partySize < (policy?.depositFromParty || 1)) return 0;
  return Math.round(per * 100) * partySize;
}

/** The provider the restaurant's store can take cards with, or null. */
export async function depositProvider(orgId) {
  const store = await (await ccol()).findOne({ orgId: toObjectId(orgId), kind: OK.store });
  const p = store?.payments || {};
  if (p.stripe?.enabled && p.stripe?.secretSealed) return { store, provider: "stripe" };
  if (p.safepay?.enabled && p.safepay?.secretSealed) return { store, provider: "safepay" };
  return null;
}

/** Starts the hosted card page for a reservation whose deposit is due. Returns { paymentUrl }. */
export async function startDeposit({ reservation: r, token, fetchImpl = fetch }) {
  const got = await depositProvider(String(r.orgId));
  if (!got) return { error: "Card deposits aren't set up for this restaurant.", status: 409 };
  const { startStripe, startSafepay } = await import("../online/payments.js");
  const back = manageUrl(token);
  const order = { orderId: sid(r._id), orderNumber: r.ref, currency: r.deposit.currency };
  const args = { store: got.store, order, totalMinor: r.deposit.amountMinor, successUrl: `${back}?paid=1`, cancelUrl: `${back}?cancelled=1`, customerEmail: r.guest?.email, purpose: "deposit", fetchImpl };
  const out = got.provider === "stripe" ? await startStripe(args) : await startSafepay(args);
  if (out.error) return out;
  await (await hcol()).updateOne({ _id: r._id }, { $set: { "deposit.provider": got.provider, "deposit.providerRef": out.providerRef, updatedAt: nowIso() } });
  return { paymentUrl: out.redirectUrl };
}

/** Applies a provider-confirmed state to the reservation (called only from payments.reconcilePayment). Idempotent. */
export async function applyDepositVerdict(p, state) {
  const c = await hcol();
  const r = await c.findOne({ _id: p.orderId, kind: KINDS.reservation });
  if (!r?.deposit) return;
  const orgId = String(r.orgId);
  const RES = await import("./reservations.js");
  const loc = await c.findOne({ _id: r.locationId, orgId: r.orgId, kind: KINDS.location });
  if (state === "PAID" && r.deposit.state === "DUE") {
    const to = r.deposit.afterPay || "CONFIRMED";
    const upd = await c.updateOne({ _id: r._id, "deposit.state": "DUE" }, { $set: { "deposit.state": "PAID", "deposit.paidAt": nowIso(), ...(r.status === "REQUESTED" ? { status: to } : {}), updatedAt: nowIso() }, $push: { history: { at: nowIso(), by: "payment", from: r.status, to: r.status === "REQUESTED" ? to : r.status } } });
    if (!upd.modifiedCount) return;
    await logH({ orgId, recordType: "RESERVATION", recordId: r._id, actorEmail: "payment", action: "DEPOSIT_PAID", metadata: { ref: r.ref, provider: p.provider, amountMinor: p.amountMinor, currency: p.currency } });
    if (r.status === "REQUESTED" && loc) {
      await RES.sendGuest(orgId, { ...r, status: to }, loc, to === "CONFIRMED" ? "confirmed" : "pending", { token: r.depositToken || null });
      await c.updateOne({ _id: r._id }, { $unset: { depositToken: "" } });
      if (to === "PENDING_CONFIRMATION") await notifyRoles({ orgId, locationId: loc._id, roles: ["host"], type: "reservation_pending", sourceId: r._id, title: "A reservation is waiting for confirmation", body: `${r.ref}: party of ${r.partySize} on ${r.date} at ${r.time} (deposit paid).` });
    }
    return;
  }
  if ((state === "FAILED" || state === "EXPIRED") && r.deposit.state === "DUE") return releaseUnpaid(r, loc, state === "FAILED" ? "Deposit payment failed" : "Deposit not paid in time");
  if ((state === "REFUNDED" || state === "DISPUTED") && r.deposit.state !== state) {
    await c.updateOne({ _id: r._id }, { $set: { "deposit.state": state, updatedAt: nowIso() } });
    await logH({ orgId, recordType: "RESERVATION", recordId: r._id, actorEmail: "payment", action: `DEPOSIT_${state}`, metadata: { ref: r.ref, provider: p.provider } });
    if (loc) await notifyRoles({ orgId, locationId: loc._id, roles: ["manager"], type: "deposit_" + state.toLowerCase(), sourceId: r._id, title: state === "DISPUTED" ? "A guest disputed a booking deposit" : "A booking deposit was refunded", body: `${r.ref}: ${state === "DISPUTED" ? "respond in your card provider's dashboard." : "the provider shows the deposit refunded."}` });
  }
}

async function releaseUnpaid(r, loc, reason) {
  const c = await hcol(); const orgId = String(r.orgId);
  const upd = await c.updateOne({ _id: r._id, status: "REQUESTED", "deposit.state": "DUE" }, { $set: { status: "CANCELLED", cancelReason: reason, "deposit.state": "UNPAID", reminder: null, updatedAt: nowIso() }, $unset: { depositToken: "" }, $push: { history: { at: nowIso(), by: "payment", from: "REQUESTED", to: "CANCELLED" } } });
  if (!upd.modifiedCount) return;
  const RES = await import("./reservations.js");
  await RES.releaseLocks(orgId, r._id);
  if (loc) await RES.removeCovers(orgId, loc._id, r.start, r.end, r.partySize);
  await logH({ orgId, recordType: "RESERVATION", recordId: r._id, actorEmail: "payment", action: "RESERVATION_CANCELLED", previousState: "REQUESTED", newState: "CANCELLED", metadata: { ref: r.ref, reason } });
}

/** Cron: re-checks deposits past their time with the provider, then releases the ones still unpaid. */
export async function sweepDueDeposits({ now = new Date(), limit = 100 } = {}) {
  const c = await hcol();
  const due = await c.find({ kind: KINDS.reservation, status: "REQUESTED", "deposit.state": "DUE", "deposit.dueBy": { $lt: now } }).limit(limit).toArray();
  let released = 0;
  for (const r of due) {
    if (r.deposit.providerRef) {
      try { const { reconcilePayment } = await import("../online/payments.js"); await reconcilePayment({ provider: r.deposit.provider, providerRef: r.deposit.providerRef }); } catch (e) { console.error("deposit reconcile failed:", e.message); }
    }
    const fresh = await c.findOne({ _id: r._id });
    if (fresh?.deposit?.state === "DUE") { const loc = await c.findOne({ _id: r.locationId, kind: KINDS.location }); await releaseUnpaid(fresh, loc, "Deposit not paid in time"); released++; }
  }
  return { due: due.length, released };
}

/** The guest landed back from the card page: ask the provider (a redirect alone is never proof). */
export async function checkDepositOnReturn(r) {
  if (r?.deposit?.state !== "DUE" || !r.deposit.providerRef) return;
  try { const { reconcilePayment } = await import("../online/payments.js"); await reconcilePayment({ provider: r.deposit.provider, providerRef: r.deposit.providerRef }); } catch (e) { console.error("deposit check failed:", e.message); }
}
