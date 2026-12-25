// src/lib/code/private/levels.js -- what a company's package gives it in Inaya Code (founder decision 25 Dec 2026).
//
//   included  part of Business: private storage, history, search, signed saves, bringing a project over, going back
//   team      add-on ($79): who may open a project, protected branches, reviews and issues
//   devops    add-on ($199, part of Enterprise): Team, plus build machines, deployments, secrets, scanning and telling ERX
//
// Only starting something new is refused. Reading, finishing, loosening rules and removing always work, so nobody is locked out
// of their own code or stuck behind their own rules when an add-on ends. The dApp has neither level (its reviews are off). Pure.

const has = (org, key) => org?.plan === "business" && org.addOns?.[key] === true; // sold for Business only, see lib/addOns.js
export const DEVELOPERS = 10; // people with the company key that each add-on covers; more are bought one by one
const RANK = { included: 0, team: 1, devops: 2 };
const NAME = { team: "Inaya Code Team", devops: "Inaya Code DevOps" };
export const codeLevel = (org) => (org?.plan === "enterprise" || has(org, "codeDevops") ? "devops" : has(org, "codeTeam") ? "team" : "included");
/** How many people may have the company key, or null for "as many as the package has users". */
export function developersOf(org) {
  if (org?.plan === "enterprise") return null; const level = codeLevel(org); if (level === "included") return null;
  return DEVELOPERS + (Number(org.addOns?.[level === "team" ? "codeTeamDevs" : "codeDevopsDevs"]) || 0);
}
export const reaches = (level, need) => RANK[level] >= RANK[need];
export const needsText = (need, manager = true) => `This is part of ${NAME[need]}. ${manager ? "Add it in Billing > Add-ons." : "Ask your company owner to add it."}${need === "devops" ? " Enterprise includes it." : ""}`;
/** For an order: more people already have the key than it would cover. */
export function tooFew(addOns, people) {
  const org = { plan: "business", addOns }; const covers = developersOf(org); if (covers === null || people <= covers) return null;
  return `${people} people use Inaya Code in your company, and this covers ${covers}. Add ${people - covers} extra ${people - covers === 1 ? "developer" : "developers"}.`;
}
