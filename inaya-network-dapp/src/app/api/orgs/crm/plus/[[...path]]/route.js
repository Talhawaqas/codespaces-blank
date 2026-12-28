// app/api/orgs/crm/plus/[[...path]]/route.js -- CRM gap closure (29 Dec 2026): duplicates and merge, website lead forms,
// learned lead score, complaints, one timeline, upsell/repeat suggestions, enrichment (website + the customer's own lead
// tool), social and settings. Session + membership first; a contact is only reachable through a department the member has.
//   GET duplicates?contactId | score?contactId | timeline?contactId | suggestions?contactId | complaints?status | settings
//   POST check { name, email, phone, company } | merge { keepId, mergeId } | lead-forms { form } | enrich { contactId }
//        enrich-tool { contactId } | complaints/mark { ticketId, severity, category } | complaints/close { ticketId, rootCause, resolution }
//        settings { enrichConnector? , rotateSocialSecret? }
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership, getOrgCollections, canAccessDepartment, toObjectId } from "../../../../../../lib/orgs.js";
import { canManageOrg } from "../../../../../../lib/orgGates.js";
import { isSupportStaff, isSupportManager } from "../../../../../../lib/support/access.js";
import { encryptIntegrationSecret } from "../../../../../../lib/integrationCrypto.js";
import * as P from "../../../../../../lib/crm/crmPlus.js";
import { badInput } from "../../../../../../lib/badInput.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });
const view = (c) => ({ id: String(c._id), name: c.name, email: c.email || null, phone: c.phone || null, company: c.company || null, type: c.type });

async function contactFor(b, id) {
  if (!id || !/^[a-f0-9]{24}$/.test(String(id))) return { error: "contactId is required.", status: 400 };
  const { crmContacts } = await getOrgCollections();
  const c = await crmContacts.findOne({ _id: toObjectId(id), orgId: toObjectId(b.orgId), deletedAt: null });
  if (!c || !canAccessDepartment(b.membership, c.departmentId)) return { error: "Contact not found.", status: 404 };
  return { contact: c };
}
const withContact = (fn) => async (b, q) => { const r = await contactFor(b, q.contactId); return r.error ? r : fn(b, r.contact, q); };
const managerOnly = (fn) => (b, q) => (canManageOrg(b.membership) ? fn(b, q) : { error: "Only an owner or admin can change CRM settings.", status: 403 });

async function settingsView(orgId) {
  const { orgs } = await getOrgCollections();
  const o = await orgs.findOne({ _id: toObjectId(orgId) }, { projection: { crmSettings: 1 } });
  const s = o?.crmSettings || {};
  return { leadForms: s.leadForms || [], enrichConnector: s.enrichConnector || null, social: { configured: !!s.socialSecretEncrypted, webhookPath: `/api/public/crm/social/${orgId}` } };
}

const GETS = {
  duplicates: withContact(async (b, c) => ({ matches: (await P.findDuplicates({ orgId: b.orgId, contact: c, excludeId: c._id })).filter((m) => canAccessDepartment(b.membership, m.contact.departmentId)).map((m) => ({ ...view(m.contact), reasons: m.reasons })) })),
  score: withContact(async (b, c) => { const { scoreContact } = await import("../../../../../../lib/crm-activity.js"); return { rules: await scoreContact(b.orgId, c), learned: await P.learnedScore({ orgId: b.orgId, contact: c }) }; }),
  timeline: withContact((b, c) => P.contactTimeline({ orgId: b.orgId, contactId: c._id })),
  suggestions: withContact((b, c) => P.suggestionsFor({ orgId: b.orgId, contactId: c._id })),
  complaints: (b, q) => (isSupportStaff(b.membership) || canManageOrg(b.membership) ? P.listComplaints({ orgId: b.orgId, status: ["OPEN", "CLOSED", "ALL"].includes(q.status) ? q.status : "OPEN" }) : { error: "Support staff only.", status: 403 }),
  settings: (b) => settingsView(b.orgId),
};

