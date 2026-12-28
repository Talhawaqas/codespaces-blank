// src/lib/freePlanCampaign.js -- Free-plan transition SOW Phase C: the reminder campaign, under owner control.
//
// Safety model (SOW 5.3):
//   * The campaign starts PAUSED. Nothing is sent until the admin approves ONE stage, typing the exact recipient count
//     the dry run showed at that moment; an approval lasts 24 hours and covers that stage only.
//   * The post-deadline policy sentence (AFTER_FREE_ACCESS) is the founder's decision (set 13 Dec 2026); if it is
//     null, previews show a placeholder and sending is refused.
//   * Eligibility is re-checked at send time for every company (a company that paid since the dry run is skipped).
//   * One email per company per stage, and one per address per stage (companies that share an owner email get one
//     message), claimed atomically on the company record before sending, so a retry or a second click cannot double-send.
//   * Pause works at any moment: every send checks it first. Batches are small and rate-limited.
// State lives on existing records: the campaign control and the audit rows in `billing_requests` (kind-discriminated, like
// the license ledger), per-company notice status on `orgs.freePlanTransition`. No new collection.
import { connectToDatabase } from "./mongodb.js";
import { getOrgCollections } from "./orgs.js";
import { buildTransitionReport, FREE_ACCESS_ENDS } from "./freePlanTransition.js";
import { PACKAGES, PACKAGE_ORDER } from "./orgPlans.js";
import { INTL_PRICES, formatMoney } from "./regionalPricing.js";
import { PK_PACKAGES } from "./pkPricing.js";

export const CAMPAIGN_ID = "free-plan-transition-2026";
export const STAGES = {
  s1: { label: "Main reminder and package guidance", suggested: "17 Dec" },
  s2: { label: "How to choose, pay and activate", suggested: "22 Dec" },
  s3: { label: "Final advance reminder", suggested: "28 Dec" },
  s4: { label: "Deadline notice", suggested: "28 Dec (PKT)" },
};
export const APPROVAL_TTL_MS = 24 * 3600 * 1000;
export const MAX_BATCH = 25;
export const SEND_GAP_MS = 600; // Resend default limit is 2 requests per second

/**
 * What happens after 31 Dec. Founder decision, 13 Dec 2026: "Restrict from 1 Jan"; brought forward to 29 Dec 2026 by the founder on 28 Dec (enforced in licensing/gate.js).
 * Set to null to block every send again.
 */
export const AFTER_FREE_ACCESS = "From 29 December 2026, until a package is paid for, your workspace will be limited to Billing, Help & Support and downloading your company data. Nothing is deleted: everything comes back as soon as your package is active.";

const SUPPORT = "contact@inayanetwork.com";
const origin = () => (process.env.NEXT_PUBLIC_APP_URL || "https://www.inayanetwork.com").replace(/\/$/, "");

/** Monthly prices for every package in the company's billing currency (from the one price table per currency). */
export function packagePrices(billingRegion) {
  const cur = { PK: "PKR", EU: "EUR", GB: "GBP" }[billingRegion] || "USD";
  return PACKAGE_ORDER.filter((id) => id !== "elite").map((id) => { // companies leaving the free plan are far below 50 users
    const monthly = cur === "PKR" ? PK_PACKAGES[id]?.monthly : cur === "USD" ? PACKAGES[id].priceMonthly : INTL_PRICES[cur].plans[id].monthly;
    return { id, name: PACKAGES[id].name, tagline: PACKAGES[id].tagline, monthly: formatMoney(cur, monthly) };
  }).map((p) => ({ ...p, currency: cur }));
}

const PAY = {
  PKR: "NayaPay or a local bank transfer in PKR.",
  USD: "bank transfer in USD (local transfer details are shown on the Billing page).",
  EUR: "bank transfer in EUR (local transfer details are shown on the Billing page).",
  GBP: "bank transfer in GBP (local transfer details are shown on the Billing page).",
};

const INTRO = {
  active: "Thank you for running your business on Inaya Business OS. We can see your team is using it actively, so we want to make sure nothing interrupts your work.",
  occasional: "Thank you for trying Inaya Business OS.",
  not_activated: "You created an Inaya Business OS workspace but may not have had time to set it up yet.",
  high_touch: "Thank you for running your business on Inaya Business OS. Because your workspace has several people and a lot of activity, we would like to help you personally with the move to a package.",
};

