// src/lib/erx/delegation.js -- WHAT a rule may do by itself, and how it is measured (ERX SOW 4.4; founder decision 22 Dec 2026).
//
//   transfer   ask for stock to be moved between two branches       measured in the product's unit
//   step       open a task, tell people, start one of the company's own automations, run something again, start a customer order   counted
//   reminder   payment reminder, only in wording the owner approved  money, counted
//   supplier   create or send an order to one named supplier         money
//   bank       record an incoming payment that fits exactly one invoice   money
//
// Everything else always needs a person: an email to a customer or supplier, a decision (leave, a booking) and switching access off. Paying anyone, payroll and access rights are no action at all in ERX, so no rule can
// reach them. A money rule is for one currency: an amount in another currency has no rule. Pure: no database here.
import { r6, sid } from "./store.js";
import { amount, money, unitWord } from "./words.js";

const val = (x) => (x.type === "purchase.order" ? r6(x.args.quantity * x.args.unitPrice) : x.args.amount);
export const KINDS = {
  transfer: { commands: ["transfer.request"], label: "Ask for stock to be moved between two branches", measure: (x) => ({ n: x.args.quantity, unit: x.args.unit }), key: (s) => `${sid(s.productId)}|${sid(s.fromWarehouseId)}|${sid(s.toWarehouseId)}`, from: (x) => x.args, needs: "No delegation rule covers this product and pair of branches.", noun: "request" },
  step: { commands: ["task.open", "order.start", "people.notify", "automation.start", "twin.check", "job.retry"], label: "Internal steps: open tasks, tell people, run What-If checks, start automations, run again, start orders", measure: () => ({ n: 1, unit: "step" }), key: () => "step", from: () => ({}), needs: "No delegation rule covers this step.", noun: "step" },
  reminder: { commands: ["invoice.remind"], label: "Send payment reminders in the approved wording", money: true, measure: (x) => ({ n: val(x), unit: x.args.currency }), key: (s) => `remind|${s.currency}`, from: (x) => ({ currency: x.args.currency }), needs: "No delegation rule covers reminders in this currency.", noun: "reminder" },
  supplier: { commands: ["purchase.order", "purchase.send"], label: "Small orders with a supplier you know", money: true, measure: (x) => ({ n: val(x), unit: x.args.currency }), key: (s) => `supplier|${sid(s.supplierId)}|${s.currency}`, from: (x) => ({ supplierId: x.args.supplierId, currency: x.args.currency }), needs: "No delegation rule covers this supplier and currency.", noun: "order" },
  bank: { commands: ["bank.confirm_match"], label: "Record incoming payments that fit exactly one invoice", money: true, measure: (x) => ({ n: val(x), unit: x.args.currency }), key: (s) => `bank|${s.currency}`, from: (x) => ({ currency: x.args.currency }), needs: "No delegation rule covers bank lines in this currency.", noun: "payment" },
};
export const kindOf = (type) => Object.keys(KINDS).find((k) => KINDS[k].commands.includes(type)) || null;
/** The kind of rule a workflow can have, from what it does when a person approves. */
export const kindOfWorkflow = (wf) => (wf ? kindOf(wf.action) : null);
export const scopeKeyOf = (workflow, kind, scope) => `${workflow}|${KINDS[kind].key(scope)}`;
export const measureOf = (command) => { const k = kindOf(command?.type); return k ? KINDS[k].measure(command) : null; };

/** "12 cartons", "$250.00", "3 steps" in the unit of a rule. */
export const say = (kind, n, unit) => (KINDS[kind].money ? money(n, unit) : kind === "step" ? `${n} ${n === 1 ? "step" : "steps"}` : amount(n, unit));
export const unitsOf = (kind, unit) => (KINDS[kind].money ? unit : unitWord(unit, 2));

// ---------------------------------------------------------------- the owner's wording for payment reminders
export const PLACEHOLDERS = ["customer", "invoice", "amount", "due", "company"];
/** null when the text can be used: only known placeholders, and the invoice and the amount are always named. */
export function wordingProblem({ subject, text }) {
  if (typeof subject !== "string" || subject.trim().length < 5 || subject.length > 150 || /[\r\n]/.test(subject)) return "Write a subject of 5 to 150 characters on one line."; if (typeof text !== "string" || text.trim().length < 30 || text.length > 3000) return "Write a message of 30 to 3,000 characters.";
  for (const m of `${subject} ${text}`.matchAll(/\{([^{}]*)\}/g)) if (!PLACEHOLDERS.includes(m[1])) return `{${m[1].slice(0, 30)}} isn't known. Use ${PLACEHOLDERS.map((p) => `{${p}}`).join(", ")}.`;
  for (const p of ["invoice", "amount"]) if (!text.includes(`{${p}}`)) return `The message has to name the ${p}: put {${p}} in it.`; return null;
}

/** Reasons that belong to one kind only. Empty = no objection. */
export function kindObjections({ kind, policy, finding, settings }) {
  const a = finding.command.args; const out = [];
  if (finding.material?.ownRule && finding.material.alone !== true) out.push("This rule asks you first. Change the rule to let it act by itself.");
  if (kind === "reminder") {
    if (!settings.reminderWording?.approvedAt) out.push("The owner hasn't approved the wording of the reminders yet (Settings).");
    if (a.round > (policy.limits.maxRound || 1)) out.push(`This is reminder ${a.round}. The rule may send up to reminder ${policy.limits.maxRound || 1}; a person decides about the next one.`);
  }
  if (kind === "bank") {
    const t = a.targets; if (a.direction !== "CREDIT" || t.length !== 1 || t[0].kind !== "INVOICE" || Math.round(t[0].amount * 100) !== Math.round(a.amount * 100)) out.push("Only a received payment that fits exactly one invoice, to the cent, may be recorded by a rule.");
    if (finding.material?.manual) out.push("A person chose this match, so a person confirms it.");
  }
  return out;
}
