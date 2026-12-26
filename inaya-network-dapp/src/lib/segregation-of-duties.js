// src/lib/segregation-of-duties.js
//
// Financial Services & Regulated Enterprise SOW, Phase 5 (§61) —
// Segregation of Duties. Cross-vertical. "All SoD rules must be
// configurable" (§61) -- this module is the configuration registry PLUS
// a generic reusable checker, not a rewrite of every approval gate in
// this codebase. Several of §61's named conflicts are ALREADY enforced
// structurally, before this file ever existed, by a dual-actor check at
// the exact point of approval:
//
//   - "portfolio manager approving own valuation" ->
//     valuation-management.js's approveValuation()
//   - "administrator approving own access" ->
//     privileged-access.js's approveElevation()
//   - "AI-generated proposal self-approving" ->
//     ai-action-requests.js's reviewAiAction() (canApprove gate, never
//     the proposer)
//   - cap-table.js's approveCapTableSnapshot() (recorder != approver)
//
// Those enforcement points are NOT rewired to call through this file --
// they already correctly block the conflict every time, rewiring them
// would only add indirection with no behavior change. What THIS file
// adds is: (1) making each conflict type a visible, named, org-
// configurable rule (so an org can see and toggle what's enforced,
// matching §61's explicit requirement), and (2) checkSoDViolation() as a
// ready-made checker for any NEW approval flow this app adds later,
// so it doesn't have to reinvent the actorEmail !== subjectEmail check.

import { getOrgCollections, toObjectId } from "./orgs.js";
import { logOrgActivity } from "./org-activity-log.js";

export const SOD_RULE_TYPES = [
  "requester_approves_own_request",
  "creator_approves_own_payment",
  "analyst_approves_own_exception",
  "administrator_approves_own_access",
  "portfolio_manager_approves_own_valuation",
  "compliance_user_changes_evidence_without_review",
  "ai_proposal_self_approves",
  "owner_needs_second_person",
];

// Off unless the owner switches it on: a company with one owner must still be able to work (founder decision, 26 Dec 2026).
const OFF_BY_DEFAULT = new Set(["owner_needs_second_person"]);

export async function listSodRules(orgId) {
  const { sodRules } = await getOrgCollections();
  const configured = await sodRules.find({ orgId: toObjectId(orgId) }).toArray();
  const byType = new Map(configured.map((r) => [r.ruleType, r]));
  // Every rule type is ALWAYS returned, defaulting to enabled -- an org
  // can only ever see and disable a real rule, never silently have one
  // missing from the list because it was never configured.
  return SOD_RULE_TYPES.map((ruleType) => byType.get(ruleType) || { ruleType, enabled: !OFF_BY_DEFAULT.has(ruleType), orgId: toObjectId(orgId), configuredAt: null });
}

export async function configureSodRule({ orgId, ruleType, enabled, actorEmail, membership }) {
  if (membership?.role !== "owner") return { error: "Only the owner can change these rules.", status: 403 };
  if (!SOD_RULE_TYPES.includes(ruleType)) return { error: `Unknown SoD rule type "${ruleType}".`, status: 400 };

  const { sodRules } = await getOrgCollections();
  const now = new Date().toISOString();
  await sodRules.updateOne(
    { orgId: toObjectId(orgId), ruleType },
    { $set: { enabled: !!enabled, configuredByEmail: actorEmail, configuredAt: now } },
    { upsert: true }
  );
  await logOrgActivity({ orgId, recordType: "SOD_RULE", recordId: null, actorEmail, action: "CONFIGURED", previousState: null, newState: enabled ? "enabled" : "disabled", metadata: { ruleType } });
  return { ruleType, enabled: !!enabled };
}

/** Generic checker for any approval flow: is this rule enabled for the
 *  org, and if so, is the actor the same person as the subject? Returns
 *  { violation: true, ruleType } or { violation: false }. A disabled rule
 *  never blocks -- that's the org's own configured choice, made
 *  explicitly via configureSodRule(), not a silent default. */
export async function checkSodViolation({ orgId, ruleType, actorEmail, subjectEmail }) {
  if (!SOD_RULE_TYPES.includes(ruleType)) throw new Error(`Unknown SoD rule type "${ruleType}".`);
  const { sodRules } = await getOrgCollections();
  const rule = await sodRules.findOne({ orgId: toObjectId(orgId), ruleType });
  const enabled = rule ? rule.enabled : !OFF_BY_DEFAULT.has(ruleType);
  if (!enabled) return { violation: false };
  if (actorEmail && subjectEmail && actorEmail === subjectEmail) return { violation: true, ruleType };
  return { violation: false };
}

const same = (a, b) => !!a && !!b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/** Company spending (purchase requests, purchase orders, expenses). Nobody but the owner ever approves their own; the owner may,
 *  and the record says so, unless the owner asked for a second person for everyone. The role is read from the member list, never
 *  from the caller: approved AI proposals run with an owner's rights, and the person behind them may be an admin.
 *  Returns { error, status, code } or { own }. */
export async function checkOwnSpending({ orgId, actorEmail, createdByEmail, what, proposed = false }) {
  if (!same(actorEmail, createdByEmail)) return { own: false };
  const { orgMembers, sodRules } = await getOrgCollections(); const org = toObjectId(orgId);
  const strict = !!(await sodRules.findOne({ orgId: org, ruleType: "owner_needs_second_person" }))?.enabled;
  // `proposed`: Inaya found the need and wrote the order; this person is the first human to say yes, so it isn't their own request.
  if (proposed && !strict) return { own: false };
  const member = await orgMembers.findOne({ orgId: org, email: String(actorEmail).trim().toLowerCase(), status: "active" }, { projection: { role: 1 } });
  if (member?.role !== "owner") return { error: `You can't approve your own ${what}. Ask the owner or another manager to approve it.`, status: 403, code: "OWN_REQUEST" };
  if (strict) return { error: `Your company asks for a second person for every approval, the owner's too. Another manager must approve this ${what}.`, status: 403, code: "OWN_REQUEST" };
  return { own: true };
}
