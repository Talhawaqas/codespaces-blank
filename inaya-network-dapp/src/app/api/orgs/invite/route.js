// app/api/orgs/invite/route.js
//
// POST /api/orgs/invite
// Body: { orgId, email, role, departmentIds }
//
// Owner/admin only. Creates an "invited" member row and an invite-purpose
// magic link, and emails it to the invitee — consuming that link
// (GET /api/orgs/login/consume) both logs them in AND flips their
// membership to "active" in one step.
// SECURITY (24 Dec 2026): that link is NEVER returned to the caller. It signs its holder in as the invited person, in
// every company that person belongs to, so an owner who invited someone else's email could have become them. The caller
// gets `inviteUrl`, the plain sign-in page, to forward instead: the invited person signs in there with their own email
// (login/request sends them a fresh invitation link).

import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import {
  getOrgCollections,
  ensureOrgIndexes,
  requireMembership,
  normalizeEmail,
  isValidEmail,
  generateToken,
  hashToken,
  toObjectId,
  ROLES,
  MAGIC_LINK_TTL_MS,
} from "../../../../lib/orgs.js";
import { sendMagicLinkEmail } from "../../../../lib/email.js";
import { getOrgPlan, getOrgUsage } from "../../../../lib/orgPlans.js";
import { isOutside, OUTSIDE_FIELDS } from "../../../../lib/outsideAccess.js";
import { badInput } from "../../../../lib/badInput.js";

export async function POST(req) {
  try {
    let body = {}; try { body = (await req.json()) ?? {}; } catch { body = {}; }
    const { orgId, email: rawEmail, role = "member", departmentIds = [] } = body;
    const email = normalizeEmail(rawEmail);

    if (!orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });
    if (!email || !isValidEmail(email)) return NextResponse.json({ error: "A valid email is required." }, { status: 400 });
    if (!ROLES.includes(role) || role === "owner") {
      return NextResponse.json({ error: `role must be one of: ${ROLES.filter((r) => r !== "owner").join(", ")}` }, { status: 400 });
    }

    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId, { requireManage: true });
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const { orgs, orgMembers, magicLinks } = await getOrgCollections();
    const orgObjectId = toObjectId(orgId);
    const org = await orgs.findOne({ _id: orgObjectId });

    const existing = await orgMembers.findOne({ orgId: orgObjectId, email });
    if (existing?.status === "active") {
      return NextResponse.json({ error: "That person is already a member." }, { status: 409 });
    }

    if (existing?.role === "owner" && auth.membership.role !== "owner") return NextResponse.json({ error: "Only an owner can invite an owner again." }, { status: 403 });

    // Seat limit — an "invited" (not-yet-accepted) row doesn't count
    // against the limit here (getOrgUsage only counts status:"active"), so
    // re-sending a pending invite never double-charges a seat.
    const plan = getOrgPlan(org);
    if (plan.maxUsers !== Infinity) {
      const { activeUsers } = await getOrgUsage(orgId);
      if (activeUsers >= plan.maxUsers) {
        return NextResponse.json(
          { error: `Your ${plan.name} plan allows up to ${plan.maxUsers} users. Upgrade to invite more.` },
          { status: 403 }
        );
      }
    }

    const now = new Date().toISOString();
    const departmentObjectIds = departmentIds.map((id) => new ObjectId(id));
    await orgMembers.updateOne(
      { orgId: orgObjectId, email },
      { $set: { orgId: orgObjectId, email, role, departmentIds: departmentObjectIds, status: "invited", invitedAt: now }, $unset: { identityFrozenAt: "", identityFrozenReason: "", identityFrozenBy: "", identityPreviousStatus: "", ...(isOutside(existing) ? OUTSIDE_FIELDS : {}) } },
      { upsert: true }
    );

    const token = generateToken();
    await magicLinks.insertOne({
      tokenHash: hashToken(token),
      email,
      orgId: orgObjectId,
      purpose: "invite",
      expiresAt: new Date(Date.now() + MAGIC_LINK_TTL_MS).toISOString(),
      usedAt: null,
      createdAt: now,
    });

    const origin = new URL(req.url).origin;
    const signInUrl = `${origin}/api/orgs/login/consume?token=${token}`; // goes to the invited person's inbox only
    const emailResult = await sendMagicLinkEmail({ to: email, url: signInUrl, purpose: "invite", orgName: org?.name || "your team" });

    return NextResponse.json({ invited: true, inviteUrl: `${origin}/business?invited=1`, emailSent: emailResult.sent });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/invite failed:", err);
    return NextResponse.json({ error: "Could not send the invite." }, { status: 500 });
  }
}
