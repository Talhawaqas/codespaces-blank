// src/lib/erx/workflows/finance.js -- bank reconciliation through the same flow (ERX SOW 6 "Finance reconciliation").
//   bookkeeper.match    one bank line fits one open invoice or bill exactly -> a person confirms it, the payment is recorded ONCE
//                       two equally good candidates, a partial amount, another currency -> an exception a person decides
//   finance.unmatched   a bank line nothing fits -> ONE reconciliation case (a private finance task), done when the line is explained
//   finance.overdue     a sent invoice is past its due date and still unpaid -> one follow-up task for the person who owns the customer
// Nothing here pays anyone, marks an invoice paid or posts a journal: those keep their own approvals.
import { getOrgCollections } from "../../orgs.js";
import { canAccessFinance, canPrepareFinance, canManageOrg, canAccessDepartment } from "../../orgGates.js";
import { getBookkeeperCollections } from "../../bookkeeper/db.js";
import { getSettings } from "../../bookkeeper/settings.js";
import { findMatches, loadCandidates } from "../../bookkeeper/match.js";
import { cents, fromCents } from "../../bookkeeper/common.js";
import { responsible } from "../actions.js";
import { oid, sid, clean, r6, getErxSettings } from "../store.js";
import { address, writtenBy } from "../mail.js";
import { addDays } from "../shortage.js";
import { zonedDateKey } from "../../engagement/time.js";
import { money, day, stop, plural } from "../words.js";

const PENDING = ["SUGGESTED", "AUTO_MATCHED", "HUMAN_REVIEW", "UNMATCHED", "EXCEPTION"];
const txnLink = (t) => ({ view: "bookkeeper", section: "transactions", id: sid(t._id) });
const targetLink = (kind, id) => (kind === "INVOICE" ? { view: "finance", section: "invoices", id } : kind === "EXPENSE" ? { view: "finance", section: "expenses", id } : { view: "bookkeeper", section: "documents", id });
const seesFinance = (m, p) => canAccessFinance(m) && (canManageOrg(m) || !p.departmentId || canAccessDepartment(m, p.departmentId));
const kindWord = { INVOICE: "invoice", EXPENSE: "expense", BK_DOCUMENT: "supplier bill" };
const named = (x) => `${kindWord[x.kind] || "record"} ${x.number || sid(x.id).slice(-6).toUpperCase()}${x.party ? ` (${clean(x.party, 80)})` : ""}`;
const bankText = (t) => clean(t.description || t.reference || "no text", 140);

async function pending({ orgId, caseKey, cursor, limit }) {
  const c = await getBookkeeperCollections(); const o = oid(orgId);
  const q = caseKey ? { _id: oid(caseKey), orgId: o, status: { $in: PENDING } } : { orgId: o, status: { $in: PENDING }, ...(cursor ? { _id: { $gt: oid(cursor) } } : {}) };
  const rows = await c.bkTransactions.find(q).sort({ _id: 1 }).limit(caseKey ? 1 : limit || 200).toArray(); const matches = rows.length ? await c.bkMatches.find({ orgId: o, transactionId: { $in: rows.map((t) => t._id) }, status: { $in: ["SUGGESTED", "AUTO_MATCHED"] } }).toArray() : [];
  const byTxn = new Map(); for (const m of matches) byTxn.set(sid(m.transactionId), [...(byTxn.get(sid(m.transactionId)) || []), m]);
  return { rows, byTxn, nextCursor: !caseKey && rows.length === (limit || 200) ? sid(rows.at(-1)._id) : null };
}
/** Open amounts as they are now, without counting what this same bank line is provisionally linked to. */
function candidatesFor(all, own) {
  const back = new Map(); for (const m of own) if (m.status === "AUTO_MATCHED") back.set(`${m.targetKind}:${m.targetId}`, (back.get(`${m.targetKind}:${m.targetId}`) || 0) + m.allocation);
  return all.map((x) => (back.has(`${x.kind}:${x.id}`) ? { ...x, open: Math.min(x.total ?? Infinity, r6(x.open + back.get(`${x.kind}:${x.id}`))) } : x)).filter((x) => x.open > 0 || x.alreadyPaid);
}

