// src/lib/opsPortal/core.js -- Inaya Finance & Sales Operations portal (/ops). Owner decision 9 Dec 2026.
//
// One page for Inaya's Director, Sales and Finance (the "preparer") and for the owner who approves. It is built on what
// already exists, inside Inaya's own Business OS company (homeOrgId, the same company the Sales Partner Portal uses):
//   expenses        org expenses + the existing DRAFT -> PENDING_APPROVAL -> APPROVED|REJECTED workflow
//   receipts/bank   the AI Bookkeeper (receipt capture, statement import, matching, the month-close checklist)
//   sales team      the /partners console; commission batches in lib/salesPortal/commission.js
// The preparer's membership carries accessScope "finance_sales_ops" (lib/accessScope.js), financeRole "staff",
// financePreparer true and salesRole "manager": he records, imports, matches and prepares; the owner approves every payment.
// No new collections: portal records (report log, reminder log) live in calendar_records under kind "ops_*".

import { OWN_DEPARTMENTS } from "../systemDepartments.js";
import { getOrgCollections, getRawSessionToken, getSession, getMembership, normalizeEmail, isValidEmail, toObjectId, generateToken, hashToken, MAGIC_LINK_TTL_MS } from "../orgs.js";
import { ccol, nowIso } from "../commerce/store.js";
import { logOrgActivity } from "../org-activity-log.js";
import { homeOrgId, currentPolicy, savePolicy, allLeads } from "../salesPortal/core.js";

export const SCOPE = "finance_sales_ops";
export const DEADLINES = { closeDay: 10, reportDay: 10, payoutDay: 15, reminderDays: [5, 10, 15] };
const K = { report: "ops_report", reminder: "ops_reminder" };

export class OpsError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
export const fail = (status, message, code) => { throw new OpsError(status, message, code); };
const oid = () => toObjectId(homeOrgId());
const r2 = (n) => Math.round(n * 100) / 100;

export async function audit(actor, action, metadata = {}) {
  await logOrgActivity({ orgId: oid(), recordType: "OPS_PORTAL", recordId: null, actorEmail: actor, action, metadata }).catch(() => {});
}

// ---------------------------------------------------------------- periods and deadlines (pure)
/** The month being closed on `now`: the previous calendar month (UTC). */
/** Records start 1 Dec 2026 (owner decision, 9 Dec 2026): the first month to close is December, due 10 Jan 2027. */
export const FIRST_PERIOD = "2026-12";
export const FINANCE_DEPT = "Finance & Operations";
export function closingPeriod(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const p = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  return p < FIRST_PERIOD ? FIRST_PERIOD : p;
}
/** Deadlines for this month, each with days left (negative = overdue). */
/** salesActive: the commission deadline only applies once the first Account Manager is active (owner decision, 9 Dec 2026). */
export function deadlines(now = new Date(), { salesActive = false } = {}) {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const [py, pm] = closingPeriod(now).split("-").map(Number); const y = py, m = pm; // deadlines fall in the month after the period (pm is 1-based)
  const at = (day) => { const t = Date.UTC(y, m, day); return { date: new Date(t).toISOString().slice(0, 10), daysLeft: Math.round((t - today) / 86400000) }; };
  const period = closingPeriod(now);
  return [
    { key: "close", label: `Close ${period}: every expense recorded with its receipt, statements matched`, ...at(DEADLINES.closeDay) },
    { key: "report", label: `Send the ${period} report to the owner`, ...at(DEADLINES.reportDay) },
    ...(salesActive ? [{ key: "payouts", label: `Commission for ${period}: batches prepared, approved and paid`, ...at(DEADLINES.payoutDay) }] : []),
  ];
}

// ---------------------------------------------------------------- identity
/** { email, role: "owner" | "preparer", membership }. Owner/admin approve; a preparer prepares. Nobody else. */
export async function opsContext(req) {
  const s = await getSession(getRawSessionToken(req)); if (!s) fail(401, "Please sign in.", "NO_SESSION");
  const email = normalizeEmail(s.email); const m = await getMembership(homeOrgId(), email);
  if (!m) fail(403, "This workspace is for Inaya's finance team.", "NOT_MEMBER");
  if (["owner", "admin"].includes(m.role)) return { email, role: "owner", isOwner: m.role === "owner", membership: m };
  if (m.accessScope === SCOPE || m.financePreparer === true) return { email, role: "preparer", isOwner: false, membership: m };
  fail(403, "This workspace is for Inaya's finance team.", "NOT_OPS");
}

