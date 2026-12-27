// src/lib/signInPlaces.js -- the owner can say from which countries, or which office networks, the company may be opened.
//   org.signInPlaces = { on: true, countries: ["PK"], networks: ["203.0.113.0/24"], setAt, setBy }
// A person is let in from a listed country or from a listed network. Checked on every request, not only at sign-in, so a stolen
// session doesn't work from elsewhere. Owners are never stopped (a travelling owner must be able to change the rule), and a rule that
// would stop the person saving it is refused. API keys, webhooks and connected apps are not people: they are controlled on the Keys page.
import { isIP, BlockList } from "node:net";
import { getOrgCollections, toObjectId } from "./orgs.js";
import { getClientIp } from "./rateLimit.js";
import { logOrgActivity } from "./org-activity-log.js";
import { companyRules, clearCompanyMfaCache } from "./companyMfa.js";

const MAX = 50; const REGIONS = /^[A-Z]{2}$/;
const nameOf = (c) => { try { return new Intl.DisplayNames(["en"], { type: "region" }).of(c); } catch { return c; } };
const plainIp = (ip) => String(ip || "").trim().replace(/^::ffff:(?=\d+\.)/i, "");
/** "203.0.113.7" or "203.0.113.0/24" -> { ip, bits, family }, or null. Very wide ranges are refused: they would not limit anything. */
export function parseNetwork(text) {
  const [ip, bits, extra] = String(text || "").trim().split("/"); const v = isIP(ip); if (!v || extra !== undefined) return null;
  const n = bits === undefined ? (v === 4 ? 32 : 128) : /^\d{1,3}$/.test(bits) ? Number(bits) : -1; if (n < (v === 4 ? 8 : 32) || n > (v === 4 ? 32 : 128)) return null;
  return { ip, bits: n, family: v === 4 ? "ipv4" : "ipv6" };
}
export const placeOf = (req) => { const c = req?.headers?.get?.("x-vercel-ip-country"); return { country: REGIONS.test(c || "") ? c : null, ip: plainIp(req?.headers?.get ? getClientIp(req) : "") }; };
export function allowedFrom(rule, { country, ip }) {
  if (!rule?.on) return true; if (country && (rule.countries || []).includes(country)) return true;
  const v = isIP(ip || ""); if (!v || !(rule.networks || []).length) return false; const list = new BlockList();
  for (const t of rule.networks) { const n = parseNetwork(t); if (n) list.addSubnet(n.ip, n.bits, n.family); } return list.check(ip, v === 4 ? "ipv4" : "ipv6");
}
/** Called by requireMembership: null, or the refusal. */
export async function placeGate({ req, orgId, membership }) {
  const { places } = await companyRules(orgId); if (!places?.on || membership?.role === "owner") return null; if (allowedFrom(places, placeOf(req))) return null;
  return { error: "Your company can only be opened from certain countries or offices, and this isn't one of them. Ask the owner if you should have access from here.", status: 403, code: "PLACE_NOT_ALLOWED" };
}
export function placesView(org, req) { const r = org?.signInPlaces; const here = placeOf(req); return { on: !!r?.on, countries: r?.countries || [], networks: r?.networks || [], here: { ...here, countryName: here.country ? nameOf(here.country) : null } }; }

export async function setSignInPlaces({ orgId, membership, actorEmail, req, on, countries = [], networks = [] }) {
  if (membership?.role !== "owner") return { error: "Only the owner can change this.", status: 403 }; if (typeof on !== "boolean") return { error: "Say whether it should be on or off.", status: 400 };
  const { orgs } = await getOrgCollections(); const _id = toObjectId(orgId);
  if (!on) { await orgs.updateOne({ _id }, { $unset: { signInPlaces: "" } }); clearCompanyMfaCache(); await logOrgActivity({ orgId, recordType: "ORGANIZATION", recordId: String(orgId), actorEmail, action: "SIGN_IN_PLACES_OFF", metadata: {} }); return { on: false }; }
  if (!Array.isArray(countries) || !Array.isArray(networks) || countries.length > MAX || networks.length > MAX) return { error: `List up to ${MAX} countries and ${MAX} networks.`, status: 400 };
  const cs = [...new Set(countries.map((c) => String(c).trim().toUpperCase()))].filter(Boolean); const ns = [...new Set(networks.map((n) => String(n).trim()))].filter(Boolean);
  const badC = cs.find((c) => !REGIONS.test(c) || c === "ZZ" || nameOf(c) === c); if (badC) return { error: `"${badC}" is not a country code. Use two letters, for example PK or US.`, status: 400 };
  const badN = ns.find((n) => !parseNetwork(n)); if (badN) return { error: `"${badN.slice(0, 60)}" is not an internet address. Use one like 203.0.113.7 or 203.0.113.0/24.`, status: 400 };
  if (!cs.length && !ns.length) return { error: "Add at least one country or one office network.", status: 400 };
  const rule = { on: true, countries: cs, networks: ns, setAt: new Date().toISOString(), setBy: actorEmail };
  if (!allowedFrom(rule, placeOf(req))) return { error: "This rule would not include the place you are in now. Add your own country or network first.", status: 409 };
  await orgs.updateOne({ _id }, { $set: { signInPlaces: rule } }); clearCompanyMfaCache();
  await logOrgActivity({ orgId, recordType: "ORGANIZATION", recordId: String(orgId), actorEmail, action: "SIGN_IN_PLACES_SET", metadata: { countries: cs, networks: ns.length } }); return { on: true, countries: cs, networks: ns };
}