/** Renders one notice. Pure. `policy` defaults to AFTER_FREE_ACCESS; null renders a visible placeholder. */
export function renderNotice({ stage, segment, companyName, billingRegion, policy = AFTER_FREE_ACCESS }) {
  if (!STAGES[stage]) throw new Error(`Unknown stage ${stage}`);
  const prices = packagePrices(billingRegion);
  const cur = prices[0].currency;
  const billing = `${origin()}/business?view=billing`;
  const after = policy || "[FOUNDER TO CONFIRM: what happens after 28 December]";
  const name = String(companyName || "").trim() || "your company";
  const subj = {
    s1: "Inaya Business OS: free access ends on 28 December",
    s2: "How to choose and activate your Inaya package",
    s3: "Reminder: free access to Inaya ends on 28 December",
    s4: "Free access to Inaya ends today",
  }[stage];
  const priceLines = prices.map((p) => `- ${p.name}: ${p.monthly} per month. ${p.tagline}`);
  const steps = [
    `1. Sign in and open Billing: ${billing}`,
    "2. Choose your package and, if you need them, extra users.",
    `3. Pay by ${PAY[cur]}`,
    "4. We confirm your payment and activate your package. You get an email when it is active.",
  ];
  const help = `If you would like help choosing, or a short walkthrough, reply to this email or write to ${SUPPORT}.`;
  const exportLine = "If you decide not to continue, you can download all your company data at any time: Billing, then Download company data.";
  const body = {
    s1: [INTRO[segment] || INTRO.occasional, "", `Free access to Inaya Business OS ends on 28 December 2026. From 29 December 2026, ${name} needs a paid package to keep working as today.`, "", `${after}`, "", "Packages:", ...priceLines, "", "To choose a package:", ...steps, "", help, "", exportLine],
    s2: [`This is a short guide to moving ${name} to a paid package before free access ends on 28 December 2026.`, "", ...steps, "", "Packages:", ...priceLines, "", "Paid but not active yet? Payments are confirmed by our team, usually within one working day. If it takes longer, reply with your payment reference.", "", help, "", exportLine],
    s3: [`Free access to Inaya Business OS ends on 28 December 2026.`, "", `${after}`, "", `Choose a package for ${name} on the Billing page: ${billing}`, "", help, "", exportLine],
    s4: [`Free access to Inaya Business OS ends today, 28 December 2026.`, "", `${after}`, "", `Choose a package for ${name}: ${billing}`, "", help, "", exportLine],
  }[stage];
  const text = [`Hello,`, "", ...body, "", "Inaya Network"].join("\n");
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = text.split("\n\n").map((p) => `<p>${esc(p).replace(/\n/g, "<br>").replace(/(https:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`).join("");
  return { subject: subj, text, html, policyMissing: !policy };
}

async function cols() {
  const { db } = await connectToDatabase();
  const { orgs } = await getOrgCollections();
  return { ledger: db.collection("billing_requests"), orgs };
}
async function control() {
  const { ledger } = await cols();
  return (await ledger.findOne({ _id: `${CAMPAIGN_ID}:control` })) || { _id: `${CAMPAIGN_ID}:control`, kind: "transition_campaign", status: "paused", approval: null };
}

