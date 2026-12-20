// src/lib/salesPortal/mail.js -- minimal-content partner emails (no prospect data; link to the signed-in portal).
import { sendEmail } from "../email.js";
const site = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://www.inayanetwork.com").replace(/\/$/, "");

export async function sendSalesInviteEmail({ to, name }) {
  const url = `${site()}/sales`;
  return sendEmail({
    to,
    subject: "Your Inaya Sales Partner Portal invitation",
    text: `Hi ${name},\n\nInaya Network has invited you to the Inaya Sales Partner Portal, where you'll complete onboarding, register leads, manage your pipeline and see your commission.\n\nOpen ${url} and sign in with this email address; we'll email you a secure sign-in link.\n\nInaya Network`,
    html: `<p>Hi ${name.replace(/[<>&]/g, "")},</p><p>Inaya Network has invited you to the <b>Inaya Sales Partner Portal</b>, where you'll complete onboarding, register leads, manage your pipeline and see your commission.</p><p><a href="${url}">Open the portal</a> and sign in with this email address; we'll email you a secure sign-in link.</p><p>Inaya Network</p>`,
  });
}

/** Affiliate program emails: application received / approved / rejected. No reasons or internal notes are sent. */
export async function sendAffiliateEmail(kind, { to, name }) {
  const n = String(name || "").replace(/[<>&]/g, ""); const portal = `${site()}/affiliates/portal`;
  const m = {
    received: ["We received your Inaya affiliate application", `Thank you for applying to the Inaya Affiliate & Partner Program. We review every application by hand and will email you the outcome.`],
    approved: ["Your Inaya affiliate application is approved", `Your application to the Inaya Affiliate & Partner Program is approved. Open ${portal}, sign in with this email address, read and accept the Affiliate Terms, and you'll get your referral link.`],
    rejected: ["Your Inaya affiliate application", `Thank you for your interest in the Inaya Affiliate & Partner Program. We are not able to approve your application at this time.`],
  }[kind];
  if (!m) return null;
  return sendEmail({ to, subject: m[0], text: `Hi ${n},\n\n${m[1]}\n\nInaya Network`, html: `<p>Hi ${n},</p><p>${m[1].replace(portal, `<a href="${portal}">${portal}</a>`)}</p><p>Inaya Network</p>` });
}

/** Customer Success emails: invitation and "a customer was assigned to you". No customer details in the email. */
export async function sendSuccessEmail(kind, { to, name }) {
  const n = String(name || "").replace(/[<>&]/g, ""); const portal = `${site()}/success`;
  const m = {
    invite: ["Your Inaya Customer Success portal", `Inaya Network has invited you to the Inaya Customer Success portal, where you'll see the customers assigned to you, their onboarding checklist and deadlines, and your fees. Open ${portal} and sign in with this email address; we'll email you a secure sign-in link.`],
    assigned: ["A new Inaya customer is assigned to you", `A new customer has been assigned to you. Please hold the kickoff call within 3 business days. Open ${portal} to see the details.`],
  }[kind];
  if (!m) return null;
  return sendEmail({ to, subject: m[0], text: `Hi ${n},\n\n${m[1]}\n\nInaya Network`, html: `<p>Hi ${n},</p><p>${m[1].replace(portal, `<a href="${portal}">${portal}</a>`)}</p><p>Inaya Network</p>` });
}