export const bankMatch = {
  key: "bookkeeper.match", recordType: "BANK_LINE", done: "One payment is recorded and the bank line is matched", nothing: "No money moves.", module: "bookkeeper", modules: ["bookkeeper", "finance"], label: "Bank line to recorded payment", rule: "bank-match-v1", action: "bank.confirm_match", owner: "Finance", sensitive: true,
  about: "Finds a bank line that fits one open invoice or bill exactly and records the payment once after someone in finance confirms. Anything unclear stays with a person.",
  trigger: "An imported bank line has the same amount and the same reference or customer as one open invoice or bill",
  config: [], audience: canAccessFinance, approver: canPrepareFinance, canSee: seesFinance, canApproveFinding: seesFinance, confirmBy: null,
  async detect(ctx) {
    const { rows, byTxn, nextCursor } = await pending(ctx); const findings = []; if (!rows.length) return { findings, nextCursor, checked: 0 };
    const settings = await getSettings(ctx.orgId); const cache = {}; const load = async (t) => (cache[t.direction] ||= await loadCandidates({ orgId: ctx.orgId, txn: t, includeSettled: true }));
    for (const t of rows) {
      const own = byTxn.get(sid(t._id)) || []; if (!own.length) continue; // nothing suggested: finance.unmatched looks after it
      const cands = candidatesFor(await load(t), own); const f = judge(t, own, cands, await findMatches({ orgId: ctx.orgId, txn: t, settings, candidates: cands })); if (f) findings.push(f);
    }
    return { findings, nextCursor, checked: rows.length };
  },
};