// ---------------------------------------------------------------- dashboard
async function bk() { const { getBookkeeperCollections } = await import("../bookkeeper/db.js"); return getBookkeeperCollections(); }

export async function dashboard(ctx, now = new Date()) {
  const { db, departments, expenses } = await getOrgCollections(); const org = oid(); const period = closingPeriod(now);
  const R = await import("./records.js"); await R.ensureRefs().catch((e) => console.error("ops refs:", e.message));
  const [depts, exps] = await Promise.all([
    departments.find({ orgId: org, ...OWN_DEPARTMENTS }).project({ name: 1 }).toArray(),
    expenses.find({ orgId: org, deletedAt: null }).sort({ expenseDate: -1 }).limit(2000).toArray(),
  ]);
  const ids = exps.map((e) => e._id);
  const withAttachment = new Set((ids.length ? await db.collection("attachments").find({ orgId: org, relatedRecordType: "EXPENSE", relatedRecordId: { $in: [...ids, ...ids.map(String)] } }).project({ relatedRecordId: 1 }).toArray() : []).map((a) => String(a.relatedRecordId)));
  let links = new Map(); try { links = await R.expenseLinks(exps.slice(0, 500)); } catch (e) { console.error("ops links:", e.message); }
  const hasReceipt = (e) => !!e.bookkeeperDocumentId || withAttachment.has(String(e._id)) || !!links.get(String(e._id))?.documents?.length;
  const expenseView = (e) => { const l = links.get(String(e._id)) || {}; return { id: String(e._id), ref: e.opsRef || null, departmentId: String(e.departmentId), vendor: e.vendor, category: e.category, amount: e.amount, currency: e.currency, expenseDate: e.expenseDate, description: e.description || null, status: e.status, createdBy: e.createdByEmail, receipt: hasReceipt(e), documents: l.documents || [], payment: l.payment || (e.status === "APPROVED" ? "UNPAID" : "NOT_DUE"), paid: l.paid || null, recon: l.recon || "NOT_MATCHED", source: e.source || null, note: e.decisionNote || e.reviewNote || null }; };

  let sources = [], unmatched = 0, openReview = 0, docsToCheck = 0, scan = null, periods = [];
  try {
    const c = await bk();
    sources = (await c.bkSources.find({ orgId: org, status: "ACTIVE" }).toArray()).map((s) => ({ id: String(s._id), name: s.name, type: s.type, currency: s.currency || null, departmentId: String(s.departmentId), lastSyncAt: s.lastSyncAt || null }));
    [unmatched, openReview, docsToCheck] = await Promise.all([
      c.bkTransactions.countDocuments({ orgId: org, status: { $in: ["UNMATCHED", "EXCEPTION", "HUMAN_REVIEW", "SUGGESTED"] } }),
      c.bkReviewItems.countDocuments({ orgId: org, status: "OPEN" }),
      c.bkDocuments.countDocuments({ orgId: org, status: { $in: ["NEEDS_REVIEW", "EXTRACTED"] }, postedExpenseId: { $exists: false } }),
    ]);
    const PER = await import("../bookkeeper/period.js");
    scan = await PER.scanPeriod({ orgId: org, period });
    periods = (await PER.listPeriods({ orgId: org })).periods;
  } catch (e) { console.error("ops dashboard bookkeeper:", e.message); }

  const salesActive = await salesTeamActive();
  const S = await import("../salesPortal/commission.js");
  const sctx = { email: ctx.email, roles: ["prep", ...(ctx.role === "owner" ? ["manager", "finance"] : ["manager"])], isOwner: ctx.isOwner };
  let ledger = [], batches = [], leadsWaiting = 0, mine = null;
  try {
    ledger = await S.allEntries(sctx); batches = await S.listBatches(sctx);
    leadsWaiting = (await allLeads({ ...sctx, roles: ["manager"] })).filter((l) => ["submitted", "duplicate_review", "under_review"].includes(l.status)).length;
    if (ctx.role === "preparer") mine = await S.opsStatement(ctx.email);
  } catch (e) { console.error("ops dashboard sales:", e.message); }
  const sum = (rows) => { const o = {}; for (const x of rows) o[x.currency] = r2((o[x.currency] || 0) + x.amount); return o; };

  const reports = await (await ccol()).find({ orgId: org, kind: K.report }).sort({ sentAt: -1 }).limit(24).toArray();
  const views = exps.map(expenseView);
  let recon = [], notFinancialDocs = 0;
  try {
    recon = await R.reconciliation(ctx, period);
    const c = await bk(); notFinancialDocs = (await c.bkDocuments.find({ orgId: org, postedExpenseId: { $exists: false }, status: { $ne: "PROCESSED" } }).project({ documentType: 1, status: 1, fields: 1 }).limit(500).toArray()).filter(R.notFinancial).length;
  } catch (e) { console.error("ops recon:", e.message); }
  const checks = R.opsChecklist({ period, expenses: views, recon, documents: Array.from({ length: notFinancialDocs }, () => ({ notFinancial: true })) });
  const inPeriod = views.filter((e) => String(e.expenseDate || "").slice(0, 7) === period);
  const todo = [
    { key: "drafts", label: "Expenses in draft: add the receipt and submit them", count: views.filter((e) => e.status === "DRAFT").length, tab: "expenses", who: "preparer" },
    { key: "rejected", label: "Expenses rejected by the owner: read the note and record a corrected copy if needed", count: views.filter((e) => e.status === "REJECTED").length, tab: "expenses", who: "preparer" },
    { key: "no_receipt", label: `Expenses in ${period} with no receipt`, count: inPeriod.filter((e) => !e.receipt && e.status !== "CANCELLED").length, tab: "expenses", who: "preparer" },
    { key: "receipts", label: "Receipts read by the Bookkeeper, waiting to be checked and posted", count: docsToCheck, tab: "receipts", who: "preparer" },
    { key: "unmatched", label: "Bank lines not yet matched to an expense or invoice", count: unmatched, tab: "bank", who: "preparer" },
    { key: "unpaid", label: "Approved expenses not yet recorded as paid", count: views.filter((e) => e.status === "APPROVED" && e.payment === "UNPAID").length, tab: "expenses", who: "preparer" },
    { key: "recon", label: `Accounts to reconcile for ${period} (statement missing, balances not entered, or a difference)`, count: recon.filter((r) => ["NO_STATEMENT", "NOT_RECONCILED", "DIFFERENCE"].includes(r.status)).length, tab: "close", who: "preparer" },
    { key: "not_financial", label: "Uploaded files that don't look like a receipt or invoice", count: notFinancialDocs, tab: "receipts", who: "preparer" },
    { key: "review", label: "Bookkeeping questions to resolve", count: openReview, tab: "bank", who: "preparer" },
    { key: "leads", label: "Account Manager leads waiting for review", count: leadsWaiting, href: "/partners", who: "preparer" },
    { key: "commission", label: "Commission earned and not yet in a payout batch", count: ledger.filter((e) => e.status === "earned" && e.amount !== 0 && !e.batchId).length, href: "/partners", who: "preparer" },
    { key: "to_record", label: "Approved payouts: record the transfer reference once paid", count: batches.filter((b) => b.status === "approved").length, href: "/partners", who: "preparer" },
    { key: "approve_expenses", label: "Expenses waiting for your approval", count: views.filter((e) => e.status === "PENDING_APPROVAL").length, tab: "approvals", who: "owner" },
    { key: "approve_batches", label: "Payout batches waiting for your approval", count: batches.filter((b) => b.status === "prepared").length, tab: "approvals", who: "owner" },
    { key: "to_pay", label: "Approved payouts for you to pay", count: batches.filter((b) => b.status === "approved").length, tab: "approvals", who: "owner" },
  ].filter((t) => t.who === ctx.role && (salesActive || !["leads", "commission", "to_record"].includes(t.key) || t.count));

  return {
    me: { email: ctx.email, role: ctx.role, isOwner: ctx.isOwner }, orgId: String(org), period, deadlines: deadlines(now, { salesActive }),
    departments: depts.filter((d) => ctx.role === "owner" || (ctx.membership?.departmentIds || []).some((x) => String(x) === String(d._id))).map((d) => ({ id: String(d._id), name: d.name })), sources, todo,
    expenses: views.slice(0, 500), periodSummary: { period, count: inPeriod.length, byStatus: inPeriod.reduce((o, e) => ((o[e.status] = (o[e.status] || 0) + 1), o), {}), total: sum(inPeriod.filter((e) => ["APPROVED", "PENDING_APPROVAL"].includes(e.status))), noReceipt: inPeriod.filter((e) => !e.receipt && e.status !== "CANCELLED").length },
    bank: { unmatched, openReview, docsToCheck, scan, periods, recon, checks },
    sales: { teamActive: salesActive, leadsWaiting, earnedUnbatched: sum(ledger.filter((e) => e.status === "earned" && !e.batchId)), batches },
    myCommission: mine, reports: reports.map((r) => ({ period: r.period, sentAt: r.sentAt, sentBy: r.sentBy, to: r.to })),
  };
}

