// app/api/admin/dashboard/route.js
//
// GET /api/admin/dashboard
//
// Private, owner-only read endpoint — NOT part of the public site. Gated by
// the same cookie-based, timing-safe admin session every other /admin/*
// route already uses (admin-auth.js). Used to be its own separate
// process.env.ADMIN_DASHBOARD_SECRET checked via a plain !== comparison on
// a ?key= query param -- besides not being timing-safe, a secret traveling
// in the URL gets logged by most server/proxy access logs and leaks via
// Referer headers and browser history. Collapsed onto admin-auth.js's
// mechanism instead, same as admin/nodes, admin/audit, etc.
//
// Four datasets:
//   - referrers: email + successfulReferralCount
//   - watcher_pioneers + watcher_sessions: wallet + active-session flag +
//     points + INAYA equivalent
//   - orgs + org_subscriptions + org_members: which package (plan) each
//     Business Workspace signup is on, plus live Stripe subscription
//     status where one exists (self-serve checkout) — orgs with no plan
//     yet, or assigned a plan without a Stripe subscription (Enterprise,
//     manually granted), simply have no subscriptionStatus.
//   - mobileDownloads: total .apk download count, pulled live from
//     GitHub's own Releases API (see getMobileApkDownloads below) rather
//     than a DB counter — GitHub already tracks this for us.
//   - nodeOperators: total registered nodes + how many are "active" (a
//     heartbeat within the last 15 minutes) from the 'nodes' collection
//     that @inaya-network/node-daemon's register/heartbeat commands
//     already write to (see /api/nodes/register, /api/nodes/heartbeat).
// First three are pulled straight from existing collections — no new
// schema, no duplicated counters.

import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "../../../../lib/admin-auth.js";
import clientPromise, { connectToDatabase } from "../../../../lib/mongodb.js";
import { getReferralCollections, ensureReferralIndexes } from "../../../../lib/referrals.js";
import { getWatcherCollections, ensureWatcherIndexes, WATCHER_POINTS_PER_INAYA } from "../../../../lib/watcherPioneer.js";
import { getOrgCollections, ensureOrgIndexes } from "../../../../lib/orgs.js";
import { PLANS } from "../../../../lib/orgPlans.js";
import { noPackageLabel } from "../../../../lib/freePlanTransition.js";
import { withChainStatus } from "../../../../lib/nodePublicStatus.js";
import { isNodeOnline } from "../../../../lib/nodeUptimeHistory.js";

export const dynamic = "force-dynamic";

const MOBILE_APK_REPO = "Talhawaqas/inaya-mobile";

// nodes/register.js and nodes/heartbeat.js write to the 'inaya_network' db
// directly via the raw client, not through getOrgCollections()'s
// connectToDatabase() helper (which points at 'inaya_network_corporate') --
// matching that same connection here rather than introducing a second path.
async function getNodeOperatorStats() {
  try {
    const client = await clientPromise;
    const nodes = client.db("inaya_network").collection("nodes");
    const rows = await nodes
      .find({}, { projection: { nodeId: 1, operatorWallet: 1, totalCapacityGB: 1, tier: 1, lastHeartbeatAt: 1, registeredAt: 1, chainCheck: 1 } })
      .sort({ lastHeartbeatAt: -1 })
      .toArray();
    const list = (await withChainStatus(nodes, rows)).map((n) => ({
      nodeId: n.nodeId,
      operatorWallet: n.operatorWallet || null,
      totalCapacityGB: n.totalCapacityGB || 0,
      tier: n.tier || "Entry",
      active: isNodeOnline(n.lastHeartbeatAt), // the same rule as the public network page
      lastHeartbeatAt: n.lastHeartbeatAt,
      registeredAt: n.registeredAt,
      registeredOnChain: n.registeredOnChain,
    }));
    // The page calls these two numbers "registered" and "running now", so a wallet the chain does not know is not counted; the list keeps every row.
    const registered = list.filter((n) => n.registeredOnChain !== false);
    return { total: registered.length, active: registered.filter((n) => n.active).length, nodes: list };
  } catch (err) {
    console.error("admin/dashboard: node operator stats fetch failed:", err);
    return null;
  }
}