const POSTS = {
  check: async (b, i) => ({ matches: (await P.findDuplicates({ orgId: b.orgId, contact: i })).filter((m) => canAccessDepartment(b.membership, m.contact.departmentId)).map((m) => ({ ...view(m.contact), reasons: m.reasons })) }),
  merge: async (b, i) => {
    for (const id of [i.keepId, i.mergeId]) { const r = await contactFor(b, id); if (r.error) return r; }
    return P.mergeContacts({ orgId: b.orgId, keepId: i.keepId, mergeId: i.mergeId, actorEmail: b.actorEmail });
  },
  "lead-forms": managerOnly((b, i) => P.saveLeadForm({ orgId: b.orgId, form: i.form })),
  enrich: async (b, i) => { const r = await contactFor(b, i.contactId); if (r.error) return r; const { safeFetchText } = await import("../../../../../../lib/workflows/http.js"); return P.enrichContact({ orgId: b.orgId, contactId: i.contactId, fetchText: async (u) => { const x = await safeFetchText(u, { maxBytes: 1024 * 1024 }); if (!x.ok) throw new Error(`answered ${x.status}`); return x.text; } }); },
  "enrich-tool": async (b, i) => { const r = await contactFor(b, i.contactId); if (r.error) return r; return P.enrichWithTool({ orgId: b.orgId, contactId: i.contactId, actorEmail: b.actorEmail }); },
  "complaints/mark": (b, i) => (isSupportStaff(b.membership) || canManageOrg(b.membership) ? P.markComplaint({ orgId: b.orgId, ticketId: i.ticketId, severity: i.severity || "MEDIUM", category: i.category, actorEmail: b.actorEmail }) : { error: "Support staff only.", status: 403 }),
  "complaints/close": (b, i) => (isSupportManager(b.membership) || isSupportStaff(b.membership) ? P.closeComplaint({ orgId: b.orgId, ticketId: i.ticketId, rootCause: i.rootCause, resolution: i.resolution, actorEmail: b.actorEmail }) : { error: "Support staff only.", status: 403 }),
  settings: managerOnly(async (b, i) => {
    const { orgs } = await getOrgCollections();
    const set = {}; let socialSecret = null;
    if (i.enrichConnector === null) set["crmSettings.enrichConnector"] = null;
    else if (i.enrichConnector) { const v = P.validateEnrichConnector(i.enrichConnector); if (v.error) return { error: v.error, status: 400 }; set["crmSettings.enrichConnector"] = v.connector; }
    if (i.rotateSocialSecret) { socialSecret = crypto.randomBytes(24).toString("hex"); set["crmSettings.socialSecretEncrypted"] = encryptIntegrationSecret(socialSecret); }
    if (!Object.keys(set).length) return { error: "Nothing to change.", status: 400 };
    await orgs.updateOne({ _id: toObjectId(b.orgId) }, { $set: set });
    return { ...(await settingsView(b.orgId)), ...(socialSecret ? { socialSecret, note: "Copy this secret now: it is shown only once." } : {}) };
  }),
};

async function run(req, { params }) {
  const { path = [] } = await params;
  try {
    const q = Object.fromEntries(new URL(req.url).searchParams.entries()); let body = {}; if (req.method === "POST") { try { body = (await req.json()) ?? {}; } catch { return json({ error: "The request isn't readable." }, 400); } }
    const orgId = q.orgId || body.orgId; if (!orgId || typeof orgId !== "string") return json({ error: "orgId is required." }, 400);
    await ensureOrgIndexes(); const auth = await requireMembership(req, orgId); if (auth.error) return json({ error: auth.error }, auth.status);
    const table = req.method === "POST" ? POSTS : GETS; const key = path.join("/"); const fn = Object.hasOwn(table, key) ? table[key] : null; if (!fn) return json({ error: "Not found." }, 404);
    const r = await fn({ orgId, membership: auth.membership, actorEmail: auth.session.email }, req.method === "POST" ? body : q);
    return r?.error ? json({ error: r.error }, r.status || 400) : json(r);
  } catch (err) { const bad = badInput(err); if (bad) return bad; console.error("orgs/crm/plus failed:", path.slice(0, 2).join("/"), err?.message); return json({ error: "Something went wrong. Please try again." }, 500); }
}
export const GET = run; export const POST = run;