// ---------------------------------------------------------------- setup (owner): the team member's access, his commission terms, bookkeeping accounts
/** True once at least one Account Manager (sales partner) is active. Until then there is no commission to pay. */
export async function salesTeamActive() { return !!(await (await ccol()).findOne({ orgId: oid(), kind: "sp_partner", status: "active", type: { $nin: ["affiliate", "csm"] } }, { projection: { _id: 1 } })); }

export function presetMembership({ email, departmentIds }) {
  return { email, role: "member", financeRole: "staff", financePreparer: true, salesRole: "manager", accessScope: SCOPE, departmentIds };
}

/** A receipts or bank account's work follows the account into its department: receipts not yet turned into expenses, bank lines
 *  not yet matched, and their open review items. Without this, moving an account left its waiting receipts in the old department,
 *  where the finance preparer could see them but was refused with "You don't have access to this department" (15 Dec 2026). */
export async function moveOpenSourceWork(c, orgId, sourceId, departmentId) {
  const org = toObjectId(orgId); const dep = toObjectId(departmentId); const src = toObjectId(sourceId); const now = nowIso();
  const docs = await c.bkDocuments.find({ orgId: org, sourceId: src, postedExpenseId: { $exists: false }, departmentId: { $ne: dep } }).project({ _id: 1 }).toArray();
  const txns = await c.bkTransactions.find({ orgId: org, sourceId: src, status: { $in: ["UNMATCHED", "EXCEPTION", "HUMAN_REVIEW", "SUGGESTED"] }, departmentId: { $ne: dep } }).project({ _id: 1 }).toArray();
  const ids = [...docs, ...txns].map((x) => x._id);
  if (!ids.length) return { documents: 0, transactions: 0 };
  if (docs.length) await c.bkDocuments.updateMany({ _id: { $in: docs.map((x) => x._id) } }, { $set: { departmentId: dep, updatedAt: now } });
  if (txns.length) await c.bkTransactions.updateMany({ _id: { $in: txns.map((x) => x._id) } }, { $set: { departmentId: dep, updatedAt: now } });
  await c.bkReviewItems.updateMany({ orgId: org, recordId: { $in: ids }, status: "OPEN" }, { $set: { departmentId: dep } });
  return { documents: docs.length, transactions: txns.length };
}