function judge(t, own, cands, found) {
  const get = (kind, id) => cands.find((x) => x.kind === kind && x.id === sid(id)); const incoming = t.direction === "CREDIT"; const sum = money(t.amount, t.currency); const manual = own.every((m) => m.matchType === "MANUAL");
  const base = { caseKey: sid(t._id), departmentId: sid(t.departmentId), eventAt: t.createdAt || t.date, priority: t.amount >= 10000 ? "HIGH" : "MEDIUM", source: { type: "BANK_TRANSACTION", id: sid(t._id), label: `${incoming ? "Received" : "Paid"} ${sum} on ${day(t.date)}` },
    inputs: { amount: t.amount, currency: t.currency, date: t.date, direction: t.direction, bankText: bankText(t) },
    evidence: [{ label: incoming ? "Money received" : "Money paid", value: sum, detail: `${day(t.date)}; the bank wrote "${bankText(t)}"`, link: txnLink(t), source: { type: "BANK_TRANSACTION", id: sid(t._id), at: t.updatedAt || t.createdAt || null } }] };
  const line = (x) => ({ label: `Open ${kindWord[x.kind]}`, value: `${money(x.open, x.currency)} open`, detail: `${named(x)}${x.dueDate ? `, due ${day(x.dueDate)}` : x.date ? `, dated ${day(x.date)}` : ""}`, link: targetLink(x.kind, x.id), source: { type: x.kind, id: sid(x.id), at: null } });
  const exception = (why, list, code) => ({ ...base, title: `${sum} ${incoming ? "received" : "paid"} needs a person`, summary: why, command: null, missing: [{ code, text: why, link: txnLink(t) }], material: { code, targets: list.map((x) => `${x.kind}:${x.id}:${x.open}`).sort() }, evidence: [...base.evidence, ...list.slice(0, 4).map(line)],
    alternatives: [...list.slice(0, 4).map((x) => ({ key: `${x.kind}:${x.id}`, label: `It is for ${named(x)}`, detail: `${money(x.open, x.currency)} open. Choose it on the bank line in the AI Bookkeeper.` })), { key: "leave", label: "Leave it open", detail: "Nothing is recorded." }], expected: "Nothing is recorded until a person chooses." });

  const chosen = own.map((m) => ({ m, cand: get(m.targetKind, m.targetId) })); if (chosen.some((x) => !x.cand)) return null; // the bookkeeper suggests again on its next run
  const paidAlready = chosen.find((x) => x.cand.alreadyPaid); if (paidAlready) return exception(`${named(paidAlready.cand)[0].toUpperCase()}${named(paidAlready.cand).slice(1)} is already marked paid, so this may be a second payment.`, chosen.map((x) => x.cand), "ALREADY_PAID");
  const short = chosen.find((x) => cents(x.m.allocation) > cents(x.cand.open)); if (short) return exception(`More money than is still open: ${money(short.m.allocation, t.currency)} against ${money(short.cand.open, short.cand.currency)} for ${named(short.cand)}.`, chosen.map((x) => x.cand), "OVERPAID");
  if (!manual) {
    // same amount, same customer and no invoice number in the bank text: a nearer due date isn't proof, so it stays a person's choice
    const rivals = found.best && !found.best.signals.reference ? found.alternatives.filter((x) => /^EXACT/.test(x.type) && x.confidence >= 0.9 && !x.cand.alreadyPaid) : [];
    if (found.decision === "AMBIGUOUS" || rivals.length) { const tie = [found.best, ...(rivals.length ? rivals : found.alternatives.filter((x) => x.confidence >= found.best.confidence - 0.005))].map((x) => x.cand); return exception(`${tie.length === 2 ? "Two" : tie.length} records fit equally well: ${tie.map(named).join(" and ")}. The bank text doesn't say which one was paid.`, tie, "CHOICE"); }
    const best = found.combined || found.best; if (!best) return null;
    const target = found.combined ? found.combined.parts : [{ kind: best.cand.kind, id: best.cand.id }]; const same = target.length === own.length && target.every((p) => own.some((m) => m.targetKind === p.kind && m.targetId === sid(p.id))); if (!same) return null;
    const list = chosen.map((x) => x.cand); const exact = found.combined ? best.confidence >= 0.98 : best.type === "EXACT" && best.confidence >= 0.95;
    if (!exact) return exception(found.combined ? `${sum} equals ${list.length} open amounts together, but the bank text doesn't name them all.` : best.type === "PARTIAL" ? `${sum} is less than the ${money(best.cand.open, best.cand.currency)} open on ${named(best.cand)}.` : /CURRENCY/.test(best.type) ? `${sum} was compared with ${named(best.cand)} in ${best.cand.currency}. Someone has to confirm the rate.` : best.discrepancy ? `${stop(best.discrepancy)} It looks like ${named(best.cand)}, but the amounts differ.` : `It could be ${named(best.cand)}, but the signs aren't strong enough to say so.`, list, "WEAK");
  }
  const parts = chosen.map((x) => ({ kind: x.m.targetKind, id: sid(x.m.targetId), number: x.cand.number || null, amount: x.m.allocation })); const total = fromCents(parts.reduce((n, p) => n + cents(p.amount), 0)); const names = chosen.map((x) => named(x.cand)).join(" and ");
  if (chosen.some((x) => x.cand.kind === "BK_DOCUMENT" && incoming)) return exception(`It matches ${names}, which was captured from a file. Confirm it in the AI Bookkeeper.`, chosen.map((x) => x.cand), "CAPTURED");
  const why = manual ? "A person in finance chose this." : (found.combined || found.best).explanation.join(" ");
  return { ...base, title: `${sum} ${incoming ? "received" : "paid"} is for ${names}`, summary: `${stop(names[0].toUpperCase() + names.slice(1))} ${why}`, material: { parts, status: "EXACT", ...(manual ? { manual: true } : {}) }, missing: [],
    cautions: total < t.amount - 0.005 ? [{ code: "REST", text: `${money(r6(t.amount - total), t.currency)} of the bank line stays without a record.` }] : [],
    evidence: [...base.evidence, ...chosen.map((x) => line(x.cand)), { label: manual ? "Chosen by a person" : "Why it fits", value: manual ? "Yes" : `${Math.round((found.combined || found.best).confidence * 1000) / 10}% match`, detail: why, link: txnLink(t) }],
    workings: [{ label: "Bank line", formula: sum, result: money(t.amount, t.currency) }, { label: "Open amount", formula: chosen.map((x) => money(x.cand.open, x.cand.currency)).join(" + "), result: money(fromCents(chosen.reduce((n, x) => n + cents(x.cand.open), 0)), t.currency) }, { label: "Recorded against it", formula: parts.map((p) => money(p.amount, t.currency)).join(" + "), result: money(total, t.currency) }],
    command: { type: "bank.confirm_match", args: { transactionId: sid(t._id), date: String(t.date).slice(0, 10), direction: t.direction, amount: t.amount, currency: t.currency, targets: parts } },
    preview: { before: ["No payment is recorded for this bank line", ...chosen.map((x) => `${named(x.cand)}: ${money(x.cand.open, x.cand.currency)} open`)], after: [`${parts.length === 1 ? "One payment" : `${parts.length} payments`} recorded: ${money(total, t.currency)}`, "The bank line is confirmed and can't be used twice", ...(incoming ? ["A fully paid invoice gets a separate \"mark as paid\" approval"] : [])] },
    expected: `The payment is recorded once in Finance. No money moves${incoming ? " and the invoice isn't marked paid yet" : ""}.`,
    alternatives: [{ key: "confirm", chosen: true, label: "Record the payment", detail: names }, { key: "other", label: "Choose another record", detail: "On the bank line in the AI Bookkeeper." }, { key: "leave", label: "Leave it open", detail: "The bank line stays unconfirmed." }] };
}

