// src/lib/payrollTax/vat.js -- UK VAT through HMRC Making Tax Digital (SOW 1 Scope C): connect (OAuth 2.0 + PKCE, the company's
// own HMRC sign-in), prepare a VAT return DRAFT from Inaya's own records (point-of-sale sales, invoices, expenses), export it,
// and file it only after a SEPARATE approval by a second authorised person, bound to a hash of the exact nine boxes.
// Safeguards (SOW 7.5 / 12.3 / 13): a draft is labelled a draft; the approver sees VRN, period, boxes and destination; the
// approval is invalid if anything changed; filing happens once (status claim + HMRC's own DUPLICATE_SUBMISSION check); a
// timeout is recorded as UNKNOWN and checked with HMRC (view return) instead of being resent; Inaya never pays tax.
// HMRC production credentials need the registered company (after March 2027): until then environment "sandbox".
import { createHash, randomBytes } from "node:crypto";
import { getOrgCollections, toObjectId, canManageOrg, canManageFinance, canAccessFinance, generateToken, hashToken } from "../orgs.js";
import { ccol, oid, sid, nowIso } from "../commerce/store.js";
import { logOrgActivity } from "../org-activity-log.js";
import { encryptIntegrationSecret, decryptIntegrationSecret } from "../integrationCrypto.js";
import { HMRC, VAT_BOXES, hmrcVat, ProviderError } from "./adapters.js";
import { fail, K, getConnection } from "./gateway.js";

const env = () => (process.env.HMRC_ENVIRONMENT === "production" ? "production" : "sandbox");
const redirectUri = () => `${(process.env.NEXT_PUBLIC_SITE_URL || "https://www.inayanetwork.com").replace(/\/$/, "")}/api/orgs/payroll-tax/oauth/hmrc`;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const isFinMgr = (m) => canManageOrg(m) || canManageFinance(m);

