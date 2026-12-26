// src/lib/code/private/sales.js -- the parts of plans.js that touch the outside: invoice numbers, the saved Payoneer
// link, emails, and both places where orders are kept. On only with INAYA_CODE_SALES=on.
import { closeOrder, dueReminders, listOrders } from "./plans.js";
export const salesOn = () => process.env.INAYA_CODE_SALES === "on";
const FROM_US = "contact@inayanetwork.com"; const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || ""));
const mail = async (m) => { try { const { sendEmail } = await import("../../email.js"); return await sendEmail({ replyTo: FROM_US, ...m }); } catch (e) { console.error("inaya-code mail failed:", e.message); return null; } };
const longDay = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function sales(kind) {
  if (!salesOn()) return null;
  return {
    /** Orders are in US dollars, because the permanent open-amount Payoneer link is. No link saved = we email the way to pay. */
    async open() { const { getPaymentChannels, nextInvoiceNumber } = await import("../../invoicing.js"); const [ch, number] = [await getPaymentChannels(), await nextInvoiceNumber()]; return { number, payLink: ch.payoneer?.link || "" }; },
    async tell({ order: o, planName, name, email }) {
      const what = o.pack ? `${planName}, ${o.interval === "year" ? "1 year" : "1 month"}` : `Inaya Code storage, ${planName}, ${o.interval === "year" ? "1 year" : `${o.months} month${o.months > 1 ? "s" : ""}`}`; const opens = o.pack ? "package" : "storage"; const parts = o.fee ? `Storage: $${o.amount - o.fee}\nYearly maintenance: $${o.fee}\nTotal: $${o.amount}` : `Total: $${o.amount}`;
      await mail({ to: FROM_US, ...(isEmail(email) ? { replyTo: email } : {}), subject: `[Inaya Code] Order ${o.number}: ${planName}, $${o.amount}`, text: `${email} (${name}, ${kind === "dapp" ? "dApp" : "Business OS"}) ordered ${what}.\n\n${parts}\nInvoice number: ${o.number}\n\nWhen the money is in Payoneer, open https://www.inayanetwork.com/admin/billing and press "Payment received" on this order. That opens the ${opens}.` });
      if (isEmail(email)) await mail({ to: email, subject: `Your Inaya Code order ${o.number}`, text: `Hi,\n\nThank you for your order.\n\n${what}\n${parts}\nInvoice number: ${o.number}\n\n${o.payLink ? `Pay by card here: ${o.payLink}\nOn that page, type the amount ($${o.amount}) and the invoice number (${o.number}) so we can match your payment.` : "We will email you a payment link."}\n\nYour ${opens} opens when we have confirmed the payment, usually within one working day (Monday to Saturday). You will get an email.\n\nQuestions? Just reply.\n\nInaya Network` });
    },
  };
}
async function books() { const { getOrgCollections } = await import("../../orgs.js"); const { spaceBook } = await import("./spaces.js"); return [{ kind: "business", orgs: (await getOrgCollections()).orgs }, { kind: "dapp", orgs: await spaceBook() }]; }
export const adminOrders = async () => listOrders(await books());
export async function adminClose(input) {
  const r = await closeOrder(await books(), input);
  if (r.ok && r.paidUntil && isEmail(r.by)) await mail({ to: r.by, subject: `Payment received: ${r.number}`, text: `Hi,\n\nThank you, we have received your payment for ${r.number}.\n\n${r.planName}: open until ${longDay(r.paidUntil)}. There is nothing else to do.\n\nInaya Network` });
  return r;
}
export async function remindPlans() {
  if (!salesOn()) return { skipped: "off" }; const due = await dueReminders(await books());
  for (const d of due) if (isEmail(d.to)) await mail(d.pack
    ? { to: d.to, subject: "Your Inaya Code package ends soon", text: `Hi,\n\nYour package (${d.planName}) is paid until ${longDay(d.paidUntil)}. We never charge automatically, so to keep it please order the next period in Inaya Code, under ${d.ai ? "AI" : "Your package"}.\n\n${d.ai ? "If you don't, nothing is deleted. Only the AI help stops." : "If you don't, nothing is deleted. You can still read your code, reviews and issues and save to your projects, but you can't start new reviews, issues, builds or deployments."}\n\nInaya Network` }
    : { to: d.to, subject: "Your Inaya Code storage ends soon", text: `Hi,\n\nYour ${d.planName} Inaya Code storage is paid until ${longDay(d.paidUntil)}. We never charge automatically, so to keep it open please order the next period in Inaya Code, under Storage.\n\nIf you don't, nothing is deleted. You can still read and download your code, but you can't save new changes while you use more than the free storage.\n\nInaya Network` });
  return { reminded: due.length };
}