export const unmatched = {
  key: "finance.unmatched", recordType: "BANK_LINE", done: "The bank line is matched or explained", nothing: "Nothing is posted to the books.", module: "finance", modules: ["finance", "bookkeeper"], label: "Unexplained bank line to a case", rule: "bank-unmatched-v1", action: "task.open", owner: "Finance", sensitive: true, recheckHours: 72,
  about: "Opens one private case for a bank line that fits nothing, so someone finds out what it is.", trigger: "No invoice, bill or expense fits a bank line some days after it was imported",
  config: [{ key: "waitDays", label: "Days before a case is opened", type: "number", min: 0, max: 60, default: 3 }], audience: canAccessFinance, approver: canPrepareFinance, canSee: seesFinance, canApproveFinding: seesFinance,
  async detect(ctx) {
    const { rows, byTxn, nextCursor } = await pending(ctx); const findings = []; const wait = Number.isFinite(ctx.config?.waitDays) ? ctx.config.waitDays : 3; const today = zonedDateKey(ctx.now, ctx.tz || "UTC"); let who = null;
    for (const t of rows) {
      if (byTxn.has(sid(t._id)) || !t.date) continue; const date = String(t.date).slice(0, 10); if (addDays(date, wait) > today) continue; const sum = money(t.amount, t.currency); const incoming = t.direction === "CREDIT";
      who ||= await responsible({ orgId: ctx.orgId, can: canPrepareFinance });
      findings.push({ caseKey: sid(t._id), departmentId: sid(t.departmentId), eventAt: t.createdAt || t.date, priority: t.amount >= 1000 ? "HIGH" : "MEDIUM", source: { type: "BANK_TRANSACTION", id: sid(t._id), label: `${incoming ? "Received" : "Paid"} ${sum} on ${day(date)}` }, title: `Nobody knows what ${sum} ${incoming ? "received" : "paid"} on ${day(date)} is for`,
        summary: `No open invoice, bill or expense fits it. The bank wrote "${bankText(t)}".`, inputs: { amount: t.amount, currency: t.currency, date, direction: t.direction }, material: { amount: t.amount, date }, evidence: [{ label: incoming ? "Money received" : "Money paid", value: sum, detail: `${day(date)}; the bank wrote "${bankText(t)}"`, link: txnLink(t), source: { type: "BANK_TRANSACTION", id: sid(t._id), at: t.updatedAt || null } }, { label: "Records that fit", value: "None", detail: "Amount, invoice number and name were compared", link: txnLink(t) }],
        command: { type: "task.open", args: { title: `Find out what ${sum} on ${day(date)} is for`, description: `The bank line fits no invoice, bill or expense. Match it, record what it is for, or dispute it with the bank, in the AI Bookkeeper.`, assigneeEmail: who, departmentId: sid(t.departmentId) || null, dueInDays: 3, priority: "MEDIUM", private: true } },
        preview: { before: ["The bank line is unexplained and nobody is on it"], after: [`One private task for ${who}`, "The case closes when the bank line is matched"] }, expected: "One private task is opened. No payment is recorded.",
        alternatives: [{ key: "case", chosen: true, label: "Open a case", detail: "One person looks into it" }, { key: "leave", label: "Leave it", detail: "It stays in the review list" }] });
    }
    return { findings, nextCursor, checked: rows.length };
  },
};

