// src/lib/code/private/levels.js -- what a company's package gives it in Inaya Code (founder decision 25 Dec 2026).
//
//   included  part of Business: private storage, history, search, signed saves, bringing a project over, going back
//   team      add-on ($79): who may open a project, protected branches, reviews and issues
//   devops    add-on ($199, part of Enterprise): Team, plus build machines, deployments, secrets, scanning and telling ERX
//
// Only starting something new is refused. Reading, finishing, loosening rules and removing always work, so nobody is locked out
// of their own code or stuck behind their own rules when an add-on ends. Pure.
//
// The dApp has the same two levels for the same dollar price (founder decision 25 Dec 2026). There is no company package there,
// so a space buys a "pack" for a period, through the same orders as its storage (plans.js). It lives in the space:
//   code.pack = { id: "team" | "devops", devs, month, paidUntil, order, reminded? }     devs = extra developers above the first 10

import { freeNow } from "../../freeAddOns.js";

const has = (org, key, now) => org?.plan === "business" && (org.addOns?.[key] === true || freeNow(org, key, now)); // sold for Business only, see lib/addOns.js
export const DEVELOPERS = 10; // people with the company key that each add-on covers; more are bought one by one
export const AI_PACK = { id: "ai", name: "Inaya Code AI", USD: 29 }; // per company or space, for everyone in it (founder decision 26 Dec 2026)
/** Inaya Code AI is sold on its own, on every package that has Inaya Code: also on Enterprise, and on a free dApp space. */
export function aiPaid(org, now = new Date()) {
  if (isSpace(org)) { const p = org.code?.aiPack; return !!p && +new Date(p.paidUntil) + GRACE_DAYS * 86400_000 > +now; }
  return ["business", "enterprise"].includes(org?.plan) && (org.addOns?.codeAi === true || freeNow(org, "codeAi", now));
}
export const PACKS = [{ id: "team", name: "Inaya Code Team", USD: 79, dev: 8 }, { id: "devops", name: "Inaya Code DevOps", USD: 199, dev: 20 }]; // the same dollars as lib/addOns.js (a test compares them)
export const GRACE_DAYS = 7; export const MAX_EXTRA = 15;
export const isSpace = (org) => org?.kind === "codeSpace";
export const packOf = (org, now = new Date()) => (isSpace(org) && org.code?.pack && +new Date(org.code.pack.paidUntil) + GRACE_DAYS * 86400_000 > +now ? org.code.pack : null);
const RANK = { included: 0, team: 1, devops: 2 };
const NAME = { team: "Inaya Code Team", devops: "Inaya Code DevOps" };
export const codeLevel = (org, now) => (isSpace(org) ? packOf(org, now)?.id || "included" : org?.plan === "enterprise" || has(org, "codeDevops", now) ? "devops" : has(org, "codeTeam", now) ? "team" : "included");
/** How many people may have the company key, or null for "as many as the package has users". */
export function developersOf(org, now) {
  if (isSpace(org)) { const p = packOf(org, now); return p ? DEVELOPERS + (p.devs || 0) : null; }
  if (org?.plan === "enterprise") return null; const level = codeLevel(org, now); if (level === "included") return null;
  return DEVELOPERS + (Number(org.addOns?.[level === "team" ? "codeTeamDevs" : "codeDevopsDevs"]) || 0);
}
export const reaches = (level, need) => RANK[level] >= RANK[need];
export const needsText = (need, manager = true, space = false) => space ? `This is part of ${NAME[need]}. ${manager ? "You can add it under Your package, on the first page of your space." : "Ask the owner of this space to add it."}` : `This is part of ${NAME[need]}. ${manager ? "Add it in Billing > Add-ons." : "Ask your company owner to add it."}${need === "devops" ? " Enterprise includes it." : ""}`;
/** For an order: more people already have the key than it would cover. */
export function tooFew(addOns, people) {
  const org = { plan: "business", addOns }; const covers = developersOf(org); if (covers === null || people <= covers) return null;
  return `${people} people use Inaya Code in your company, and this covers ${covers}. Add ${people - covers} extra ${people - covers === 1 ? "developer" : "developers"}.`;
}
