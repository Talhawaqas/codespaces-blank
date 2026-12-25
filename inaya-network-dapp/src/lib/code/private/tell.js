// src/lib/code/private/tell.js -- a short notice in the company's notification list. It never says what a project, branch, review or
// issue is called: we don't know. Only who gets it and what kind of thing happened.
import { createNotification } from "../../notifications.js";
import { getOrgCollections, toObjectId } from "../../orgs.js";
const WORDS = { review: "You were asked to look at a change.", issue: "An issue was assigned to you.", mention: "Someone mentioned you.", comment: "There is a new comment on something you opened.", approved: "Your change was approved.", changes: "Someone asked for changes.", merged: "Your change was merged.", review_changed: "A change you were asked to look at has a new version.", build_failed: "A build you started failed.", release_waiting: "A deployment is waiting for a yes or no.", deployed: "The deployment you asked for is done.", deploy_failed: "The deployment you asked for failed. Look at it before you try again.", deploy_refused: "Someone said no to the deployment you asked for.", emergency: "The owner changed a protected branch without a review. Open Inaya Code to see why." };
export async function tell({ orgId, memberIds, what }) {
  const { orgMembers } = await getOrgCollections(); const hour = Math.floor(Date.now() / 3600_000); // at most one of a kind per person and hour
  for (const m of await orgMembers.find({ _id: { $in: memberIds.map((x) => toObjectId(x)) }, orgId: toObjectId(orgId), status: "active" }, { projection: { email: 1 } }).limit(50).toArray())
    await createNotification({ scope: "org", orgId, targetEmail: m.email, category: "business", severity: ["emergency", "deploy_failed"].includes(what) ? "warning" : "info", type: `inaya_code_${what}`, title: "Inaya Code", body: WORDS[what], sourceModule: "inaya-code", actionUrl: "/business?view=inayaCode", dedupeKey: `${orgId}:code:${what}:${m._id}:${hour}` });
}
/** The same notices for a dApp space: a wallet gets them in the dApp's notification list, an email address gets a short email. Only people who
 *  took up the team key are told, so adding a stranger's address to a space can't send them anything. */
const MAIL = new Set(["review", "issue", "mention", "approved", "changes", "build_failed", "release_waiting", "deploy_failed", "emergency"]);
export async function tellSpace({ orgId, memberIds, what }) {
  const { db } = await getOrgCollections(); const s = await db.collection("_meta").findOne({ _id: toObjectId(orgId), kind: "codeSpace" }, { projection: { members: 1, "code.vault.members.memberId": 1 } }); if (!s) return;
  const joined = new Set((s.code?.vault?.members || []).map((m) => m.memberId)); const hour = Math.floor(Date.now() / 3600_000);
  for (const m of s.members.filter((x) => x.status === "active" && memberIds.includes(String(x._id)) && joined.has(String(x._id))).slice(0, 25)) {
    const [kind, at] = [m.who.slice(0, m.who.indexOf(":")), m.who.slice(m.who.indexOf(":") + 1)];
    if (kind === "wallet") await createNotification({ scope: "wallet", walletAddress: at, category: "system", severity: ["emergency", "deploy_failed"].includes(what) ? "warning" : "info", type: `inaya_code_${what}`, title: "Inaya Code", body: WORDS[what], sourceModule: "inaya-code", actionUrl: "/code", dedupeKey: `${orgId}:code:${what}:${m._id}:${hour}` });
    else if (MAIL.has(what)) {
      const { slidingWindowCheck } = await import("../../rateLimit.js"); if (!(await slidingWindowCheck({ action: "code-space-mail", key: `${at}:${what}`, max: 1, windowMs: 3600_000 })).allowed || !(await slidingWindowCheck({ action: "code-space-mail-day", key: at, max: 20, windowMs: 86400_000 })).allowed) continue;
      const { sendEmail } = await import("../../email.js"); await sendEmail({ to: at, replyTo: "contact@inayanetwork.com", subject: "Inaya Code", text: `Hi,\n\n${WORDS[what]}\n\nOpen Inaya Code: https://www.inayanetwork.com/code\n\nYou get this because you work in a space on Inaya Code.\n\nInaya Network` });
    }
  }
}