// ---------------------------------------------------------------- connect
export async function startHmrc({ orgId, membership, actorEmail, vrn }) {
  if (!canManageOrg(membership)) return fail("Only an owner or admin can connect HMRC.", 403);
  if (!/^\d{9}$/.test(String(vrn || ""))) return fail("Enter your 9-digit VAT registration number.");
  if (!process.env.HMRC_CLIENT_ID || !process.env.HMRC_CLIENT_SECRET) return fail("HMRC isn't configured on this Inaya server yet (HMRC_CLIENT_ID / HMRC_CLIENT_SECRET).", 503, "NOT_CONFIGURED");
  const state = generateToken(); const verifier = randomBytes(32).toString("base64url"); const challenge = createHash("sha256").update(verifier).digest("base64url");
  const { db } = await (await import("../mongodb.js")).connectToDatabase();
  await db.collection("mfa_pending").insertOne({ tokenHash: hashToken(state), purpose: "pt-oauth-hmrc", orgId: toObjectId(orgId), email: actorEmail, vrn: String(vrn), verifier: encryptIntegrationSecret(verifier), usedAt: null, expiresAt: new Date(Date.now() + 10 * 60000).toISOString(), createdAt: nowIso() });
  const u = new URL(`${HMRC[env()].auth}/oauth/authorize`); Object.entries({ response_type: "code", client_id: process.env.HMRC_CLIENT_ID, scope: HMRC.scopes.join(" "), state, redirect_uri: redirectUri(), code_challenge: challenge, code_challenge_method: "S256" }).forEach(([k, v]) => u.searchParams.set(k, v));
  return { url: u.toString() };
}
async function tokenCall(form) {
  const r = await fetch(`${HMRC[env()].api}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: process.env.HMRC_CLIENT_ID, client_secret: process.env.HMRC_CLIENT_SECRET, ...form }), signal: AbortSignal.timeout(20000) });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new ProviderError("AUTH", d.error_description || "HMRC refused the sign-in.", { status: r.status }); return d;
}
export async function finishHmrc({ state, code, error }) {
  const { db } = await (await import("../mongodb.js")).connectToDatabase();
  const row = await db.collection("mfa_pending").findOneAndUpdate({ tokenHash: hashToken(String(state || "")), purpose: "pt-oauth-hmrc", usedAt: null }, { $set: { usedAt: nowIso() } });
  if (!row || Date.parse(row.expiresAt) < Date.now()) return fail("This HMRC sign-in link expired. Start again.");
  if (error || !code) return { orgId: String(row.orgId), error: "HMRC sign-in was cancelled." };
  const t = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: redirectUri(), code_verifier: decryptIntegrationSecret(row.verifier) });
  const { integrationConnections } = await getOrgCollections(); const now = nowIso();
  await integrationConnections.updateOne({ orgId: row.orgId, providerId: "hmrc_vat" }, { $set: { orgId: row.orgId, providerId: "hmrc_vat", status: "AWAITING_CREDENTIALS", credentialsStatus: "provided_unverified", credentialEnc: encryptIntegrationSecret(JSON.stringify({ accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + (t.expires_in || 14400) * 1000 })), config: { vrn: row.vrn, environment: env() }, scope: { jurisdiction: "United Kingdom" }, capabilities: hmrcVat({ accessToken: "x", vrn: row.vrn }).capabilities, connectedBy: row.email, connectedAt: now, updatedAt: now, lastError: null }, $setOnInsert: { createdAt: now, errorCount: 0, recordsProcessedTotal: 0, mismatchCountTotal: 0 } }, { upsert: true });
  await logOrgActivity({ orgId: row.orgId, recordType: "INTEGRATION_CONNECTION", recordId: row.orgId, actorEmail: row.email, action: "PROVIDER_CONNECTED", previousState: null, newState: null, metadata: { providerId: "hmrc_vat", environment: env() } }).catch(() => {});
  const { sync } = await import("./gateway.js"); await sync({ orgId: String(row.orgId), actorEmail: row.email, providerId: "hmrc_vat" });
  return { orgId: String(row.orgId), ok: true };
}
/** A valid HMRC access token, refreshed (single-use refresh token, 18-month authority) when within 5 minutes of expiry. */
export async function freshHmrcToken(orgId) {
  const c = await getConnection(orgId, "hmrc_vat"); if (!c?.credentialEnc) throw new ProviderError("AUTH", "HMRC isn't connected.");
  const s = JSON.parse(decryptIntegrationSecret(c.credentialEnc)); if (s.expiresAt - Date.now() > 300000) return s.accessToken;
  const t = await tokenCall({ grant_type: "refresh_token", refresh_token: s.refreshToken });
  const { integrationConnections } = await getOrgCollections();
  await integrationConnections.updateOne({ _id: c._id }, { $set: { credentialEnc: encryptIntegrationSecret(JSON.stringify({ accessToken: t.access_token, refreshToken: t.refresh_token || s.refreshToken, expiresAt: Date.now() + (t.expires_in || 14400) * 1000 })) } });
  return t.access_token;
}

// ---------------------------------------------------------------- prepare (draft) + export
/** Builds the nine VAT boxes from Inaya's own records for [from, to). Never posts anything. */
export async function prepareVatDraft({ orgId, membership, actorEmail, periodKey = null, from, to, adjustments = {} }) {
  if (!canAccessFinance(membership)) return fail("VAT drafts need finance access.", 403);
  const f = new Date(from), t = new Date(to); if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime()) || f >= t || t - f > 400 * 86400000) return fail("Choose a VAT period (up to about a year).");
  const { db } = await (await import("../mongodb.js")).connectToDatabase(); const o = toObjectId(orgId); const exceptions = []; const currencies = new Set();
  const F = f.toISOString(), T = t.toISOString();
  const sales = await db.collection("sales_orders").find({ orgId: o, status: { $ne: "VOIDED" }, completedAt: { $gte: F, $lt: T } }, { projection: { lines: 1, currency: 1 } }).toArray();
  let posNet = 0, posTax = 0; for (const s of sales) { currencies.add(s.currency); for (const l of s.lines || []) { if (l.productType === "GIFT_CARD") continue; posNet += (l.netMinor || 0) / 100; posTax += (l.taxMinor || 0) / 100; } }
  // Refunds belong to the period they were refunded in (their own date), whatever the sale date.
  const refunded = await db.collection("sales_orders").find({ orgId: o, "refunds.createdAt": { $gte: F, $lt: T } }, { projection: { refunds: 1, currency: 1 } }).toArray();
  for (const s of refunded) for (const rf of s.refunds || []) { if (!(rf.createdAt >= F && rf.createdAt < T)) continue; currencies.add(s.currency); for (const l of rf.lines || []) { posNet -= (l.netMinor || 0) / 100; posTax -= (l.taxMinor || 0) / 100; } }
  const invs = await db.collection("invoices").find({ orgId: o, deletedAt: { $in: [null, undefined] }, status: { $nin: ["DRAFT", "CANCELLED"] }, issueDate: { $gte: f.toISOString().slice(0, 10), $lt: t.toISOString().slice(0, 10) } }, { projection: { subtotal: 1, total: 1, currency: 1 } }).toArray();
  let invNet = 0, invTax = 0; for (const i of invs) { currencies.add(i.currency); invNet += Number(i.subtotal) || 0; invTax += (Number(i.total) || 0) - (Number(i.subtotal) || 0); }
  const exps = await db.collection("expenses").find({ orgId: o, status: { $in: ["APPROVED", "PAID", "REIMBURSED"] }, createdAt: { $gte: f.toISOString(), $lt: t.toISOString() } }, { projection: { amount: 1, currency: 1 } }).toArray();
  let purchases = 0; for (const e of exps) { currencies.add(e.currency); purchases += Number(e.amount) || 0; }
  const cur = [...currencies].filter(Boolean); if (cur.some((c) => c !== "GBP")) exceptions.push(`Records in ${cur.filter((c) => c !== "GBP").join(", ")}: an HMRC return is in pounds. Convert or adjust before filing.`);
  if (exps.length) exceptions.push("Expenses don't record reclaimable VAT in Inaya: enter box 4 (VAT reclaimed) yourself as an adjustment. Box 7 uses expense totals as recorded.");
  const boxes = { vatDueSales: r2(posTax + invTax), vatDueAcquisitions: 0, vatReclaimedCurrPeriod: 0, totalValueSalesExVAT: Math.round(posNet + invNet), totalValuePurchasesExVAT: Math.round(purchases), totalValueGoodsSuppliedExVAT: 0, totalAcquisitionsExVAT: 0 };
  const adj = {}; for (const [k, v] of Object.entries(adjustments || {})) { if (!["vatDueSales", "vatDueAcquisitions", "vatReclaimedCurrPeriod", "totalValueSalesExVAT", "totalValuePurchasesExVAT", "totalValueGoodsSuppliedExVAT", "totalAcquisitionsExVAT"].includes(k)) continue; const n = Number(v?.value ?? v); if (!Number.isFinite(n)) continue; boxes[k] = k.startsWith("total") ? Math.round(n) : r2(n); adj[k] = { value: boxes[k], reason: String(v?.reason || "adjusted").slice(0, 200) }; }
  boxes.totalVatDue = r2(boxes.vatDueSales + boxes.vatDueAcquisitions); boxes.netVatDue = r2(Math.abs(boxes.totalVatDue - boxes.vatReclaimedCurrPeriod));
  const c = await ccol(); const doc = { orgId: oid(orgId), kind: K.draft, type: "UK_VAT", status: "DRAFT", periodKey, from: f.toISOString().slice(0, 10), to: t.toISOString().slice(0, 10), boxes, adjustments: adj, sources: { posSales: sales.length, refundedSales: refunded.length, invoices: invs.length, expenses: exps.length }, exceptions, preparedBy: actorEmail, createdAt: nowIso() };
  const ins = await c.insertOne(doc);
  await logOrgActivity({ orgId: o, recordType: "TAX_RETURN", recordId: ins.insertedId, actorEmail, action: "VAT_DRAFT_PREPARED", previousState: null, newState: "DRAFT", metadata: { periodKey, from: doc.from, to: doc.to } }).catch(() => {});
  return { draft: draftView({ ...doc, _id: ins.insertedId }) };
}
const draftView = (d) => ({ id: sid(d._id), label: "DRAFT: not filed", status: d.status, periodKey: d.periodKey, from: d.from, to: d.to, boxes: d.boxes, adjustments: d.adjustments, sources: d.sources, exceptions: d.exceptions, preparedBy: d.preparedBy, createdAt: d.createdAt, approval: d.approval || null, submission: d.submission || null });
export async function listDrafts({ orgId, membership }) { if (!canAccessFinance(membership)) return fail("Finance access needed.", 403); const c = await ccol(); return { drafts: (await c.find({ orgId: oid(orgId), kind: K.draft }).sort({ createdAt: -1 }).limit(30).toArray()).map(draftView) }; }
export async function exportDraft({ orgId, membership, draftId, format = "csv" }) {
  if (!canAccessFinance(membership)) return fail("Finance access needed.", 403);
  const c = await ccol(); const d = await c.findOne({ _id: oid(draftId), orgId: oid(orgId), kind: K.draft }); if (!d) return fail("Draft not found.", 404);
  if (format === "json") return { filename: `vat-${d.from}-${d.to}.json`, contentType: "application/json", content: JSON.stringify({ draft: true, periodKey: d.periodKey, from: d.from, to: d.to, boxes: d.boxes, adjustments: d.adjustments, exceptions: d.exceptions }, null, 2) };
  const names = ["1 VAT due on sales", "2 VAT due on EU acquisitions", "3 Total VAT due", "4 VAT reclaimed", "5 Net VAT", "6 Total sales ex VAT", "7 Total purchases ex VAT", "8 Goods supplied to EU ex VAT", "9 EU acquisitions ex VAT"];
  return { filename: `vat-${d.from}-${d.to}.csv`, contentType: "text/csv", content: ["box,amount", ...VAT_BOXES.map((k, i) => `"${names[i]}",${d.boxes[k]}`)].join("\n") + "\n" };
}

// ---------------------------------------------------------------- approval + filing
export const payloadHash = (vrn, periodKey, boxes) => createHash("sha256").update(JSON.stringify({ vrn, periodKey, ...Object.fromEntries(VAT_BOXES.map((k) => [k, boxes[k]])) })).digest("hex");
/** Maker: asks for filing approval of one draft for one HMRC period. Creates the Inaya approval object; files nothing. */
export async function requestFilingApproval({ orgId, membership, actorEmail, draftId, periodKey }) {
  if (!canAccessFinance(membership)) return fail("Finance access needed.", 403);
  const conn = await getConnection(orgId, "hmrc_vat"); if (!conn?.credentialEnc || conn.status === "DISABLED") return fail("Connect HMRC first.", 409);
  const c = await ccol(); const d = await c.findOne({ _id: oid(draftId), orgId: oid(orgId), kind: K.draft }); if (!d) return fail("Draft not found.", 404);
  if (d.submission?.status === "ACCEPTED") return fail("This return was already filed.", 409);
  const pk = String(periodKey || d.periodKey || ""); if (!/^[A-Z0-9#]{4}$/i.test(pk)) return fail("Choose the HMRC period (period key) this return is for.");
  const ob = await c.findOne({ orgId: oid(orgId), kind: K.rec, providerId: "hmrc_vat", resource: "obligation", externalId: pk }); if (!ob) return fail("That period isn't one of your HMRC VAT obligations. Sync HMRC first.", 409);
  if (ob.data.status === "fulfilled") return fail("HMRC already has a return for that period.", 409);
  // The draft must cover exactly HMRC's period (seen live 29 Nov 2026: a date box read 01/04 as 4 January).
  const dayAfter = (iso) => { const t = new Date(`${iso}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };
  if (ob.data.start && ob.data.end && (d.from !== ob.data.start || d.to !== dayAfter(ob.data.end))) return fail(`This draft covers ${d.from} to ${d.to}, but HMRC period ${pk} runs ${ob.data.start} to ${ob.data.end}. Prepare a draft for exactly that period (period end = the day after ${ob.data.end}).`, 409, "PERIOD_MISMATCH");
  const approval = { status: "PENDING", periodKey: pk, vrn: conn.config.vrn, environment: conn.config.environment, payloadHash: payloadHash(conn.config.vrn, pk, d.boxes), requestedBy: actorEmail, requestedAt: nowIso(), summary: { from: d.from, to: d.to, netVatDue: d.boxes.netVatDue, totalVatDue: d.boxes.totalVatDue, vatReclaimed: d.boxes.vatReclaimedCurrPeriod } };
  await c.updateOne({ _id: d._id }, { $set: { approval, periodKey: pk, status: "AWAITING_APPROVAL" } });
  await logOrgActivity({ orgId: toObjectId(orgId), recordType: "TAX_RETURN", recordId: d._id, actorEmail, action: "VAT_FILING_APPROVAL_REQUESTED", previousState: "DRAFT", newState: "AWAITING_APPROVAL", metadata: { periodKey: pk, payloadHash: approval.payloadHash } }).catch(() => {});
  return { ok: true, approval, message: "Approval requested. An owner, admin, Finance Controller or Finance manager other than you must approve and file it in Inaya." };
}
export async function rejectFiling({ orgId, membership, actorEmail, draftId, reason }) {
  if (!isFinMgr(membership)) return fail("Only an owner, admin, Finance Controller or Finance manager can decide.", 403);
  const c = await ccol(); const u = await c.updateOne({ _id: oid(draftId), orgId: oid(orgId), kind: K.draft, "approval.status": "PENDING" }, { $set: { "approval.status": "REJECTED", "approval.decidedBy": actorEmail, "approval.reason": String(reason || "").slice(0, 300), status: "DRAFT" } });
  return u.modifiedCount ? { ok: true } : fail("Nothing waiting for approval.", 409);
}
/** Checker: approves and files in one deliberate step. Verifies approver != requester, the payload hash is unchanged and the
 *  request is under 7 days old, claims the filing once, then calls HMRC. `client` = browser data for HMRC fraud headers. */
