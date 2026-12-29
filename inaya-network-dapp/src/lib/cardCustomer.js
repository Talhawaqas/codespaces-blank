// src/lib/cardCustomer.js
//
// Who a card customer is (someone who paid by card and has no wallet). After a PAID Stripe checkout,
// resolve-checkout-session sets a cookie that names their email. Until 30 Dec 2026 the cookie held the bare email, and a
// cookie is only text the caller sends: anyone could name another customer. It is now "email|time|signature", and every
// route reads it through cardCustomerEmail(), which returns null for anything this server did not sign.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const CARD_COOKIE = "inaya_customer_email";
export const CARD_COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year, matches the Corporate Reserve term

// Derived from the Stripe key: card customers cannot exist without it, and moving from Stripe's test mode to live mode
// ends every test-mode cookie.
function signature(payload) {
  const base = (process.env.STRIPE_SECRET_KEY || "").trim();
  if (!base) return null;
  const key = createHash("sha256").update(`inaya-card-customer:${base}`).digest();
  return createHmac("sha256", key).update(payload).digest("base64url");
}

export function signCardCustomer(email, now = Date.now()) {
  const payload = `${String(email).trim().toLowerCase()}|${now}`;
  const sig = signature(payload);
  if (!sig) throw new Error("Card payments are not configured.");
  return `${payload}|${sig}`;
}

/** The card customer's email from the request's cookie, or null when there is none, it was altered, or it is over a year old. */
export function cardCustomerEmail(req, now = Date.now()) {
  const parts = String(req.cookies?.get?.(CARD_COOKIE)?.value || "").split("|");
  if (parts.length !== 3) return null;
  const [email, issued, given] = parts;
  const expected = signature(`${email}|${issued}`);
  if (!email || !expected) return null;
  const a = Buffer.from(given); const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const age = now - Number(issued);
  return age >= -60_000 && age < CARD_COOKIE_MAX_AGE * 1000 ? email : null;
}