// The dapp's download button links straight to a GitHub Releases asset —
// GitHub already counts every download of that file server-side, so
// there's no need for our own hit-counter. Summed across all releases
// (not just the current one) so the number stays correct as new alpha
// builds get published without a code change here.
async function getMobileApkDownloads() {
  try {
    const res = await fetch(`https://api.github.com/repos/${MOBILE_APK_REPO}/releases`, {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const releases = await res.json();
    if (!Array.isArray(releases)) return null;

    let total = 0;
    let latestVersion = null;
    for (const release of releases) {
      for (const asset of release.assets || []) {
        if (!asset.name?.toLowerCase().endsWith(".apk")) continue;
        total += asset.download_count || 0;
        if (!latestVersion) latestVersion = release.tag_name;
      }
    }
    return { total, latestVersion };
  } catch (err) {
    console.error("admin/dashboard: GitHub APK download count fetch failed:", err);
    return null;
  }
}

export async function GET(req) {
  if (!isAdminAuthenticated(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    await Promise.all([ensureReferralIndexes(), ensureWatcherIndexes(), ensureOrgIndexes()]);
    const { referrers } = await getReferralCollections();
    const { pioneers, sessions } = await getWatcherCollections();
    const { orgs, orgMembers, db } = await getOrgCollections();
    const orgSubscriptions = db.collection("org_subscriptions");

    const [referrerRows, pioneerRows, activeSessionRows, orgRows, memberCountRows, subscriptionRows, pendingRequestRows, mobileDownloads, nodeOperators] = await Promise.all([
      referrers
        .find({}, { projection: { email: 1, successfulReferralCount: 1, status: 1 } })
        .sort({ successfulReferralCount: -1 })
        .toArray(),
      pioneers
        .find({}, { projection: { walletAddress: 1, totalPoints: 1 } })
        .sort({ totalPoints: -1 })
        .toArray(),
      sessions.find({ status: "active" }, { projection: { walletAddress: 1 } }).toArray(),
      orgs
        .find({}, { projection: { name: 1, ownerEmail: 1, plan: 1, planUpdatedAt: 1, requiresPlanSelection: 1, noPlanConfirmedAt: 1, transitionExempt: 1, demoPresenter: 1, createdAt: 1 } })
        .sort({ createdAt: -1 })
        .toArray(),
      orgMembers.aggregate([{ $match: { status: "active" } }, { $group: { _id: "$orgId", count: { $sum: 1 } } }]).toArray(),
      orgSubscriptions.find({}, { projection: { orgId: 1, status: 1, billingInterval: 1, licenseId: 1, licenseStatus: 1, paymentDueAt: 1, graceEndsAt: 1, cancelEffectiveAt: 1, overrideUntil: 1, lastPaymentAt: 1 } }).toArray(),
      (await connectToDatabase()).db.collection("billing_requests").find({ kind: { $exists: false }, status: { $in: ["pending", "activating"] } }, { projection: { orgId: 1 } }).toArray(),
      getMobileApkDownloads(),
      getNodeOperatorStats(),
    ]);

    const activeWallets = new Set(activeSessionRows.map((s) => s.walletAddress));
    const memberCountByOrg = new Map(memberCountRows.map((m) => [m._id.toString(), m.count]));
    const subscriptionByOrg = new Map(subscriptionRows.map((s) => [s.orgId.toString(), s]));

    const pendingOrgs = new Set(pendingRequestRows.map((r) => String(r.orgId)));

    return NextResponse.json({
      referrers: referrerRows.map((r) => ({
        email: r.email,
        referrals: r.successfulReferralCount || 0,
        status: r.status,
      })),
      watchers: pioneerRows.map((p) => ({
        walletAddress: p.walletAddress,
        active: activeWallets.has(p.walletAddress),
        points: p.totalPoints || 0,
        inaya: (p.totalPoints || 0) / WATCHER_POINTS_PER_INAYA,
      })),
      businesses: orgRows.map((o) => {
        const idStr = o._id.toString();
        const sub = subscriptionByOrg.get(idStr);
        return {
          orgId: idStr,
          name: o.name,
          ownerEmail: o.ownerEmail,
          plan: o.plan || null,
          planName: o.plan ? PLANS[o.plan]?.name || o.plan : noPackageLabel({ org: o, sub, pendingRequests: pendingOrgs.has(idStr) ? 1 : 0 }),
          subscriptionStatus: sub?.status || null,
          billingInterval: sub?.billingInterval || null,
          memberCount: memberCountByOrg.get(idStr) || 0,
          createdAt: o.createdAt,
        };
      }),
      mobileDownloads,
      nodeOperators,
    });
  } catch (err) {
    console.error("admin/dashboard failed:", err);
    return NextResponse.json({ error: "Could not load dashboard data." }, { status: 500 });
  }
}
