// src/lib/salesPortal/payout.js -- payout (bank) details on a partner record (AM, CSM or affiliate).
// The account number / IBAN is sealed with AES-256-GCM under a key derived (HKDF) from INTEGRATION_ENCRYPTION_KEY,
// or SALES_PAYOUT_KEY if set. Lists only ever carry a masked summary (last 4); the full number comes back from an
// explicit, audited reveal by finance. Saving ticks the "payment_details" onboarding item when the partner has one.
import { randomBytes, createCipheriv, createDecipheriv, hkdfSync } from "node:crypto";
import { clean, nowIso } from "../commerce/store.js";
import { col, audit, need, fail, K, homeOrgId, setChecklistItem } from "./core.js";
import { ObjectId } from "mongodb";

export const METHODS = [["bank_usd", "Bank transfer (USD)"], ["bank_pkr", "Bank transfer (PKR)"], ["bank_other", "Bank transfer (other currency)"], ["wise", "Wise"], ["payoneer", "Payoneer"], ["upwork", "Upwork"], ["other", "Other"]];
export const CURRENCIES = ["USD", "PKR", "EUR", "GBP"];

let key = null;
function getKey() {
  if (key) return key;
  if (process.env.SALES_PAYOUT_KEY) { const k = Buffer.from(process.env.SALES_PAYOUT_KEY, "base64"); if (k.length !== 32) throw new Error("SALES_PAYOUT_KEY must decode to 32 bytes."); return (key = k); }
  const root = process.env.INTEGRATION_ENCRYPTION_KEY; if (!root) fail(503, "Payout details can't be stored: no encryption key is configured.", "NO_KEY");
  return (key = Buffer.from(hkdfSync("sha256", Buffer.from(root, "base64"), Buffer.from("inaya-sales-payout"), Buffer.from("payout-account-v1"), 32)));
}
export function seal(text) {
  const iv = randomBytes(12); const c = createCipheriv("aes-256-gcm", getKey(), iv);
  const ct = Buffer.concat([c.update(String(text), "utf8"), c.final()]);
  return "spp1:" + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}
export function unseal(s) {
  if (!s || !String(s).startsWith("spp1:")) return null;
  const raw = Buffer.from(String(s).slice(5), "base64"); const d = createDecipheriv("aes-256-gcm", getKey(), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28)); return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
}
export function _resetPayoutKey() { key = null; }

const t = (v, n = 200) => clean(v, n) || null;
const swift = (v) => { const s = String(v || "").replace(/\s+/g, "").toUpperCase(); if (!s) return null; if (!/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(s)) fail(400, "A SWIFT/BIC code is 8 or 11 letters and digits.", "BAD_SWIFT"); return s; };

/** What lists and the console show: never the account number, only its last 4. */
export function payoutSummary(p) {
  const x = p?.payout; if (!x) return null;
  return { method: x.method, currency: x.currency, beneficiary: x.beneficiary, bankName: x.bankName, bankAddress: x.bankAddress, swift: x.swift, correspondentSwift: x.correspondentSwift, beneficiaryAddress: x.beneficiaryAddress, routing: x.routing, notes: x.notes, accountLast4: x.accountLast4 || null, hasAccount: !!x.accountEnc, updatedAt: x.updatedAt, updatedBy: x.updatedBy };
}

async function partner(id) {
  let _id; try { _id = new ObjectId(String(id)); } catch { fail(404, "Partner not found.", "NOT_FOUND"); }
  const c = await col(); const p = await c.findOne({ orgId: new ObjectId(homeOrgId()), kind: K.partner, _id }); if (!p) fail(404, "Partner not found.", "NOT_FOUND"); return p;
}
const canEdit = (ctx) => { if (!ctx.roles.includes("manager") && !ctx.roles.includes("finance")) fail(403, "Only Inaya management or finance can record payout details.", "FORBIDDEN"); };

/** Save payout details. Leave `account` blank to keep the stored number; send clearAccount to remove it. */
export async function setPayoutDetails(ctx, id, b = {}) {
  canEdit(ctx); const p = await partner(id); const prev = p.payout || {};
  const method = METHODS.some(([k]) => k === b.method) ? b.method : fail(400, "Choose a payout method.", "METHOD");
  const currency = CURRENCIES.includes(b.currency) ? b.currency : fail(400, "Choose a currency.", "CURRENCY");
  const beneficiary = t(b.beneficiary, 140); if (!beneficiary) fail(400, "Enter the beneficiary (account holder) name.", "BENEFICIARY");
  const acct = String(b.account || "").replace(/\s+/g, "").toUpperCase();
  if (acct && !/^[A-Z0-9-]{4,40}$/.test(acct)) fail(400, "The account number / IBAN should be 4–40 letters and digits.", "BAD_ACCOUNT");
  const payout = {
    method, currency, beneficiary, beneficiaryAddress: t(b.beneficiaryAddress, 300), bankName: t(b.bankName, 140), bankAddress: t(b.bankAddress, 300),
    swift: swift(b.swift), correspondentSwift: swift(b.correspondentSwift), routing: t(b.routing, 40), notes: t(b.notes, 500),
    accountEnc: acct ? seal(acct) : b.clearAccount ? null : prev.accountEnc || null,
    accountLast4: acct ? acct.slice(-4) : b.clearAccount ? null : prev.accountLast4 || null,
    updatedAt: nowIso(), updatedBy: ctx.email,
  };
  if (method.startsWith("bank") && !payout.accountEnc) fail(400, "Enter the account number or IBAN for a bank transfer.", "ACCOUNT");
  const c = await col(); await c.updateOne({ _id: p._id }, { $set: { payout } });
  await audit(ctx.email, "SALES_PAYOUT_DETAILS_SAVED", p._id, { method, currency, accountChanged: !!acct || !!b.clearAccount });
  if ((p.checklist || []).some((x) => x.key === "payment_details" && !x.done)) await setChecklistItem({ ...ctx, roles: [...new Set([...ctx.roles, "manager"])] }, String(p._id), "payment_details", true, `Payout details recorded (${currency})`);
  return payoutSummary({ payout });
}

/** Full account number, for finance at payment time. Every reveal is audited. */
export async function revealPayoutAccount(ctx, id) {
  need(ctx, "finance"); const p = await partner(id);
  if (!p.payout?.accountEnc) fail(404, "No account number is on file.", "NONE");
  await audit(ctx.email, "SALES_PAYOUT_DETAILS_REVEALED", p._id, {});
  return { account: unseal(p.payout.accountEnc) };
}
