// src/lib/support/settings.js
//
// SOW §50: support configuration (one document per organization). Everything a workspace can tune lives
// here; nothing about it is hard-coded in the ticket engine.

import { toObjectId } from "../orgs.js";
import { getSupportCollections, ensureSupportIndexes } from "./db.js";
import { PRIORITIES, fail, nowIso } from "./common.js";
import { isValidTimezone } from "../workflows/schedule.js";
import { localTestHostsAllowed } from "../workflows/http.js";
import { encryptIntegrationSecret, decryptIntegrationSecret, isIntegrationCryptoConfigured } from "../integrationCrypto.js";
import { randomBytes } from "node:crypto";

export const DEFAULT_TICKET_TYPES = ["Technical Support", "Billing", "Account", "Access", "Security", "Storage", "Drive", "API", "Integration", "Migration", "Enterprise Support", "Feature Request", "Incident", "Complaint", "Other"];
export const DEFAULT_CATEGORIES = ["General", "Billing", "Account", "Access", "Security", "Storage", "API", "Integration", "Migration", "Other"];
export const BLOCKED_EXTENSIONS = ["exe", "dll", "bat", "cmd", "com", "scr", "msi", "ps1", "vbs", "vbe", "js", "jse", "jar", "app", "apk", "sh", "reg", "lnk", "hta", "cpl", "wsf", "pif", "iso"];

export const DEFAULT_SETTINGS = {
  portalEnabled: false, portalSlug: null, portalName: null, welcomeText: "How can we help you today?",
  ticketPrefix: "TKT",
  ticketTypes: DEFAULT_TICKET_TYPES, categories: DEFAULT_CATEGORIES, priorities: PRIORITIES,
  customerSelectableTypes: ["Technical Support", "Billing", "Account", "Access", "Security", "Storage", "Drive", "API", "Integration", "Migration", "Other"],
  lifecycle: { pauseStatuses: ["WAITING_FOR_CUSTOMER", "WAITING_FOR_THIRD_PARTY"], extraTransitions: {} },
  businessHours: { timezone: "UTC", mode: "business", weekly: { 1: [["09:00", "17:00"]], 2: [["09:00", "17:00"]], 3: [["09:00", "17:00"]], 4: [["09:00", "17:00"]], 5: [["09:00", "17:00"]] }, holidays: [] },
  sla: { atRiskPct: 80 },
  signup: "contacts_only", // "contacts_only": only people already in the CRM can sign in; "open": anyone may (a CRM lead is created)
  fallbackQueueId: null,
  reopenWindowDays: 14, autoCloseSolvedAfterDays: 7,
  email: { supportAddress: null, requireAuthResults: true, unknownSenders: "quarantine", maxBytes: 5 * 1024 * 1024 },
  ai: { triageEnabled: true, chatEnabled: true, autoApply: { category: true, queue: true, priority: false }, minConfidence: 0.7, chatMinConfidence: 0.55 },
  kb: { enabled: true }, ideas: { enabled: true, votingEnabled: false }, csat: { enabled: true },
  retention: { ticketDays: 1095, chatDays: 90, attachmentDays: 1095, ideaDays: 1095 },
  rate: { ticketsPerHour: 10, repliesPerHour: 30, chatPerHour: 60, apiPerMinute: 120, loginPerHour: 8 },
  attachments: { maxBytes: 25 * 1024 * 1024, maxPerMessage: 5 },
  // AI Visual Support SOW (Dec 2026): screenshots in support conversations and official help images. Off until the desk turns it on.
  visual: { enabled: false, aiEnabled: false, maxImageBytes: 10 * 1024 * 1024, maxImagesPerMessage: 5, maxTotalBytes: 25 * 1024 * 1024, pendingHours: 24, evidenceDaysAfterClose: 90, uploadsPerHour: 30, aiPerUserPerDay: 20, aiPerDeskPerDay: 300, videoEnabled: false, maxVideoBytes: 50 * 1024 * 1024, maxVideoSeconds: 60, maxVideosPerMessage: 1 },
  scan: { mode: "static" }, // "static": built-in inspection (+ any engine the platform has configured); "engine_required": refuse files when no antivirus engine answers
  sso: { enabled: false, issuer: "", clientId: "", label: "Company sign-in", allowedDomains: [], requireVerifiedEmail: true },
  customerTiers: ["STANDARD", "PRIORITY", "ENTERPRISE"],
  // ERP completion SOW item 70: business customers order in the portal at their own prices. Off until the company turns it on.
  shop: { enabled: false, departmentId: null, warehouseId: null, currency: "USD", priceListId: null, stock: "status", minimum: 0, note: "", hide: [] },
};

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
// Security hardening pass (September 2026): see bookkeeper/settings.js's identical fix -- `over`
// is an org-supplied JSON body (updateSettings' `patch`) and a "__proto__" key surviving
// JSON.parse would otherwise silently swap the returned object's prototype via out[k] = v.
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
function merge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(isObj(over) ? over : {})) { if (UNSAFE_KEYS.has(k)) continue; out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v; }
  return out;
}