/** Saves (does NOT send) the team member's restricted membership and commission terms; creates missing bookkeeping accounts. */
export async function setup(ctx, { name, email: rawEmail, startDate, rate = 0.05, accounts = [] }) {
  if (!ctx.isOwner) fail(403, "Only the owner can set this up.", "OWNER_ONLY");
  const email = normalizeEmail(rawEmail); if (!isValidEmail(email)) fail(400, "Enter the team member's email.", "EMAIL");
  if (email === ctx.email) fail(400, "Use the team member's email, not yours.", "SELF");
  const { orgMembers, departments } = await getOrgCollections(); const org = oid(); const now = nowIso();
  const existing = await orgMembers.findOne({ orgId: org, email });
  if (existing && ["owner", "admin"].includes(existing.role)) fail(409, "That person is an owner or admin; a restricted workspace can't be applied.", "IS_ADMIN");
  // Only the finance department: never the company's other departments (engineering, system storage, ...).
  let fin = await departments.findOne({ orgId: org, name: FINANCE_DEPT }, { projection: { _id: 1 } });
  if (!fin) { const r = await departments.insertOne({ orgId: org, name: FINANCE_DEPT, createdAt: now, createdByEmail: ctx.email }); fin = { _id: r.insertedId }; }
  const depts = [fin];
  const preset = presetMembership({ email, departmentIds: depts.map((d) => d._id) });
  await orgMembers.updateOne({ orgId: org, email }, { $set: { orgId: org, ...preset, ...(existing?.status === "active" ? {} : { status: "invited", invitedAt: now }), opsSetupAt: now, opsSetupBy: ctx.email }, $unset: { hrRole: "", legalRole: "", healthRole: "", adminRoles: "" } }, { upsert: true });
  await savePolicy({ email: ctx.email, isOwner: true }, { opsLead: { email, name, rate, startDate, monthlyMonths: 10 } });

  const made = [];
  if (accounts.length) {
    const SRC = await import("../bookkeeper/sources.js"); const c = await bk();
    const active = await c.bkSources.find({ orgId: org, status: "ACTIVE" }).project({ name: 1, type: 1, departmentId: 1 }).toArray();
    const have = new Map(active.map((s) => [s.name.toLowerCase(), s]));
    for (const a of accounts.slice(0, 8)) {
      const nm = String(a.name || "").trim(); if (!nm) continue;
      const ex = have.get(nm.toLowerCase());
      if (ex) { // already there: make sure a finance account sits in the finance department (an earlier setup filed it elsewhere)
        if (["BANK_ACCOUNT", "UPLOAD"].includes(ex.type) && String(ex.departmentId) !== String(depts[0]._id)) { await c.bkSources.updateOne({ _id: ex._id }, { $set: { departmentId: depts[0]._id, updatedAt: nowIso() } }); await moveOpenSourceWork(c, org, ex._id, depts[0]._id); made.push({ name: nm, id: String(ex._id), moved: true }); }
        continue;
      }
      const r = await SRC.createSource({ orgId: org, type: a.type === "UPLOAD" ? "UPLOAD" : "BANK_ACCOUNT", name: nm, departmentId: String(depts[0]._id), currency: a.type === "UPLOAD" ? null : String(a.currency || "PKR").toUpperCase(), actor: ctx.email });
      if (r.error) made.push({ name: nm, error: r.error }); else made.push({ name: nm, id: r.source?.sourceId || r.source?.id || null });
    }
  }
  await audit(ctx.email, "OPS_MEMBER_SETUP", { email, departments: depts.length, accounts: made.length });
  return { saved: true, status: existing?.status === "active" ? "active" : "invited", accounts: made, note: "Nothing was sent. Use Send invite when you're ready." };
}

