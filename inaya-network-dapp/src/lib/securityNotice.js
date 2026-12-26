// src/lib/securityNotice.js -- tells people about something they should check: a notice in the app and an email.
// Used for changed bank details, sign-ins from a new device and large exports. Never throws and never carries secrets: a mail
// that can't be sent must not stop the work it reports on.
import { createNotification } from "./notifications.js";
import { sendEmail } from "./email.js";
import { getOrgCollections, toObjectId } from "./orgs.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const lower = (e) => String(e || "").trim().toLowerCase();

/** The owner and admins, without the people named in `not`. */
export async function managersOf(orgId, { not = [], finance = false, ownerOnly = false } = {}) {
  const { orgMembers } = await getOrgCollections(); const skip = new Set(not.map(lower));
  const who = ownerOnly ? { role: "owner" } : { $or: [{ role: { $in: ["owner", "admin"] } }, ...(finance ? [{ financeRole: { $in: ["manager", "controller"] } }] : [])] };
  const rows = await orgMembers.find({ orgId: toObjectId(orgId), status: "active", ...who }, { projection: { email: 1 } }).limit(50).toArray();
  return [...new Set(rows.map((m) => lower(m.email)))].filter((e) => e && !skip.has(e));
}

/** `lines` are plain sentences; `key` makes it once per event and person. `orgId` null = about the person's own account (email only). */
export async function securityNotice({ orgId = null, to, type, title, lines, view = null, key, severity = "warning" }) {
  const people = [...new Set((to || []).map(lower))].filter(Boolean); let sent = 0;
  const base = process.env.NEXT_PUBLIC_APP_URL || "https://www.inayanetwork.com"; const path = view ? `/business?view=${view}` : "/business";
  const html = `<div style="font-family:Arial,sans-serif;max-width:520px;color:#10151f"><h1 style="font-size:19px;margin:16px 0 8px">${esc(title)}</h1>${lines.map((l) => `<p style="font-size:14px;line-height:1.6;margin:0 0 10px;color:#3a4250">${esc(l)}</p>`).join("")}<p style="margin:18px 0"><a href="${base}${path}" style="display:inline-block;padding:11px 20px;background:#0b6e72;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px">Open Inaya</a></p><p style="font-size:12px;color:#6b7280">Inaya sends this message by itself to keep your company safe. We never ask for your password by email.</p></div>`;
  await Promise.all(people.map(async (email) => {
    try {
      if (orgId) await createNotification({ scope: "org", orgId, targetEmail: email, category: "security", severity, type, title, body: lines.join(" "), sourceModule: "security", sourceId: key, actionUrl: path, dedupeKey: `${orgId}:${type}:${key}:${email}` });
      const r = await sendEmail({ to: email, subject: title, html, text: `${title}\n\n${lines.join("\n\n")}\n\n${base}${path}`, idempotencyKey: `${type}:${key}:${email}` }); if (r?.sent) sent++;
    } catch (e) { console.error("security notice failed (non-fatal):", e.message); }
  }));
  return { sent, people: people.length };
}