export async function approveAndFile({ orgId, membership, actorEmail, draftId, client = {}, req = null }) {
  if (!isFinMgr(membership)) return fail("Only an owner, admin, Finance Controller or Finance manager can approve a filing.", 403);
  const c = await ccol(); const d = await c.findOne({ _id: oid(draftId), orgId: oid(orgId), kind: K.draft });
  if (!d?.approval || d.approval.status !== "PENDING") return fail("Nothing waiting for approval.", 409);
  if (String(d.approval.requestedBy).toLowerCase() === String(actorEmail).toLowerCase()) return fail("Someone other than the person who requested this filing must approve it.", 409, "SAME_PERSON");
  if (Date.now() - Date.parse(d.approval.requestedAt) > 7 * 86400000) return fail("This approval request is more than 7 days old. Prepare and request again.", 409, "STALE");
  if (payloadHash(d.approval.vrn, d.approval.periodKey, d.boxes) !== d.approval.payloadHash) return fail("The return changed after approval was requested. Request approval again.", 409, "CHANGED");
  const claim = await c.updateOne({ _id: d._id, "approval.status": "PENDING" }, { $set: { "approval.status": "APPROVED", "approval.decidedBy": actorEmail, "approval.decidedAt": nowIso(), "submission.status": "SUBMITTING", "submission.startedAt": nowIso() } });
  if (!claim.modifiedCount) return fail("This filing is already being processed.", 409);
  const body = { periodKey: d.approval.periodKey, ...Object.fromEntries(VAT_BOXES.map((k) => [k, d.boxes[k]])), finalised: true };
  const conn = await getConnection(orgId, "hmrc_vat");
  try {
    const token = await freshHmrcToken(orgId);
    const ad = hmrcVat({ accessToken: token, environment: conn.config.environment, vrn: d.approval.vrn, fraudHeaders: fraudHeaders({ client, req, email: actorEmail }) });
    const receipt = await ad.submitReturn(body);
    await c.updateOne({ _id: d._id }, { $set: { status: "FILED", "submission.status": "ACCEPTED", "submission.receipt": receipt, "submission.at": nowIso(), "submission.environment": conn.config.environment } });
    await c.updateOne({ orgId: oid(orgId), kind: K.rec, providerId: "hmrc_vat", resource: "obligation", externalId: d.approval.periodKey }, { $set: { "data.status": "fulfilled" } });
    await logOrgActivity({ orgId: toObjectId(orgId), recordType: "TAX_RETURN", recordId: d._id, actorEmail, action: "VAT_RETURN_FILED", previousState: "AWAITING_APPROVAL", newState: "FILED", metadata: { periodKey: d.approval.periodKey, formBundleNumber: receipt.formBundleNumber, environment: conn.config.environment, payloadHash: d.approval.payloadHash } }).catch(() => {});
    return { ok: true, status: "ACCEPTED", receipt, environment: conn.config.environment };
  } catch (e) {
    const status = e.code === "DUPLICATE_SUBMISSION" ? "ALREADY_FILED_AT_HMRC" : e.retryable ? "UNKNOWN" : "REJECTED";
    await c.updateOne({ _id: d._id }, { $set: { "submission.status": status, "submission.error": { code: e.code, message: String(e.message).slice(0, 300) }, "submission.at": nowIso(), status: status === "REJECTED" ? "DRAFT" : "CHECK_STATUS" } });
    await logOrgActivity({ orgId: toObjectId(orgId), recordType: "TAX_RETURN", recordId: d._id, actorEmail, action: "VAT_FILING_FAILED", previousState: "AWAITING_APPROVAL", newState: status, metadata: { code: e.code } }).catch(() => {});
    return fail(status === "UNKNOWN" ? "HMRC didn't answer in time. The return may or may not have been received: use 'Check status with HMRC' before anything else. It will NOT be resent automatically." : status === "ALREADY_FILED_AT_HMRC" ? "HMRC says a return for this period was already submitted." : `HMRC rejected the return: ${e.message}`, 502, status);
  }
}
/** Unknown outcome recovery: asks HMRC whether the return exists for the period, and records the answer. */
export async function checkFilingStatus({ orgId, membership, draftId }) {
  if (!canAccessFinance(membership)) return fail("Finance access needed.", 403);
  const c = await ccol(); const d = await c.findOne({ _id: oid(draftId), orgId: oid(orgId), kind: K.draft }); if (!d?.approval) return fail("Not filed.", 404);
  const conn = await getConnection(orgId, "hmrc_vat"); const ad = hmrcVat({ accessToken: await freshHmrcToken(orgId), environment: conn.config.environment, vrn: d.approval.vrn });
  try { const r = await ad.viewReturn(d.approval.periodKey); await c.updateOne({ _id: d._id }, { $set: { status: "FILED", "submission.status": "ACCEPTED", "submission.confirmedFromHmrc": r, "submission.checkedAt": nowIso() } }); return { status: "ACCEPTED", hmrc: r }; }
  catch (e) { if (e.code === "NOT_FOUND") { await c.updateOne({ _id: d._id }, { $set: { status: "DRAFT", "submission.status": "NOT_RECEIVED", "submission.checkedAt": nowIso(), "approval.status": "EXPIRED" } }); return { status: "NOT_RECEIVED", message: "HMRC has no return for this period: request approval again to file it." }; } return fail(e.message, 502, e.code); }
}
/** HMRC fraud-prevention headers for WEB_APP_VIA_SERVER (mandatory for VAT). Browser values come from the approver's click. */
export function fraudHeaders({ client = {}, req = null, email }) {
  const ip = req?.headers?.get?.("x-vercel-forwarded-for") || req?.headers?.get?.("x-forwarded-for")?.split(",")[0]?.trim() || "";
  const enc = (s) => encodeURIComponent(String(s || ""));
  const h = { "Gov-Client-Connection-Method": "WEB_APP_VIA_SERVER", "Gov-Client-Browser-JS-User-Agent": String(client.userAgent || "").slice(0, 400), "Gov-Client-Device-ID": String(client.deviceId || "").slice(0, 100),
    "Gov-Client-Public-IP": ip, "Gov-Client-Public-IP-Timestamp": new Date().toISOString(), "Gov-Client-Screens": client.screen ? `width=${client.screen.width}&height=${client.screen.height}&scaling-factor=${client.screen.scale || 1}&colour-depth=${client.screen.depth || 24}` : "",
    "Gov-Client-Timezone": String(client.timezone || ""), "Gov-Client-Window-Size": client.window ? `width=${client.window.width}&height=${client.window.height}` : "", "Gov-Client-User-IDs": `inaya=${enc(createHash("sha256").update(String(email)).digest("hex").slice(0, 32))}`,
    "Gov-Vendor-Product-Name": "Inaya%20Business%20OS", "Gov-Vendor-Version": "inaya-business-os=1.0.0", ...(ip ? { "Gov-Vendor-Forwarded": `by=${enc(process.env.INAYA_SERVER_PUBLIC_IP || "vercel")}&for=${enc(ip)}` } : {}) };
  if (client.publicPort) h["Gov-Client-Public-Port"] = String(client.publicPort);
  return Object.fromEntries(Object.entries(h).filter(([, v]) => v !== ""));
}