/** Owner: email the sign-in invite. The member must already be set up with the restricted workspace. */
export async function sendInvite(ctx, { email: rawEmail }, origin) {
  if (!ctx.isOwner) fail(403, "Only the owner can send the invite.", "OWNER_ONLY");
  const email = normalizeEmail(rawEmail); const { orgMembers, magicLinks, orgs } = await getOrgCollections(); const org = oid();
  const m = await orgMembers.findOne({ orgId: org, email }); if (!m || m.accessScope !== SCOPE) fail(409, "Set up the team member first.", "NOT_SETUP");
  const token = generateToken();
  await magicLinks.insertOne({ tokenHash: hashToken(token), email, orgId: org, purpose: "invite", expiresAt: new Date(Date.now() + MAGIC_LINK_TTL_MS).toISOString(), usedAt: null, createdAt: nowIso() });
  const o = await orgs.findOne({ _id: org }, { projection: { name: 1 } });
  const { sendMagicLinkEmail } = await import("../email.js");
  const r = await sendMagicLinkEmail({ to: email, url: `${origin}/api/orgs/login/consume?token=${token}`, purpose: "invite", orgName: o?.name || "Inaya Network" });
  await audit(ctx.email, "OPS_INVITE_SENT", { email, sent: !!r?.sent });
  return { sent: !!r?.sent };
}

