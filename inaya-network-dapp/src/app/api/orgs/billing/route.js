// app/api/orgs/billing/route.js
//
// GET /api/orgs/billing?orgId=...
//   Any active member can view their org's current plan, usage against
//   that plan's limits, and subscription status — read-only, so this
//   doesn't need requireManage. Changing the plan (checkout/portal) does.

import { NextResponse } from "next/server";
import { getOrgCollections, ensureOrgIndexes, requireMembership, canManageOrg, toObjectId } from "../../../../lib/orgs.js";
import { getOrgPlan, getOrgUsage, PACKAGES, PACKAGE_ORDER } from "../../../../lib/orgPlans.js";
import { pricingRegion, toPkPlan, withoutPilot } from "../../../../lib/pkPricing.js";
import { pkPilotOpen } from "../../../../lib/billingRequests.js";
import { currencyOfRegion, toIntlPlan } from "../../../../lib/regionalPricing.js";
import { ADD_ON_PLANS, addOnForPlan, freeAddOnsOf } from "../../../../lib/addOns.js";
import { badInput } from "../../../../lib/badInput.js";

const BYTES_PER_GB = 1073741824;
const pkPlan = (p, pilotOpen) => { const pk = toPkPlan(p); return pk && !pilotOpen ? withoutPilot(pk) : pk; };

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const orgId = searchParams.get("orgId");
    if (!orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });

    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const { orgs, db } = await getOrgCollections();
    const orgObjectId = toObjectId(orgId);
    const org = await orgs.findOne({ _id: orgObjectId });
    if (!org) return NextResponse.json({ error: "Company not found." }, { status: 404 });

    const plan = getOrgPlan(org);
    const [usage, subscription] = await Promise.all([
      getOrgUsage(orgId),
      db.collection("org_subscriptions").findOne({ orgId: orgObjectId }),
    ]);

    // The company's price list: PKR packages for companies in Pakistan
    // (src/lib/pkPricing.js), EUR in Europe and GBP in the UK (src/lib/regionalPricing.js), USD plans for everyone else.
    const region = pricingRegion({ country: req.headers.get("x-vercel-ip-country"), orgRegion: org.billingRegion });

    const pilotOpen = region === "PK" && !subscription && (await pkPilotOpen()); // the pilot offer is for new companies

    return NextResponse.json({
      plan: {
        id: plan.id,
        packageId: plan.packageId || plan.id,
        name: plan.name,
        maxUsers: plan.maxUsers === Infinity ? null : plan.maxUsers,
        includedUsers: plan.includedUsers || null,
        extraUsers: plan.extraUsers || 0,
        maxExtraUsers: plan.maxExtraUsers || 0,
        noBilling: !!plan.noBilling,
        maxStorageGB: plan.maxStorageGB === Infinity ? null : plan.maxStorageGB,
        maxFileSizeMB: plan.maxFileSizeMB === Infinity ? null : plan.maxFileSizeMB,
        addOns: ADD_ON_PLANS.includes(plan.id) ? Object.fromEntries(Object.entries(org.addOns || {}).filter(([k]) => addOnForPlan(k, plan.id))) : {},
        freeAddOns: freeAddOnsOf(org).filter((a) => a.until).map(({ id, name, until }) => ({ id, name, until })),
      },
      usage: {
        users: { used: usage.activeUsers, max: plan.maxUsers === Infinity ? null : plan.maxUsers },
        storageGB: {
          used: Number((usage.storageUsedBytes / BYTES_PER_GB).toFixed(3)),
          max: plan.maxStorageGB === Infinity ? null : plan.maxStorageGB,
        },
      },
      subscription: subscription
        ? {
            // A company license (src/lib/licensing) is the source of truth for the state shown to customers.
            status: subscription.licenseId ? (await import("../../../../lib/licensing/state.js")).STATE_LABELS[(await import("../../../../lib/licensing/state.js")).effectiveState(subscription).state].toLowerCase() : subscription.status,
            provider: subscription.provider || "stripe",
            billingInterval: subscription.billingInterval,
            currentPeriodEnd: subscription.currentPeriodEnd,
            pilot: !!subscription.pilot,
          }
        : null,
      canManage: canManageOrg(auth.membership),
      region,
      availablePlans: PACKAGE_ORDER.map((id) => {
        const p = PACKAGES[id];
        return {
          id: p.id,
          base: p.base || p.id, // the plan its add-ons belong to
          name: p.name,
          tagline: p.tagline,
          color: p.color,
          popular: !!p.popular,
          contactSalesOnly: !!p.contactSalesOnly,
          priceMonthly: p.priceMonthly,
          priceYearly: p.priceYearly,
          setupFeeUsd: p.setupFeeUsd, ...(p.tiers ? { tiers: p.tiers } : {}),
          maxUsers: p.maxUsers,
          maxExtraUsers: p.maxExtraUsers,
          maxStorageGB: p.maxStorageGB,
          maxFileSizeMB: p.maxFileSizeMB,
          features: p.features,
        };
      }).map((p) => (region === "PK" ? pkPlan(p, pilotOpen) : ["EU", "GB"].includes(region) ? toIntlPlan(p, currencyOfRegion(region)) : { ...p, currency: "USD", paymentMethod: "card" })).filter(Boolean),
    });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("orgs/billing GET failed:", err);
    return NextResponse.json({ error: "Could not fetch billing info." }, { status: 500 });
  }
}
