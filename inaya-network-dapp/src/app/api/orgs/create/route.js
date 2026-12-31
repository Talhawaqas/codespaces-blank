// app/api/orgs/create/route.js
//
// POST /api/orgs/create
// Body: { orgName, ownerEmail, turnstileToken }
//
// Creates the org and its owner membership. Two callers:
//
// - Anonymous (no session cookie/Bearer token) — the original flow: a
//   login magic link is generated for the given ownerEmail and emailed via
//   Resend (also returned directly for local dev without RESEND_API_KEY).
//   Creating an org doesn't itself grant a session this way, so this can't
//   be used to silently claim an email you don't control.
// - Already signed in (e.g. just completed Google sign-in with zero org
//   memberships — see /api/orgs/login/google) — the caller's identity is
//   already verified, so there's no need for a second magic-link round
//   trip. ownerEmail is ignored in favor of the session's own email, and
//   the response is immediate: { orgId, alreadySignedIn: true }.

import { NextResponse } from "next/server";
import {
  getOrgCollections,
  ensureOrgIndexes,
  normalizeEmail,
  isValidEmail,
  generateToken,
  hashToken,
  getRawSessionToken,
  getSession,
  MAGIC_LINK_TTL_MS,
} from "../../../../lib/orgs.js";
import { sendMagicLinkEmail } from "../../../../lib/email.js";
import { assessRisk } from "../../../../lib/fraudRisk.js";
import { checkRateLimit, slidingWindowCheck, getClientIp } from "../../../../lib/rateLimit.js";
import { verifyTurnstile } from "../../../../lib/walletAbuse.js";
import { ORG_VERTICALS } from "../../../../lib/industry-config.js";
import { badInput } from "../../../../lib/badInput.js";

const APP_CREATES_A_DAY = 20;