/** How a payment reminder reads. The owner's own wording (Settings) replaces the text; the same placeholders are filled in. */
export const MAX_REMINDERS = 3;
const TEXTS = [null, "Our records show that invoice {invoice} for {amount}, due {due}, is still open.\n\nIf you have already paid, thank you, and please ignore this message. If not, could you let us know when we can expect the payment?", "We wrote to you about invoice {invoice} for {amount}, due {due}. It is still open.\n\nPlease pay it this week, or reply with the date you plan to pay.", "Invoice {invoice} for {amount}, due {due}, is still unpaid after two reminders.\n\nPlease pay it now or contact us today, so we can agree on a solution."];
const SUBJECTS = [null, "Reminder: invoice {invoice} is due", "Second reminder: invoice {invoice}", "Final reminder: invoice {invoice}"];
export function reminderText({ wording = null, round, customer, invoice, amount: sum, due, company }) {
  const fill = (t) => t.replace(/\{(customer|invoice|amount|due|company)\}/g, (_, k) => ({ customer, invoice, amount: sum, due, company })[k]); const std = standardWording()[`round${round}`]; const body = wording?.[`round${round}`]?.text || std.text; const subject = wording?.[`round${round}`]?.subject || std.subject;
  return { subject: clean(fill(subject), 200), text: fill(body).slice(0, 5000) };
}
export const standardWording = () => Object.fromEntries([1, 2, 3].map((n) => [`round${n}`, { subject: SUBJECTS[n], text: `Hello {customer},\n\n${TEXTS[n]}\n\nKind regards,\n{company}` }]));
const reminderWording = async (orgId) => (await getErxSettings(orgId)).reminderWording || null;