// ---------------------------------------------------------------- monthly report (clause 3.2)
export async function buildReport(ctx, period) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(period))) fail(400, "Choose a month.", "PERIOD");
  const d = await dashboard(ctx, new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 5)));
  const exps = d.expenses.filter((e) => String(e.expenseDate || "").slice(0, 7) === period && e.status !== "CANCELLED");
  const byCat = {}; for (const e of exps.filter((x) => ["APPROVED", "PENDING_APPROVAL"].includes(x.status))) { const k = `${e.category}|${e.currency}`; byCat[k] = r2((byCat[k] || 0) + e.amount); }
  const S = await import("../salesPortal/commission.js");
  const ledger = await S.allEntries({ email: ctx.email, roles: ["prep"], isOwner: ctx.isOwner });
  const earned = ledger.filter((e) => String(e.earnedAt || "").slice(0, 7) === period && e.amount !== 0);
  const byPayee = {}; for (const e of earned) { const k = `${e.earner === "ops" ? "Director, Sales and Finance" : e.partnerId}|${e.currency}`; byPayee[k] = r2((byPayee[k] || 0) + e.amount); }
  const partners = new Map(); try { const { listPartners } = await import("../salesPortal/core.js"); for (const p of await listPartners({})) partners.set(p.id, p.name); } catch { /* names optional */ }
  return {
    period, preparedBy: ctx.email, preparedAt: nowIso(),
    summary: [
      ["Expenses recorded", String(exps.length)],
      ["Approved", String(exps.filter((e) => e.status === "APPROVED").length)], ["Waiting for approval", String(exps.filter((e) => e.status === "PENDING_APPROVAL").length)],
      ["In draft", String(exps.filter((e) => e.status === "DRAFT").length)], ["Rejected", String(exps.filter((e) => e.status === "REJECTED").length)],
      ["Without a receipt", String(exps.filter((e) => !e.receipt).length)],
      ["Bank lines unmatched (all time)", String(d.bank.unmatched)], ["Open bookkeeping questions", String(d.bank.openReview)],
      ["Month-close checklist", d.bank.scan ? (d.bank.scan.ready ? "Ready: nothing blocking" : `${d.bank.scan.blocking} item(s) blocking`) : "Bookkeeper not available"],
      ["Account Manager leads waiting", String(d.sales.leadsWaiting)],
    ],
    categories: Object.entries(byCat).map(([k, v]) => { const [cat, cur] = k.split("|"); return [cat, cur, v.toFixed(2)]; }),
    expenses: exps.map((e) => [e.ref || "", String(e.expenseDate || "").slice(0, 10), e.vendor, e.category, `${e.currency} ${Number(e.amount).toFixed(2)}`, e.status.replace(/_/g, " ").toLowerCase(), String(e.payment || "").replace(/_/g, " ").toLowerCase(), String(e.recon || "").replace(/_/g, " ").toLowerCase(), e.receipt ? (e.documents || []).map((x) => x.ref).filter(Boolean).join(" ") || "yes" : "NO"]),
    checklist: [...(d.bank.scan?.checklist || []), ...((period === d.period && d.bank.checks) || [])].map((k) => [k.label, String(k.count), k.status]),
    reconciliation: (period === d.period ? d.bank.recon || [] : []).map((x) => [x.account, x.currency || "", x.opening ?? "", x.moneyIn.toFixed(2), x.moneyOut.toFixed(2), x.expected ?? "", x.closing ?? "", x.difference ?? "", x.status.replace(/_/g, " ").toLowerCase()]),
    commission: Object.entries(byPayee).map(([k, v]) => { const [who, cur] = k.split("|"); return [partners.get(who) || who, cur, v.toFixed(2)]; }),
    batches: d.sales.batches.filter((b) => String(b.preparedAt || "").slice(0, 7) >= period).map((b) => [String(b.preparedAt || "").slice(0, 10), b.payee.kind === "ops" ? "Director, Sales and Finance" : partners.get(b.payee.partnerId) || "Partner", `${b.currency} ${Number(b.amount).toFixed(2)}`, b.status, b.reference || ""]),
  };
}

