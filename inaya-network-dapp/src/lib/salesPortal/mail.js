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