export const overdue = {
  key: "finance.overdue", recordType: "INVOICE", done: "The invoice is paid", nothing: "The invoice isn't changed.", module: "finance", modules: ["finance"], label: "Overdue invoice to a payment reminder", rule: "invoice-overdue-v2", action: "invoice.remind", owner: "Finance", recheckHours: 168,
  about: "Prepares a payment reminder for an invoice that is past its due date and still unpaid, at most three with a week in between. After that, or without an email address, finance gets a task to call.", trigger: "A sent invoice is unpaid some days after its due date",
  config: [{ key: "graceDays", label: "Days after the due date", type: "number", min: 0, max: 90, default: 7 }], audience: canAccessFinance, approver: canPrepareFinance, canSee: seesFinance, canApproveFinding: seesFinance,
  async detect(ctx) {
    const { invoices, crmContacts } = await getOrgCollections(); const o = oid(ctx.orgId); const grace = Number.isFinite(ctx.config?.graceDays) ? ctx.config.graceDays : 7; const today = zonedDateKey(ctx.now, ctx.tz || "UTC"); const limit = ctx.limit || 200;
    const q = { orgId: o, deletedAt: null, status: { $in: ["SENT", "OVERDUE"] }, dueDate: { $type: "string", $lt: addDays(today, -grace) } }; if (ctx.caseKey) q._id = oid(ctx.caseKey); else if (ctx.cursor) q._id = { $gt: oid(ctx.cursor) };
    const rows = await invoices.find(q).sort({ _id: 1 }).limit(limit).toArray(); const findings = []; if (!rows.length) return { findings, checked: 0 };
    const people = new Map((await crmContacts.find({ orgId: o, _id: { $in: rows.map((i) => i.contactId).filter(Boolean) } }).project({ name: 1, company: 1, email: 1 }).toArray()).map((x) => [sid(x._id), x])); const from = await writtenBy(ctx.orgId); const wording = await reminderWording(ctx.orgId); const c = await getBookkeeperCollections(); const al = new Map((await c.bkMatches.aggregate([{ $match: { orgId: o, targetKind: "INVOICE", targetId: { $in: rows.map((i) => sid(i._id)) }, status: { $in: ["AUTO_MATCHED", "CONFIRMED", "RECONCILED"] } } }, { $group: { _id: "$targetId", sum: { $sum: "$allocation" } } }]).toArray()).map((x) => [x._id, x.sum]));
    for (const i of rows) {
      const open = fromCents(cents(i.total) - cents(al.get(sid(i._id)) || 0)); if (!(open > 0)) continue; const due = String(i.dueDate).slice(0, 10); const late = Math.round((Date.parse(today) - Date.parse(due)) / 86400000); const p = people.get(sid(i.contactId)); const name = clean(p?.company || p?.name || "the customer", 80); const link = targetLink("INVOICE", sid(i._id));
      const who = await responsible({ orgId: ctx.orgId, email: i.createdByEmail, can: canAccessFinance }); const currency = i.currency || "USD"; const rows2 = i.reminders || []; const sent = rows2.filter((r) => ["SENT", "DEMO"].includes(r.state)); const to = address(p?.email); const lost = rows2.some((r) => r.state === "SENDING" && ctx.now - Date.parse(r.at) > 3600000);
      if (sent.length && ctx.now - Date.parse(sent.at(-1).at) < 7 * 86400000 && !ctx.caseKey) continue; // the customer was just asked
      const round = sent.length + 1; const write = to && !lost && round <= MAX_REMINDERS; const message = write ? reminderText({ wording, round, customer: name, invoice: i.invoiceNumber, amount: money(open, currency), due: `${day(due, new Date(`${due}T00:00:00Z`))} ${due.slice(0, 4)}`, company: from.company }) : null;
      findings.push({ caseKey: sid(i._id), departmentId: sid(i.departmentId), eventAt: due, priority: late > 30 ? "HIGH" : "MEDIUM", source: { type: "INVOICE", id: sid(i._id), label: `Invoice ${i.invoiceNumber}` }, title: `Invoice ${i.invoiceNumber} is past its due date`, summary: `${name} still owes ${money(open, i.currency || "USD")}, due ${day(due)}.`,
        inputs: { invoice: i.invoiceNumber, open, currency: i.currency || "USD", due }, material: { open, due }, evidence: [{ label: "Still open", value: money(open, i.currency || "USD"), detail: `Invoice ${i.invoiceNumber} to ${name}, total ${money(i.total, i.currency || "USD")}`, link, source: { type: "INVOICE", id: sid(i._id), at: i.updatedAt || null } }, { label: "Due", value: day(due), detail: `${plural(late, "day")} ago`, link }],
        ...(write ? {
          command: { type: "invoice.remind", args: { invoiceId: sid(i._id), invoiceNumber: i.invoiceNumber, round, amount: open, currency, to, ...message, replyTo: from.replyTo, company: from.company } },
          preview: { before: [`Invoice ${i.invoiceNumber}: ${money(open, currency)} open`, sent.length ? `${plural(sent.length, "reminder")} sent, no payment` : "The customer hasn't been reminded"], after: [`One email to ${to}`, "The case closes when the invoice is paid", round < MAX_REMINDERS ? "Still unpaid after a week: the next reminder is proposed" : "Still unpaid after a week: finance gets a task to call"], message: { to, ...message, replyTo: from.replyTo } }, expected: "The customer gets one email. The invoice itself isn't changed.", alternatives: [{ key: "remind", chosen: true, label: `Send reminder ${round}`, detail: `To ${to}` }, { key: "wait", label: "Wait", detail: "Look again later" }] } : {
          command: { type: "task.open", args: { title: `Follow up on invoice ${i.invoiceNumber}`, description: `${name} still owes ${money(open, i.currency || "USD")}, due ${day(due)}. Ask when it will be paid and note the answer.`, assigneeEmail: who, departmentId: sid(i.departmentId) || null, dueInDays: 2, priority: late > 30 ? "HIGH" : "MEDIUM", private: true } },
        preview: { before: [`Invoice ${i.invoiceNumber}: ${money(open, i.currency || "USD")} open, nobody is on it`, ...(lost ? ["It isn't known whether the last reminder arrived"] : round > MAX_REMINDERS ? [`${plural(sent.length, "reminder")} sent, no payment`] : !to ? ["The customer has no email address"] : [])], after: [`One task for ${who}`, "The follow-up closes when the invoice is paid"] }, expected: "One task is opened. Nothing is sent to the customer.", alternatives: [{ key: "task", chosen: true, label: "Open a follow-up", detail: `For ${who}` }, { key: "wait", label: "Wait", detail: "Look again in a week" }] }) });
    }
    return { findings, nextCursor: !ctx.caseKey && rows.length === limit ? sid(rows.at(-1)._id) : null, checked: rows.length };
  },
};