export function reportCsv(r) {
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`; const L = [];
  const block = (title, head, rows) => { L.push(q(title)); L.push(head.map(q).join(",")); rows.forEach((x) => L.push(x.map(q).join(","))); L.push(""); };
  block(`Inaya Network: finance & sales report ${r.period}`, ["Item", "Value"], r.summary);
  block("Expenses by category (approved + waiting)", ["Category", "Currency", "Total"], r.categories);
  block("Expenses", ["Reference", "Date", "Vendor", "Category", "Amount", "Approval", "Payment", "Reconciliation", "Documents"], r.expenses);
  block("Month-close checklist", ["Check", "Count", "Status"], r.checklist);
  block("Account reconciliation", ["Account", "Currency", "Opening", "Money in", "Money out", "Expected closing", "Statement closing", "Difference", "Status"], r.reconciliation || []);
  block("Commission earned", ["Payee", "Currency", "Amount"], r.commission);
  block("Payout batches", ["Prepared", "Pay to", "Amount", "Status", "Reference"], r.batches);
  L.push(q(`Confidential. Prepared by ${r.preparedBy} on ${r.preparedAt.slice(0, 10)} from Inaya Business OS.`));
  return "﻿" + L.join("\r\n");
}

export async function reportPdf(r) {
  const { default: PDFDocument } = await import("pdfkit");
  const latin = (v) => String(v ?? "").replace(/[^ -~ -ÿ]/g, "?");
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 40, info: { Title: `Inaya finance & sales report ${r.period}`, Producer: "Inaya Business OS" } });
    const chunks = []; doc.on("data", (c) => chunks.push(c)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject);
    const left = 40, width = doc.page.width - 80, bottom = doc.page.height - 60;
    const footer = () => { doc.font("Helvetica").fontSize(7).fillColor("#888888").text(latin(`Confidential - prepared by ${r.preparedBy} on ${r.preparedAt.slice(0, 10)} - Inaya Network`), left, doc.page.height - 34, { width, align: "center", lineBreak: false }); doc.fillColor("#000000"); };
    doc.on("pageAdded", () => { doc.y = 40; });
    doc.font("Helvetica-Bold").fontSize(16).text("Inaya Network", left, 40); doc.font("Helvetica").fontSize(11).fillColor("#334155").text(latin(`Finance & sales report: ${r.period}`)); doc.fillColor("#000000").moveDown(0.8);
    const table = (title, cols, widths, rows) => {
      if (doc.y + 50 > bottom) { footer(); doc.addPage(); }
      doc.font("Helvetica-Bold").fontSize(10.5).text(latin(title), left, doc.y); doc.moveDown(0.3);
      const rowH = 14; const xs = []; let x = left; widths.forEach((w) => { xs.push(x); x += w * width; });
      const head = () => { const y = doc.y; doc.font("Helvetica-Bold").fontSize(8); cols.forEach((c, i) => doc.text(latin(c), xs[i], y, { width: widths[i] * width - 4, lineBreak: false, ellipsis: true })); doc.y = y + rowH; doc.moveTo(left, doc.y - 3).lineTo(left + width, doc.y - 3).strokeColor("#cbd5e1").lineWidth(0.5).stroke(); };
      head(); doc.font("Helvetica").fontSize(8);
      if (!rows.length) { doc.fillColor("#64748b").text("None.", left, doc.y); doc.fillColor("#000000"); }
      for (const row of rows) { if (doc.y + rowH > bottom) { footer(); doc.addPage(); head(); doc.font("Helvetica").fontSize(8); } const y = doc.y; row.forEach((v, i) => doc.text(latin(v), xs[i], y, { width: widths[i] * width - 4, lineBreak: false, ellipsis: true })); doc.y = y + rowH; }
      doc.moveDown(0.8);
    };
    table("Summary", ["Item", "Value"], [0.6, 0.4], r.summary);
    table("Expenses by category (approved + waiting for approval)", ["Category", "Currency", "Total"], [0.5, 0.2, 0.3], r.categories);
    table("Month-close checklist (bank and receipts)", ["Check", "Count", "Status"], [0.65, 0.12, 0.23], r.checklist);
    table("Commission earned this month", ["Payee", "Currency", "Amount"], [0.5, 0.2, 0.3], r.commission);
    table("Payout batches", ["Prepared", "Pay to", "Amount", "Status", "Reference"], [0.15, 0.3, 0.2, 0.15, 0.2], r.batches);
    table("Account reconciliation", ["Account", "Cur.", "Opening", "In", "Out", "Expected", "Statement", "Diff.", "Status"], [0.18, 0.06, 0.11, 0.1, 0.1, 0.11, 0.11, 0.09, 0.14], r.reconciliation || []);
    table("All expenses", ["Ref", "Date", "Vendor", "Category", "Amount", "Approval", "Payment", "Recon.", "Docs"], [0.13, 0.09, 0.16, 0.12, 0.12, 0.11, 0.09, 0.09, 0.09], r.expenses);
    footer(); doc.end();
  });
}

async function ownerEmails() {
  const { orgMembers } = await getOrgCollections();
  return (await orgMembers.find({ orgId: oid(), role: "owner", status: "active" }).project({ email: 1 }).toArray()).map((m) => m.email);
}

/** Emails the report (PDF + CSV) to the owner and logs it. */
export async function sendReport(ctx, period) {
  const r = await buildReport(ctx, period); const pdf = await reportPdf(r); const csv = reportCsv(r);
  const to = await ownerEmails(); if (!to.length) fail(409, "No owner to send it to.", "NO_OWNER");
  const { sendEmail } = await import("../email.js");
  const lines = r.summary.map(([k, v]) => `${k}: ${v}`).join("\n");
  const res = await sendEmail({ to, subject: `Inaya finance & sales report: ${period}`, text: `The ${period} report is attached (PDF and spreadsheet).\n\n${lines}\n\nPrepared by ${ctx.email}. Open inayanetwork.com/ops to approve anything waiting.`, html: `<p>The <b>${period}</b> finance &amp; sales report is attached (PDF and spreadsheet).</p><ul>${r.summary.map(([k, v]) => `<li>${k}: <b>${String(v).replace(/[<>&]/g, "")}</b></li>`).join("")}</ul><p>Prepared by ${ctx.email.replace(/[<>&]/g, "")}. <a href="https://www.inayanetwork.com/ops">Open the portal</a> to approve anything waiting.</p>`, attachments: [{ filename: `inaya-report-${period}.pdf`, content: pdf.toString("base64"), contentType: "application/pdf" }, { filename: `inaya-report-${period}.csv`, content: Buffer.from(csv, "utf8").toString("base64"), contentType: "text/csv" }] });
  await (await ccol()).insertOne({ orgId: oid(), kind: K.report, period, sentAt: nowIso(), sentBy: ctx.email, to, sent: !!res?.sent });
  await audit(ctx.email, "OPS_REPORT_SENT", { period, sent: !!res?.sent });
  return { sent: !!res?.sent, to: to.length };
}

// ---------------------------------------------------------------- reminders (daily cron; acts on the 5th, 10th and 15th)
export async function runReminders(now = new Date()) {
  const day = now.getUTCDate(); if (!DEADLINES.reminderDays.includes(day)) return { skipped: true, day };
  if (deadlines(now)[0].date.slice(0, 7) !== now.toISOString().slice(0, 7)) return { skipped: true, day, reason: "before the first close" };
  if (day === DEADLINES.payoutDay && !(await salesTeamActive())) return { skipped: true, day, reason: "no active sales team yet" };
  const { orgMembers } = await getOrgCollections(); const org = oid(); const period = closingPeriod(now); const key = `${now.toISOString().slice(0, 10)}`;
  const c = await ccol(); if (await c.findOne({ orgId: org, kind: K.reminder, key })) return { already: true };
  await c.insertOne({ orgId: org, kind: K.reminder, key, createdAt: nowIso() });
  const preparers = await orgMembers.find({ orgId: org, status: "active", accessScope: SCOPE }).project({ email: 1, role: 1 }).toArray();
  const owners = await ownerEmails(); const { sendEmail } = await import("../email.js"); let sent = 0;
  const list = (todo) => todo.filter((t) => t.count).map((t) => `- ${t.label}: ${t.count}`).join("\n") || "- Nothing open. Well done.";
  for (const p of preparers) {
    const d = await dashboard({ email: p.email, role: "preparer", isOwner: false }, now);
    const what = day === 5 ? `Five days to close ${period} (due on the 10th).` : day === 10 ? `Today is the deadline: close ${period} and send the report to the owner.` : `Today is the deadline to pay ${period} commission.`;
    const r = await sendEmail({ to: p.email, subject: `Inaya: ${what}`, text: `${what}\n\nOpen items:\n${list(d.todo)}\n\nOpen https://www.inayanetwork.com/ops` }); if (r?.sent) sent++;
  }
  if (day !== 5 && owners.length) {
    const d = await dashboard({ email: owners[0], role: "owner", isOwner: true }, now);
    const r = await sendEmail({ to: owners, subject: day === 10 ? `Inaya: ${period} report due today` : `Inaya: commission payouts due today`, text: `Waiting for you:\n${list(d.todo)}\n\nOpen https://www.inayanetwork.com/ops` }); if (r?.sent) sent++;
  }
  return { day, preparers: preparers.length, sent };
}