export async function getSettings(orgId) {
  await ensureSupportIndexes();
  const { supportSettings } = await getSupportCollections();
  const doc = await supportSettings.findOne({ orgId: toObjectId(orgId) });
  const merged = merge(DEFAULT_SETTINGS, doc?.settings || {});
  merged.portalSlug = doc?.portalSlug || null;
  merged.portalEnabled = !!doc?.portalEnabled;
  merged._hasInboundSecret = !!doc?.inboundSecretEncrypted;
  merged._hasSsoSecret = !!doc?.ssoClientSecretEncrypted;
  return merged;
}

/** Public projection: never includes secrets. */
export function publicSettings(s) { const { _hasInboundSecret, _hasSsoSecret, ...rest } = s; return { ...rest, email: { ...rest.email, inboundSecretSet: !!_hasInboundSecret }, sso: { ...rest.sso, clientSecretSet: !!_hasSsoSecret } }; }

const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,38}[a-z0-9]$/;

/** Validates and saves a partial settings patch. Returns the new settings or { error }. */
export async function updateSettings({ orgId, patch, actorEmail }) {
  await ensureSupportIndexes();
  const { supportSettings } = await getSupportCollections();
  const cur = await getSettings(orgId);
  const p = isObj(patch) ? patch : {};
  const errors = [];
  const next = merge(cur, p);
  const top = {};
  if (p.portalSlug !== undefined) { if (p.portalSlug !== null && !SLUG_RE.test(String(p.portalSlug))) errors.push("portalSlug must be 4–40 characters: lowercase letters, numbers and hyphens."); else top.portalSlug = p.portalSlug ? String(p.portalSlug) : null; }
  if (p.portalEnabled !== undefined) top.portalEnabled = !!p.portalEnabled;
  if (top.portalEnabled && !cur.portalEnabled) { // Secure client portals: Business and Enterprise (planGates.js)
    const { requirePlanFeature } = await import("../planGates.js"); const g = await requirePlanFeature(orgId, "clientPortal");
    if (g) return fail(g.error, 403, { code: g.code });
  }
  if (p.ticketPrefix !== undefined && !/^[A-Z]{2,8}$/.test(String(p.ticketPrefix))) errors.push("ticketPrefix must be 2–8 capital letters.");
  for (const k of ["ticketTypes", "categories", "customerSelectableTypes", "customerTiers"]) if (p[k] !== undefined && !(Array.isArray(p[k]) && p[k].length && p[k].length <= 60 && p[k].every((x) => typeof x === "string" && x.length >= 1 && x.length <= 60))) errors.push(`${k} must be a list of 1–60 short names.`);
  if (p.businessHours) {
    const bh = next.businessHours;
    if (!isValidTimezone(bh.timezone)) errors.push("businessHours.timezone is not a valid timezone.");
    if (!["business", "24x7"].includes(bh.mode)) errors.push("businessHours.mode must be business or 24x7.");
    for (const [d, spans] of Object.entries(bh.weekly || {})) {
      if (!/^[0-6]$/.test(d) || !Array.isArray(spans)) { errors.push("businessHours.weekly needs days 0–6 with time spans."); break; }
      for (const s of spans) if (!Array.isArray(s) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s[0]) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s[1]) || s[0] >= s[1]) errors.push(`businessHours day ${d}: each span needs a start before its end (HH:MM).`);
    }
    for (const h of bh.holidays || []) if (!/^\d{4}-\d{2}-\d{2}$/.test(h)) errors.push("businessHours.holidays must be YYYY-MM-DD dates.");
  }
  if (next.sla.atRiskPct < 1 || next.sla.atRiskPct > 99) errors.push("sla.atRiskPct must be 1–99.");
  if (!["contacts_only", "open"].includes(next.signup)) errors.push("signup must be contacts_only or open.");
  if (!["quarantine", "create_unverified"].includes(next.email.unknownSenders)) errors.push("email.unknownSenders must be quarantine or create_unverified.");
  for (const [k, v] of Object.entries(next.rate)) if (!Number.isFinite(v) || v < 1 || v > 100000) errors.push(`rate.${k} must be between 1 and 100000.`);
  if (!(next.attachments.maxBytes >= 1024 && next.attachments.maxBytes <= 25 * 1024 * 1024)) errors.push("attachments.maxBytes must be between 1 KB and 25 MB.");
  if (!["static", "engine_required"].includes(next.scan.mode)) errors.push("scan.mode must be static or engine_required.");
  if (p.shop) {
    const v = next.shop; const { departments, warehouses, orgs } = await (await import("../orgs.js")).getOrgCollections(); void orgs; const org = toObjectId(orgId); const found = async (col, id) => /^[0-9a-f]{24}$/i.test(String(id || "")) && !!(await col.findOne({ _id: toObjectId(id), orgId: org }, { projection: { _id: 1 } }));
    if (typeof v.enabled !== "boolean") errors.push("shop.enabled must be true or false."); if (!["status", "number", "none"].includes(v.stock)) errors.push("shop.stock must be status, number or none."); if (!Number.isFinite(v.minimum) || v.minimum < 0 || v.minimum > 1e9) errors.push("The smallest order must be 0 or more."); if (typeof v.note !== "string" || v.note.length > 1000) errors.push("The note for customers is too long."); if (!Array.isArray(v.hide) || v.hide.length > 200 || v.hide.some((x) => typeof x !== "string" || !x || x.length > 100)) errors.push("The list of hidden categories isn't right.");
    if (!(await import("../currency.js")).isSupportedCurrency(String(v.currency))) errors.push("Choose a supported currency for orders."); if (v.enabled && !(await found(departments, v.departmentId))) errors.push("Choose the department that gets the orders."); if (v.enabled && !(await found(warehouses, v.warehouseId))) errors.push("Choose the branch the orders ship from.");
    if (v.priceListId) { const { ccol, KINDS } = await import("../commerce/store.js"); const pl = /^[0-9a-f]{24}$/i.test(String(v.priceListId)) && await (await ccol()).findOne({ _id: toObjectId(v.priceListId), orgId: org, kind: KINDS.priceList }); if (!pl) errors.push("That price list wasn't found."); else if (pl.currency !== v.currency) errors.push(`That price list is in ${pl.currency}. Choose the same currency for orders.`); }
  }
  if (p.visual) {
    const v = next.visual; const int = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
    if (typeof v.enabled !== "boolean" || typeof v.aiEnabled !== "boolean") errors.push("visual.enabled and visual.aiEnabled must be true or false.");
    if (!int(v.maxImageBytes, 102400, 10 * 1024 * 1024)) errors.push("visual.maxImageBytes must be between 100 KB and 10 MB.");
    if (!int(v.maxImagesPerMessage, 1, 5)) errors.push("visual.maxImagesPerMessage must be 1-5.");
    if (!int(v.maxTotalBytes, v.maxImageBytes, 25 * 1024 * 1024)) errors.push("visual.maxTotalBytes must be at least one image and at most 25 MB.");
    if (!int(v.pendingHours, 1, 168)) errors.push("visual.pendingHours must be 1-168.");
    if (!int(v.evidenceDaysAfterClose, 1, 3650)) errors.push("visual.evidenceDaysAfterClose must be 1-3650.");
    for (const k of ["uploadsPerHour", "aiPerUserPerDay", "aiPerDeskPerDay"]) if (!int(v[k], 0, 100000)) errors.push(`visual.${k} must be 0-100000.`);
    if (typeof v.videoEnabled !== "boolean") errors.push("visual.videoEnabled must be true or false.");
    if (!int(v.maxVideoBytes, 1024 * 1024, 100 * 1024 * 1024)) errors.push("visual.maxVideoBytes must be between 1 MB and 100 MB.");
    if (!int(v.maxVideoSeconds, 5, 300)) errors.push("visual.maxVideoSeconds must be 5-300.");
    if (!int(v.maxVideosPerMessage, 1, 3)) errors.push("visual.maxVideosPerMessage must be 1-3.");
  }
  if (p.sso) {
    const so = next.sso;
    if (so.enabled && !(typeof so.issuer === "string" && /^https:\/\//i.test(so.issuer) || (so.issuer && /^http:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(so.issuer) && localTestHostsAllowed()))) errors.push("sso.issuer must be the https address of your identity provider.");
    if (so.enabled && !so.clientId) errors.push("sso.clientId is required to enable single sign-on.");
    if (!Array.isArray(so.allowedDomains) || so.allowedDomains.length > 50 || so.allowedDomains.some((d) => typeof d !== "string" || !/^[a-z0-9.-]{3,100}$/i.test(d))) errors.push("sso.allowedDomains must be a list of email domains.");
    if (typeof so.label !== "string" || so.label.length < 2 || so.label.length > 40) errors.push("sso.label must be 2-40 characters.");
  }
  const transitions = next.lifecycle.extraTransitions;
  if (!isObj(transitions)) errors.push("lifecycle.extraTransitions must be an object."); else for (const [from, tos] of Object.entries(transitions)) if (!Array.isArray(tos)) errors.push("lifecycle.extraTransitions values must be lists.");
  if (errors.length) return fail(errors[0], 400, { errors });
  // secrets and portal fields are managed separately; strip them from the stored `settings` blob
  const { portalSlug, portalEnabled, _hasInboundSecret, _hasSsoSecret, ...store } = next;
  try {
    await supportSettings.updateOne({ orgId: toObjectId(orgId) }, { $set: { settings: store, ...top, updatedAt: nowIso(), updatedBy: actorEmail }, $setOnInsert: { createdAt: nowIso() } }, { upsert: true });
  } catch (err) { if (err?.code === 11000) return fail("That portal address is already taken.", 409); throw err; }
  return { settings: await getSettings(orgId) };
}

// ------------------------------------------------------------ inbound email secret
/** Creates (or rotates) the shared secret used to sign inbound-email deliveries. Shown once. */
export async function rotateInboundSecret({ orgId, actorEmail }) {
  if (!isIntegrationCryptoConfigured()) return fail("INTEGRATION_ENCRYPTION_KEY is not configured on this server.", 503);
  await ensureSupportIndexes();
  const { supportSettings } = await getSupportCollections();
  const secret = `inb_${randomBytes(24).toString("hex")}`;
  await supportSettings.updateOne({ orgId: toObjectId(orgId) }, { $set: { inboundSecretEncrypted: encryptIntegrationSecret(secret), inboundSecretAt: nowIso(), updatedBy: actorEmail }, $setOnInsert: { createdAt: nowIso(), settings: {} } }, { upsert: true });
  return { inboundSecret: secret, note: "Save this secret now: it is shown once." };
}

export async function getInboundSecret(orgId) {
  const { supportSettings } = await getSupportCollections();
  const doc = await supportSettings.findOne({ orgId: toObjectId(orgId) });
  if (!doc?.inboundSecretEncrypted) return null;
  try { return decryptIntegrationSecret(doc.inboundSecretEncrypted); } catch { return null; }
}

/** Resolves a portal slug to its organization (enabled portals only). */
export async function orgBySlug(slug, { allowRestricted = false } = {}) {
  await ensureSupportIndexes();
  const { supportSettings } = await getSupportCollections();
  if (!SLUG_RE.test(String(slug || ""))) return null;
  const doc = await supportSettings.findOne({ portalSlug: String(slug), portalEnabled: true });
  if (!doc) return null;
  // Company license (License Manager SOW 9.3): a suspended company's customer portal is unavailable. Inbound email
  // passes allowRestricted so customers' emails are still received and kept (nothing is lost while suspended).
  if (!allowRestricted) { const { companyMayOperate } = await import("../licensing/gate.js"); if (!(await companyMayOperate(doc.orgId))) return null; }
  if (!allowRestricted) { const { requirePlanFeature } = await import("../planGates.js"); if (await requirePlanFeature(String(doc.orgId), "clientPortal")) return null; }
  return { orgId: doc.orgId, settings: merge(DEFAULT_SETTINGS, doc.settings || {}), portalSlug: doc.portalSlug };
}

// ------------------------------------------------------------ single sign-on client secret
export async function setSsoClientSecret({ orgId, secret, actorEmail }) {
  if (!isIntegrationCryptoConfigured()) return fail("INTEGRATION_ENCRYPTION_KEY is not configured on this server.", 503);
  if (typeof secret !== "string" || secret.length < 8 || secret.length > 500) return fail("The client secret looks invalid.");
  await ensureSupportIndexes();
  const { supportSettings } = await getSupportCollections();
  await supportSettings.updateOne({ orgId: toObjectId(orgId) }, { $set: { ssoClientSecretEncrypted: encryptIntegrationSecret(secret), ssoClientSecretAt: nowIso(), updatedBy: actorEmail }, $setOnInsert: { createdAt: nowIso(), settings: {} } }, { upsert: true });
  return { saved: true };
}
export async function getSsoClientSecret(orgId) {
  const { supportSettings } = await getSupportCollections();
  const doc = await supportSettings.findOne({ orgId: toObjectId(orgId) });
  if (!doc?.ssoClientSecretEncrypted) return null;
  try { return decryptIntegrationSecret(doc.ssoClientSecretEncrypted); } catch { return null; }
}

/** Creates the org's inbound-email signing secret if it has none (used to sign reply addresses); never returns it. */
export async function ensureInboundSecret(orgId) {
  if (!isIntegrationCryptoConfigured()) return false;
  const { supportSettings } = await getSupportCollections();
  const doc = await supportSettings.findOne({ orgId: toObjectId(orgId) }, { projection: { inboundSecretEncrypted: 1 } });
  if (doc?.inboundSecretEncrypted) return true;
  await supportSettings.updateOne({ orgId: toObjectId(orgId), inboundSecretEncrypted: { $exists: false } }, { $set: { inboundSecretEncrypted: encryptIntegrationSecret(`inb_${randomBytes(24).toString("hex")}`), inboundSecretAt: nowIso() }, $setOnInsert: { createdAt: nowIso(), settings: {} } }, { upsert: true }).catch(() => {});
  return true;
}
