// src/lib/erx/mail.js -- the emails an approved action may send to a supplier or a customer.
//
// What the approver reads IS what leaves: the subject and text are part of the approved command, and the message is that text and
// nothing else. One message per action: the operation id is also the provider's idempotency key, so a retry can't send twice.
// Demo and test addresses (RFC 2606) never leave Inaya; the action says so.
import { getOrgCollections } from "../orgs.js";
import { sendEmail, isReservedAddress } from "../email.js";
import { oid, clean } from "./store.js";

const ADDRESS = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]{2,}$/;
export const address = (v) => { const a = String(v || "").trim(); return ADDRESS.test(a) && a.length <= 254 ? a : null; };
export const isAddress = (v) => address(v) === v;
let sender = null; /** Tests only. */ export const __setSender = (fn) => { sender = fn; };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Who the message is from: the company's own name, and the address the answer goes to (billing email, else the owner's). */
export async function writtenBy(orgId) {
  const { orgs, orgMembers } = await getOrgCollections(); const { getDocumentSettings } = await import("../documentAutomation/settings.js");
  const [org, s] = await Promise.all([orgs.findOne({ _id: oid(orgId) }, { projection: { name: 1 } }), getDocumentSettings(String(orgId)).catch(() => null)]); const b = s?.billingProfile || {};
  const replyTo = address(b.email) || address((await orgMembers.findOne({ orgId: oid(orgId), role: "owner", status: "active" }, { projection: { email: 1 } }))?.email);
  return { company: clean(b.legalName || org?.name || "Our company", 80), replyTo };
}
/** -> { state: "SENT" | "DEMO" } | { error, status, code }. A lost answer throws, so the engine treats it as unknown and looks again. */
export async function deliver({ to, subject, text, replyTo, company, operationId, orgId }) {
  if (!sender && isReservedAddress(to)) return { state: "DEMO" };
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111827;max-width:600px">${text.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, "<br>")}</p>`).join("")}</div>`;
  const r = await (sender || sendEmail)({ to, subject, text, html, replyTo, fromName: company, idempotencyKey: operationId, orgId });
  if (r?.sent) return { state: "SENT" }; if (r?.reason === "reserved_test_address") return { state: "DEMO" }; if (r?.reason === "network_error") throw new Error("The mail service didn't answer.");
  return r?.reason === "not_configured" ? { error: "Email isn't set up on this server, so nothing was sent.", status: 409, code: "EMAIL_OFF" } : { error: "The mail service refused the message. Nothing was sent.", status: 502, code: "EMAIL_REFUSED" };
}
export const LEFT = { SENT: "Sent", DEMO: "Demo address: no email left Inaya" };
