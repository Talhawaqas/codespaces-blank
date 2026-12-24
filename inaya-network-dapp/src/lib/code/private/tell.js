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