/** Who would receive `stage` right now, and who would not and why. Read-only. */
export async function dryRun({ stage, now = new Date(), orgIds = null } = {}) {
  if (!STAGES[stage]) return { error: "Unknown stage.", status: 400 };
  const report = await buildTransitionReport({ now, orgIds });
  // An address that already got (or is being sent) this stage counts as reached, whichever of its companies got it.
  const seenEmail = new Set(report.rows.filter((r) => r.notices?.[stage]?.sentAt || r.notices?.[stage]?.claimedAt).map((r) => r.notices[stage].to || r.contactEmail));
  const recipients = []; const excluded = { notEligible: 0, review: 0, alreadySent: 0, suppressed: 0, sameEmail: 0 };
  for (const r of report.rows) {
    if (r.category === "review") { excluded.review++; continue; }
    if (r.category !== "eligible") { excluded.notEligible++; continue; }
    if (r.notices?.suppressed) { excluded.suppressed++; continue; }
    if (r.notices?.[stage]?.sentAt || r.notices?.[stage]?.claimedAt) { excluded.alreadySent++; continue; }
    if (seenEmail.has(r.contactEmail)) { excluded.sameEmail++; continue; }
    seenEmail.add(r.contactEmail);
    recipients.push({ orgId: r.orgId, name: r.name, email: r.contactEmail, segment: r.segment, billingRegion: r.billingRegion });
  }
  const bySegment = {}; for (const x of recipients) bySegment[x.segment] = (bySegment[x.segment] || 0) + 1;
  const previews = Object.fromEntries(["active", "occasional", "not_activated", "high_touch"].map((s) => [s, renderNotice({ stage, segment: s, companyName: "Example Company", billingRegion: null })]));
  const c = await control();
  return { generatedAt: report.generatedAt, stage, stageLabel: STAGES[stage].label, count: recipients.length, bySegment, excluded, sample: recipients.slice(0, 20), recipients, previews, policySet: !!AFTER_FREE_ACCESS, campaign: { status: c.status, approval: c.approval } };
}

async function audit(entry) { const { ledger } = await cols(); await ledger.insertOne({ kind: "transition_campaign_event", campaignId: CAMPAIGN_ID, at: new Date().toISOString(), ...entry }); }

/** Approves one stage for 24 hours. `expectedCount` must equal the dry-run count now (a typed confirmation). */
export async function approveStage({ stage, expectedCount, actor, now = new Date(), orgIds = null, policy = AFTER_FREE_ACCESS }) {
  if (!policy) return { error: "The after-31-December policy is not set yet. Nothing can be approved.", status: 409 };
  const d = await dryRun({ stage, now, orgIds }); if (d.error) return d;
  if (Number(expectedCount) !== d.count) return { error: `The recipient count is now ${d.count}, not ${expectedCount}. Review the dry run again.`, status: 409 };
  const { ledger } = await cols();
  const approval = { stage, count: d.count, by: actor, at: new Date(now).toISOString(), until: new Date(now.getTime() + APPROVAL_TTL_MS).toISOString() };
  await ledger.updateOne({ _id: `${CAMPAIGN_ID}:control` }, { $set: { kind: "transition_campaign", status: "approved", approval } }, { upsert: true });
  await audit({ type: "stage_approved", stage, count: d.count, actor });
  return { ok: true, approval };
}

/** Pause (kill switch) or resume. Resume never re-approves: an expired approval stays expired. */
export async function setPaused({ paused, actor }) {
  const { ledger } = await cols();
  await ledger.updateOne({ _id: `${CAMPAIGN_ID}:control` }, { $set: { kind: "transition_campaign", status: paused ? "paused" : "approved" } }, { upsert: true });
  await audit({ type: paused ? "paused" : "resumed", actor });
  return { ok: true };
}

/** Marks an address as not to be emailed again by this campaign (bounce, complaint, request). */
export async function suppressCompany({ orgId, reason, actor }) {
  const { orgs } = await cols(); const { toObjectId } = await import("./orgs.js");
  await orgs.updateOne({ _id: toObjectId(orgId) }, { $set: { "freePlanTransition.notices.suppressed": { at: new Date().toISOString(), reason: String(reason || "manual").slice(0, 120), by: actor } } });
  await audit({ type: "suppressed", orgId: String(orgId), reason, actor });
  return { ok: true };
}

/**
 * Sends up to `limit` notices of the approved stage. Re-checks the approval, the pause switch, and every company's
 * eligibility at send time. `sender` defaults to the platform sendEmail. Returns what happened to each company.
 */
