// app/api/orgs/login/request/route.js
//
// POST /api/orgs/login/request
// Body: { email }
//
// For returning users (session expired, new device) rather than first-time
// org creation — generates a fresh login link for any email that's an
// active member of at least one org, and emails it via Resend. Returns the
// same generic { sent: true } whether or not the email is known, so this
// can't be used to enumerate which emails have accounts.
//
// The raw link is only ever included in the JSON response when real
// delivery didn't happen (RESEND_API_KEY unset, or the send failed) —
// once email actually works, leaking the link back to whoever *claims* an
// email address (unauthenticated, by definition — that's the whole point
// of this endpoint) would let anyone log in as anyone just by knowing
// their address, defeating magic-link verification entirely.

import { NextResponse } from "next/server";
import {
  getOrgCollections,
  ensureOrgIndexes,
  normalizeEmail,
  isValidEmail,
  generateToken,
  hashToken,
  MAGIC_LINK_TTL_MS,
} from "../../../../../lib/orgs.js";
import { sendMagicLinkEmail } from "../../../../../lib/email.js";
import { assessRisk } from "../../../../../lib/fraudRisk.js";
import { checkRateLimit, getClientIp, OFFICE_SIGN_INS } from "../../../../../lib/rateLimit.js";
import { ssoRequiredFor } from "../../../../../lib/workforceSso.js";
import { badInput } from "../../../../../lib/badInput.js";

export async function POST(req) {
  try {
    const { email: rawEmail, returnTo: rawReturnTo } = ((await req.json()) ?? {});
    // Optional return path after sign-in: only Inaya's own OAuth consent pages (AI Gateway, Power BI), never another site.
    const returnTo = typeof rawReturnTo === "string" && (/^\/business\/(ai-authorize|powerbi-authorize)\?[^\s]{0,4000}$/.test(rawReturnTo) || /^\/(sales|partners|ops|success|affiliates\/portal)$/.test(rawReturnTo)) && !rawReturnTo.includes("//") ? rawReturnTo : null;
    const email = normalizeEmail(rawEmail);
    if (!email || !isValidEmail(email)) {
      return NextResponse.json({ error: "A valid email is required." }, { status: 400 });
    }

    // Caps mail-bombing (repeatedly triggering a real email send to the same address) without
    // touching login itself -- see assessRisk() below for why this endpoint deliberately never
    // BLOCKS a login attempt. Checked before the membership lookup so the 429 applies uniformly
    // to any well-formed email, known account or not -- it can't be used to enumerate accounts.
    try {
      await checkRateLimit({ action: "login-request-email", key: email, max: 5, windowMs: 15 * 60 * 1000 });
      await checkRateLimit({ action: "login-request-ip", key: getClientIp(req), max: OFFICE_SIGN_INS, windowMs: 15 * 60 * 1000 });
    } catch {
      return NextResponse.json({ error: "Too many login link requests — please wait a while and try again." }, { status: 429 });
    }

    // Enterprise SSO enforcement (src/lib/workforceSso.js): a company that requires SSO for its email domain gets no email links.
    const ssoOnly = await ssoRequiredFor(email);
    if (ssoOnly) return NextResponse.json({ error: ssoOnly, code: "SSO_REQUIRED" }, { status: 403 });

    await ensureOrgIndexes();
    const { orgMembers, magicLinks } = await getOrgCollections();

    // Inaya Sales Partner Portal: an active sales partner may sign in without any company membership (no Business OS access).
    const hasActiveMembership = (await orgMembers.findOne({ email, status: "active" })) || (returnTo === "/sales" && (await (await import("../../../../../lib/salesPortal/core.js")).isSignInPartner(email))) || (returnTo === "/affiliates/portal" && (await (await import("../../../../../lib/salesPortal/affiliate.js")).isSignInAffiliate(email))) || (returnTo === "/success" && (await (await import("../../../../../lib/salesPortal/success.js")).isSignInCsm(email)));
    // An invited person whose invitation link ran out (it lasts 30 minutes) is still "invited", not "active".
    // Without this they could never get in: the page said "sent" and nothing was sent. They now get an
    // invitation-purpose link for the most recent pending invite (accepting it makes them active, see consume).
    // Invites older than 30 days are ignored, so a long-forgotten invite needs a fresh one from the company.
    const pendingInvite = hasActiveMembership ? null : await orgMembers.findOne(
      { email, status: "invited", invitedAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString() } },
      { sort: { invitedAt: -1 } }
    );
    if (!hasActiveMembership && !pendingInvite) {
      return NextResponse.json({ sent: true }); // generic response, see module comment
    }

    // Fraud & Abuse Protection Layer, Phase 2 -- monitor-only for Business
    // Workspace, deliberately never blocking. This is a paying B2B product
    // where corporate VPNs, mobile carrier NAT, and travelling employees
    // are ordinary, legitimate access patterns (the SOW's own section 8
    // names exactly these as cases that must never be auto-penalized) --
    // gating login itself would be actively harmful. The assessment is
    // still recorded (visible in /admin/fraud) so a genuinely abnormal
    // pattern is discoverable, just never auto-enforced here. Awaited (not
    // fire-and-forget) since a serverless function can be frozen right
    // after its response is sent -- assessRisk() itself never throws (see
    // its own comment), so this only ever adds latency, never a new
    // failure mode.
    await assessRisk({ req, identityId: email, surface: "business" });

    const token = generateToken();
    await magicLinks.insertOne({
      tokenHash: hashToken(token),
      email,
      orgId: pendingInvite ? pendingInvite.orgId : null,
      purpose: pendingInvite ? "invite" : "login",
      ...(returnTo ? { returnTo } : {}),
      expiresAt: new Date(Date.now() + MAGIC_LINK_TTL_MS).toISOString(),
      usedAt: null,
      createdAt: new Date().toISOString(),
    });

    const origin = new URL(req.url).origin;
    const loginUrl = `${origin}/api/orgs/login/consume?token=${token}`;
    const emailResult = await sendMagicLinkEmail({ to: email, url: loginUrl, purpose: "login" });

    // Only fall back to returning the link when we couldn't actually email it —
    // see the module comment for why this matters once delivery is configured.
    // SECURITY (28 Nov 2026): the link is NEVER returned in production. Anyone can request a link for any member's email,
    // so handing it back when email delivery fails would let them sign in as that member. Local development only.
    return NextResponse.json({ sent: true, ...(emailResult.sent || process.env.NODE_ENV === "production" ? {} : { loginUrl }) });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/login/request failed:", err);
    return NextResponse.json({ error: "Could not generate a login link." }, { status: 500 });
  }
}