export async function POST(req) {
  try {
    const { orgName, ownerEmail: rawEmail, vertical: rawVertical, referralCode, turnstileToken } = ((await req.json()) ?? {});
    const name = String(orgName || "").trim();
    if (!name) return NextResponse.json({ error: "Company name is required." }, { status: 400 });
    // Healthcare & Legal Expansion SOW — the company-type picker at signup.
    // Defaults to "general" for any unrecognized/omitted value rather than
    // rejecting the request, since this field is a UI convenience gate
    // (which nav items show), not a security boundary -- getAccessibleScope()
    // and the role gates are what actually enforce access regardless of it.
    const vertical = ORG_VERTICALS.includes(rawVertical) ? rawVertical : "general";

    const existingSession = await getSession(getRawSessionToken(req));
    const ownerEmail = existingSession ? existingSession.email : normalizeEmail(rawEmail);

    if (!ownerEmail || !isValidEmail(ownerEmail)) {
      return NextResponse.json({ error: "A valid email is required." }, { status: 400 });
    }

    // Caps both mail-bombing (repeated magic-link sends to the same address) and junk-org
    // creation spam (this route writes real org/member documents on every call) -- checked before
    // any DB write, regardless of session state.
    try {
      await checkRateLimit({ action: "org-create-email", key: ownerEmail, max: 5, windowMs: 15 * 60 * 1000 });
      await checkRateLimit({ action: "org-create-ip", key: getClientIp(req), max: 10, windowMs: 15 * 60 * 1000 });
    } catch {
      return NextResponse.json({ error: "Too many attempts — please wait a while and try again." }, { status: 429 });
    }

    // Human check (31 Dec 2026). Someone already signed in has a verified identity and skips it. A browser always sends Origin
    // or Sec-Fetch-Site and must pass the Cloudflare check. The mobile app sends neither and cannot show the check, so
    // requests like that get a tight limit instead: 2 an hour per network and 20 a day in total (December had at most 5
    // new companies a day from everywhere together).
    if (!existingSession) {
      if (turnstileToken || req.headers.get("origin") || req.headers.get("sec-fetch-site")) {
        const human = await verifyTurnstile(turnstileToken, getClientIp(req));
        if (!human.ok) return NextResponse.json({ error: human.error, code: "HUMAN_CHECK" }, { status: 403 });
      } else {
        const perNetwork = await slidingWindowCheck({ action: "org-create-app-ip", key: getClientIp(req), max: 2, windowMs: 60 * 60 * 1000 });
        const all = perNetwork.allowed && await slidingWindowCheck({ action: "org-create-app-all", key: "all", max: APP_CREATES_A_DAY, windowMs: 24 * 60 * 60 * 1000 });
        if (!all?.allowed) return NextResponse.json({ error: "Too many attempts — please wait a while and try again." }, { status: 429 });
      }
    }

    // Fraud & Abuse Protection Layer, Phase 2 -- monitor-only, same
    // reasoning as orgs/login/request: this is a paying B2B product,
    // corporate VPNs and travelling employees are ordinary legitimate use,
    // so this never blocks org creation, only records the assessment.
    await assessRisk({ req, identityId: ownerEmail, surface: "business" });

    await ensureOrgIndexes();
    const { orgs, orgMembers, magicLinks } = await getOrgCollections();

    const now = new Date().toISOString();
    // plan/planUpdatedAt start null — getOrgPlan() (src/lib/orgPlans.js)
    // treats an org with no plan as unrestricted for LIMIT purposes, which
    // is what we want for orgs that existed before plans did. But a org
    // created from here on is new, on testnet, with real Stripe checkout
    // available — requiresPlanSelection:true tells the frontend to gate
    // the workspace behind picking a plan (or starting its free trial)
    // before showing the Dashboard, instead of quietly granting the same
    // unrestricted access pre-existing orgs get. See business/page.js's
    // PlanSelectionGate.
    // Launch Readiness: a double click, a retried request or a second tab must not make two companies.
    // The same owner creating the same name within 10 minutes gets the company already made.
    const nameKey = name.toLowerCase().replace(/\s+/g, " ");
    const recent = await orgs.find({ ownerEmail, createdAt: { $gte: new Date(Date.now() - 10 * 60 * 1000).toISOString() } }, { projection: { name: 1 } }).toArray();
    const duplicate = recent.find((o) => String(o.name || "").trim().toLowerCase().replace(/\s+/g, " ") === nameKey);
    let orgId;
    if (duplicate) {
      orgId = duplicate._id;
    } else {
      const orgResult = await orgs.insertOne({
        commercePricingVersion: 2, // Commerce pricing approved 23 Nov 2026: plan branch/till limits apply to new companies
        name,
        ownerEmail,
        vertical,
        plan: null,
        planUpdatedAt: null,
        requiresPlanSelection: true,
        createdAt: now,
      });
      orgId = orgResult.insertedId;

      await orgMembers.insertOne({
        orgId,
        email: ownerEmail,
        role: "owner",
        departmentIds: [],
        status: "active",
        invitedAt: now,
        joinedAt: now,
      });
      // Affiliate & Partner Program: attach a referral (link cookie or typed code) to the NEW company. Checked on the
      // server; doubtful claims go to review; never blocks signup (attachAtSignup does not throw).
      const A = await import("../../../../lib/salesPortal/affiliate.js");
      if (A.affiliateOn()) await A.attachAtSignup({ orgId, orgName: name, ownerEmail, cookieCode: A.parseRefCookie(req.cookies?.get?.(A.REF_COOKIE)?.value)?.code || null, typedCode: A.normCode(referralCode) });
    }

    // Already signed in (e.g. Google) — identity is already verified, no
    // magic-link round trip needed.
    if (existingSession) {
      return NextResponse.json({ orgId: orgId.toString(), alreadySignedIn: true, ...(duplicate ? { existing: true } : {}) });
    }

    const token = generateToken();
    await magicLinks.insertOne({
      tokenHash: hashToken(token),
      email: ownerEmail,
      orgId: null, // login links aren't org-scoped — a person can belong to multiple orgs
      purpose: "login",
      expiresAt: new Date(Date.now() + MAGIC_LINK_TTL_MS).toISOString(),
      usedAt: null,
      createdAt: now,
    });

    const origin = new URL(req.url).origin;
    const loginUrl = `${origin}/api/orgs/login/consume?token=${token}`;
    const emailResult = await sendMagicLinkEmail({ to: ownerEmail, url: loginUrl, purpose: "login" });

    // SECURITY (24 Dec 2026): the link is NEVER returned in production, as in login/request. Anyone can type any email
    // here, so handing the link back when an email can't be sent would sign them in as that person. Local development only.
    return NextResponse.json({
      orgId: orgId.toString(),
      emailSent: emailResult.sent,
      ...(emailResult.sent || process.env.NODE_ENV === "production" ? {} : { loginUrl }),
    });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/create failed:", err);
    return NextResponse.json({ error: "Could not create the company." }, { status: 500 });
  }
}
