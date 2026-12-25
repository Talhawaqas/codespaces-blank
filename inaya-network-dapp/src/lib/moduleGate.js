// src/lib/moduleGate.js -- package gate for the business modules (founder decision 30 Nov 2026).
//
// Finance, inventory, HR and the industry editions start at Professional. Called from requireMembership (src/lib/orgs.js), like the
// license gate, so every API under these paths is covered in one place. It is an ADDITIONAL gate: it never grants
// anything the role, department or record permissions would refuse.
//
// Exceptions (planAllows in planGates.js): companies with no package (legacy), grandfathered companies, and the pilot
// exception: a Starter company any of whose members' email (or company domain) was sent the "from $7.99" pilot offer
// before PILOT_CUTOFF. The first time such a company is checked it is stamped `pilotModulesAt`, so it stays allowed.

import { planAllows, planGateMessage, PLAN_FEATURES, PLAN_GATE_PROJECTION } from "./planGates.js";

export const PILOT_CUTOFF = "2026-12-01T00:00:00.000Z";

const MODULE_PATHS = [
  [/^\/api\/orgs\/(finance|financial)(\/|$)/, "finance"],
  [/^\/api\/orgs\/(inventory|stock|procurement)(\/|$)/, "inventory"],
  [/^\/api\/orgs\/(hr|workforce)(\/|$)/, "hr"],
  // ERP completion SOW (Dec 2026). Privacy requests and name checks (/erp/privacy) are for every package.
  [/^\/api\/orgs\/erp\/(finance|reports)(\/|$)/, "finance"],
  [/^\/api\/orgs\/erp\/(sourcing|service)(\/|$)/, "inventory"],
  [/^\/api\/orgs\/erp\/(projects|logistics|make|quality|assets)(\/|$)/, "erpOps"],
  [/^\/api\/orgs\/erp\/people(\/|$)/, "hr"],
  // Industry editions (Financial OS is under "finance" above)
  [/^\/api\/orgs\/(health|legal|education|hospitality|government|private-capital|regulated|regulated-export-packages)(\/|$)/, "industry"],
];

const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "outlook.com", "hotmail.com", "live.com", "icloud.com", "aol.com", "proton.me", "protonmail.com", "msn.com", "ymail.com", "gmx.com", "mail.com"]);

/** Pure: which module a request path belongs to, or null. */
export function moduleForPath(pathname) {
  const hit = MODULE_PATHS.find(([re]) => re.test(pathname || ""));
  return hit ? hit[1] : null;
}

const CACHE_MS = 15 * 1000;
const cache = new Map(); // orgId -> { at, org }

async function loadOrg(db, oid) {
  const key = String(oid);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.org;
  const org = await db.collection("orgs").findOne({ _id: oid }, { projection: PLAN_GATE_PROJECTION });
  cache.set(key, { at: Date.now(), org });
  if (cache.size > 5000) cache.delete(cache.keys().next().value);
  return org;
}

/** Was anyone in this company sent the pilot offer before the cutoff? Exact email, or the same company domain. */
export async function wasEmailedPilotLead(db, oid) {
  const members = await db.collection("org_members").find({ orgId: oid }, { projection: { email: 1 } }).toArray();
  const emails = [...new Set(members.map((m) => String(m.email || "").toLowerCase()).filter(Boolean))];
  if (!emails.length) return null;
  const domains = [...new Set(emails.map((e) => e.split("@")[1]).filter((d) => d && !FREE_MAIL.has(d)))];
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const or = [{ email: { $in: emails } }, ...domains.map((d) => ({ email: { $regex: `@${escape(d)}$`, $options: "i" } }))];
  // emailedAt is an ISO string in the outreach scripts; accept a Date too.
  const sentBefore = { $or: [{ emailedAt: { $lt: PILOT_CUTOFF } }, { emailedAt: { $lt: new Date(PILOT_CUTOFF) } }] };
  return db.collection("sales_leads").findOne({ $and: [sentBefore, { $or: or }] }, { projection: { _id: 1 } });
}

/** null when allowed; otherwise the 403 response body for requireMembership. */
export async function moduleGate(req, orgId) {
  let pathname; try { pathname = new URL(req.url).pathname; } catch { return null; }
  const key = moduleForPath(pathname);
  if (!key || !PLAN_FEATURES[key]) return null;
  const { connectToDatabase } = await import("./mongodb.js");
  const { ObjectId } = await import("mongodb");
  let oid; try { oid = new ObjectId(String(orgId)); } catch { return null; }
  const { db } = await connectToDatabase();
  const org = await loadOrg(db, oid);
  if (!org || planAllows(org, key)) return null;
  if (PLAN_FEATURES[key].pilotException) {
    const lead = await wasEmailedPilotLead(db, oid);
    if (lead) {
      const at = new Date().toISOString();
      await db.collection("orgs").updateOne({ _id: oid, pilotModulesAt: { $exists: false } }, { $set: { pilotModulesAt: at, pilotLeadId: lead._id } });
      cache.delete(String(oid));
      return null;
    }
  }
  return { error: planGateMessage(org, key), status: 403, code: "PLAN_UPGRADE_REQUIRED", requiredPlan: PLAN_FEATURES[key].min };
}