export async function sendBatch({ stage, limit = MAX_BATCH, actor, now = new Date(), orgIds = null, sender = null, policy = AFTER_FREE_ACCESS, gapMs = SEND_GAP_MS }) {
  if (!policy) return { error: "The after-31-December policy is not set yet.", status: 409 };
  const c0 = await control();
  if (c0.status !== "approved" || c0.approval?.stage !== stage) return { error: "This stage is not approved.", status: 409 };
  if (new Date(c0.approval.until) < now) return { error: "The approval has expired. Run the dry run and approve again.", status: 409 };
  const send = sender || (await import("./email.js")).sendEmail;
  const d = await dryRun({ stage, now, orgIds });
  const { orgs } = await cols(); const { toObjectId } = await import("./orgs.js");
  const out = { sent: 0, failed: 0, skipped: 0, remaining: Math.max(0, d.count - Math.min(limit, MAX_BATCH)), results: [] };
  for (const r of d.recipients.slice(0, Math.min(limit, MAX_BATCH))) {
    if ((await control()).status !== "approved") { out.results.push({ orgId: r.orgId, result: "paused" }); break; }
    const path = `freePlanTransition.notices.${stage}`;
    const claimed = await orgs.findOneAndUpdate({ _id: toObjectId(r.orgId), [path]: { $exists: false } }, { $set: { [path]: { claimedAt: new Date().toISOString(), to: r.email } } });
    if (!claimed) { out.skipped++; out.results.push({ orgId: r.orgId, result: "already_claimed" }); continue; }
    const msg = renderNotice({ stage, segment: r.segment, companyName: r.name, billingRegion: r.billingRegion, policy });
    const res = await send({ to: r.email, subject: msg.subject, text: msg.text, html: msg.html, replyTo: SUPPORT }).catch((e) => ({ sent: false, reason: e.message }));
    if (res?.sent) {
      await orgs.updateOne({ _id: toObjectId(r.orgId) }, { $set: { [`${path}.sentAt`]: new Date().toISOString(), ...(res.id ? { [`${path}.providerId`]: res.id } : {}) } });
      out.sent++; out.results.push({ orgId: r.orgId, result: "sent" });
    } else {
      // Release the claim so the company can be retried after the cause is fixed; record the failure.
      await orgs.updateOne({ _id: toObjectId(r.orgId) }, { $unset: { [path]: "" }, $set: { [`freePlanTransition.lastFailure`]: { stage, at: new Date().toISOString(), reason: res?.reason || "unknown" } } });
      out.failed++; out.results.push({ orgId: r.orgId, result: "failed", reason: res?.reason || "unknown" });
    }
    if (gapMs) await new Promise((ok) => setTimeout(ok, gapMs));
  }
  await audit({ type: "batch", stage, actor, sent: out.sent, failed: out.failed, skipped: out.skipped });
  return out;
}

/**
 * Delivery events from the mail provider (the same signed Resend webhook as marketing email) for transition notices.
 * Delivered / bounced / complained is recorded on the notice; a permanent bounce or a complaint suppresses the company,
 * so no later stage is sent to that address. Returns { ignored: true } when the email is not a transition notice.
 */
export async function handleTransitionEmailEvent(event) {
  const type = event?.type; const id = event?.data?.email_id;
  if (!type || !id) return { ignored: true };
  const { orgs } = await cols();
  const stage = Object.keys(STAGES);
  const org = await orgs.findOne({ $or: stage.map((s) => ({ [`freePlanTransition.notices.${s}.providerId`]: id })) }, { projection: { "freePlanTransition.notices": 1 } });
  if (!org) return { ignored: true };
  const st = stage.find((s) => org.freePlanTransition?.notices?.[s]?.providerId === id);
  const path = `freePlanTransition.notices.${st}`; const at = new Date().toISOString();
  if (type === "email.delivered") await orgs.updateOne({ _id: org._id }, { $set: { [`${path}.deliveredAt`]: at } });
  else if (type === "email.bounced") {
    const bt = String(event.data?.bounce?.type || "");
    await orgs.updateOne({ _id: org._id }, { $set: { [`${path}.bouncedAt`]: at, [`${path}.bounceType`]: bt.slice(0, 40) || null } });
    if (!/transient|temporary|soft/i.test(bt)) await orgs.updateOne({ _id: org._id, "freePlanTransition.notices.suppressed": { $exists: false } }, { $set: { "freePlanTransition.notices.suppressed": { reason: "bounced", at, by: "provider" } } });
  } else if (type === "email.complained") {
    await orgs.updateOne({ _id: org._id }, { $set: { [`${path}.complainedAt`]: at, "freePlanTransition.notices.suppressed": { reason: "complained", at, by: "provider" } } });
  } else return { ignored: true };
  return { ok: true, stage: st };
}

export { FREE_ACCESS_ENDS };
