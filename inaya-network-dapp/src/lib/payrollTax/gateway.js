// src/lib/payrollTax/gateway.js -- Payroll & Tax Integration Gateway (SOW 1). EXTENDS the existing Integration Adapter
// Architecture (src/lib/integrations.js): connections live in `integration_connections` (providerId employment_hero / deel /
// hmrc_vat / avalara), every sync is a row in `integration_sync_runs` via recordSyncRun() (the only path to ACTIVE), and
// synced data, mappings, exceptions, drafts and approvals are kind-scoped `calendar_records` (no new collections).
// Source of truth (SOW 2.4): Inaya owns employees, its own payroll and its ledger; the provider owns its pay runs and the tax
// authority's acknowledgement owns a filing. Synced provider records are read-only copies with provenance; they never
// overwrite Inaya records. Unmatched records become exceptions, never silently dropped.
import { getOrgCollections, toObjectId, canManageOrg, canManageHR, canAccessFinance, canManageFinance } from "../orgs.js";
import { ccol, oid, sid, nowIso } from "../commerce/store.js";
import { logOrgActivity } from "../org-activity-log.js";
import { encryptIntegrationSecret, decryptIntegrationSecret } from "../integrationCrypto.js";
import { recordSyncRun } from "../integrations.js";
import { planAllows, PLAN_GATE_PROJECTION } from "../planGates.js";
import { isFeatureEnabled } from "../featureFlags.js";
import * as A from "./adapters.js";

export const K = { rec: "pt_rec", map: "pt_map", exc: "pt_exc", draft: "pt_draft", appr: "pt_appr" };
// Provider catalogue: availability reflects VERIFIED status, never a claim (SOW 2.5 / 9.3).
export const PROVIDERS = {
  employment_hero: { name: "Employment Hero Payroll", category: "payroll", auth: "api_key", jurisdictions: ["United Kingdom", "Australia", "New Zealand", "Singapore", "Malaysia"], available: true, status: "Built; connects with your own Employment Hero API key. Live-verified once a customer account is connected." },
  deel: { name: "Deel Global Payroll", category: "payroll", auth: "oauth2", jurisdictions: ["Global (Deel payroll countries)"], available: false, status: "Built; switched on after March 2027 (Deel's company due-diligence check)." },
  hmrc_vat: { name: "HMRC VAT (Making Tax Digital)", category: "tax", auth: "oauth2", jurisdictions: ["United Kingdom"], available: true, status: "Sandbox now; live filing after March 2027 (HMRC production credentials need the registered company)." },
  avalara: { name: "Avalara AvaTax (US sales tax)", category: "tax", auth: "api_key", jurisdictions: ["United States"], available: false, status: "Built; deployed after March 2027." },
};
export const fail = (error, status = 400, code) => ({ error, status, ...(code ? { code } : {}) });
const canAdmin = (m) => canManageOrg(m);
export const canSeePayroll = (m) => canManageOrg(m) || canManageHR(m) || canManageFinance(m);
export const canSeeTax = (m) => canAccessFinance(m);

export async function entitled(orgId) {
  const { orgs } = await getOrgCollections(); const org = await orgs.findOne({ _id: toObjectId(orgId) }, { projection: { name: 1, ...PLAN_GATE_PROJECTION } });
  if (!org) return fail("Company not found.", 404);
  if (!planAllows(org, "aiGateway")) return fail("Payroll and tax provider connections are part of Enterprise, and of the AI Gateway add-on for Business.", 403, "PLAN_UPGRADE_REQUIRED");
  if (!(await isFeatureEnabled("FEATURE_PAYROLL_TAX_PROVIDERS", String(org._id)))) return fail("Payroll and tax provider connections aren't switched on for this company yet.", 403, "NOT_ENABLED");
  return { ok: true, org };
}
async function conns() { return (await getOrgCollections()).integrationConnections; }
export async function getConnection(orgId, providerId) { return (await conns()).findOne({ orgId: toObjectId(orgId), providerId }); }
const secretOf = (c) => { try { return c?.credentialEnc ? JSON.parse(decryptIntegrationSecret(c.credentialEnc)) : null; } catch { return null; } };
const view = (c) => c && ({ providerId: c.providerId, name: PROVIDERS[c.providerId]?.name, status: c.status, scope: c.scope || null, config: c.config ? { ...c.config } : null, capabilities: c.capabilities || null, lastSyncAt: c.lastSyncAt || null, lastError: c.lastError || null, connectedBy: c.connectedBy || null, connectedAt: c.connectedAt || null, hasCredentials: !!c.credentialEnc });

export async function overview({ orgId, membership }) {
  if (!canSeePayroll(membership) && !canSeeTax(membership)) return fail("Only payroll, finance or admin users can see provider connections.", 403);
  const c = await conns(); const rows = await c.find({ orgId: toObjectId(orgId), providerId: { $in: Object.keys(PROVIDERS) } }).toArray();
  const x = await ccol(); const openExc = await x.countDocuments({ orgId: oid(orgId), kind: K.exc, status: "OPEN" });
  const { listSyncRuns } = await import("../integrations.js");
  // Owner decision 8 Dec 2026: providers that aren't available (Deel, Avalara) are hidden until Inaya has developer accounts.
  return { providers: Object.entries(PROVIDERS).filter(([, p]) => p.available).map(([id, p]) => ({ id, ...p, connection: view(rows.find((r) => r.providerId === id)) })), openExceptions: openExc, syncHistory: (await listSyncRuns(orgId, { limit: 40 })).filter((r) => PROVIDERS[r.providerId]).slice(0, 20).map((r) => ({ providerId: r.providerId, result: r.result, at: r.completedAt, records: (r.newCount || 0) + (r.updatedCount || 0), conflicts: r.conflicts || 0, error: r.errorMessage || null })) };
}

/** Connect a provider with an API key (Employment Hero, Avalara). Credentials are encrypted; the connection only becomes
 *  ACTIVE after a real health check and first sync succeed (recordSyncRun). */
export async function connectWithKey({ orgId, membership, actorEmail, providerId, input = {} }) {
  if (!canAdmin(membership)) return fail("Only an owner or admin can connect a provider.", 403);
  const p = PROVIDERS[providerId]; if (!p || p.auth !== "api_key") return fail("Unknown provider.");
  if (!p.available) return fail(`${p.name} is not available yet: ${p.status}`, 409, "NOT_AVAILABLE");
  let cred, config;
  if (providerId === "employment_hero") {
    const host = String(input.host || A.EH_DEFAULT_HOST).trim().toLowerCase(); if (!A.isEhHost(host)) return fail("Enter your Employment Hero Payroll API address (for example api.yourpayroll.com.au).");
    if (!/^[A-Za-z0-9._-]{16,200}$/.test(String(input.apiKey || ""))) return fail("Paste the API key from Employment Hero (My Account > Generate API Key).");
    cred = { apiKey: String(input.apiKey) }; config = { host, region: String(input.region || "").slice(0, 20) || null, businessId: input.businessId ? String(input.businessId) : null };
  } else { cred = { accountId: String(input.accountId || ""), licenseKey: String(input.licenseKey || "") }; config = { environment: input.environment === "production" ? "production" : "sandbox", companyCode: input.companyCode || null }; }
  const adapter = adapterFor(providerId, { config, cred });
  let health; try { health = await adapter.healthCheck(); } catch (e) { return fail(`Couldn't connect: ${e.message}`, 400, e.code); }
  if (providerId === "employment_hero" && !config.businessId) { const biz = await adapter.listBusinesses(); if (biz.length === 1) config.businessId = biz[0].externalId; else if (!biz.length) return fail("This Employment Hero login has no businesses."); else return { chooseBusiness: biz }; }
  const c = await conns(); const now = nowIso();
  await c.updateOne({ orgId: toObjectId(orgId), providerId }, { $set: { orgId: toObjectId(orgId), providerId, status: "AWAITING_CREDENTIALS", credentialsStatus: "provided_unverified", credentialEnc: encryptIntegrationSecret(JSON.stringify(cred)), config, scope: { legalEntity: String(input.legalEntity || "").slice(0, 120) || null, jurisdiction: String(input.jurisdiction || p.jurisdictions[0]) }, capabilities: adapter.capabilities, connectedBy: actorEmail, connectedAt: now, updatedAt: now, lastError: null, adapterVersion: "2026-11-28" }, $setOnInsert: { createdAt: now, errorCount: 0, recordsProcessedTotal: 0, mismatchCountTotal: 0 } }, { upsert: true });
  await logOrgActivity({ orgId: toObjectId(orgId), recordType: "INTEGRATION_CONNECTION", recordId: toObjectId(orgId), actorEmail, action: "PROVIDER_CONNECTED", previousState: null, newState: null, metadata: { providerId, health } }).catch(() => {});
  return { ok: true, sync: await sync({ orgId, membership, actorEmail, providerId }) };
}
export async function disconnect({ orgId, membership, actorEmail, providerId }) {
  if (!canAdmin(membership)) return fail("Only an owner or admin can disconnect a provider.", 403);
  const c = await conns(); const r = await c.updateOne({ orgId: toObjectId(orgId), providerId }, { $set: { status: "DISABLED", credentialEnc: null, credentialsStatus: "not_provided", updatedAt: nowIso(), disconnectedBy: actorEmail } });
  await logOrgActivity({ orgId: toObjectId(orgId), recordType: "INTEGRATION_CONNECTION", recordId: toObjectId(orgId), actorEmail, action: "PROVIDER_DISCONNECTED", previousState: null, newState: "DISABLED", metadata: { providerId } }).catch(() => {});
  return r.matchedCount ? { ok: true, note: "Credentials were deleted. Synced history and filing records are kept for audit." } : fail("Not connected.", 404);
}

export function adapterFor(providerId, { config, cred }) {
  if (providerId === "employment_hero") return A.employmentHero({ host: config.host, apiKey: cred?.apiKey });
  if (providerId === "deel") return A.deel({ accessToken: cred?.accessToken, environment: config?.environment });
  if (providerId === "avalara") return A.avalara({ accountId: cred?.accountId, licenseKey: cred?.licenseKey, environment: config?.environment });
  if (providerId === "hmrc_vat") return A.hmrcVat({ accessToken: cred?.accessToken, environment: config?.environment, vrn: config?.vrn, fraudHeaders: config?.fraudHeaders || {} });
  throw new A.ProviderError("CONFIG", "Unknown provider.");
}

async function upsertRec(orgId, providerId, resource, externalId, data) {
  const c = await ccol(); await c.updateOne({ orgId: oid(orgId), kind: K.rec, providerId, resource, externalId: String(externalId) }, { $set: { data, syncedAt: nowIso() }, $setOnInsert: { createdAt: nowIso() } }, { upsert: true });
}
async function openException(orgId, providerId, type, ref, message) {
  const c = await ccol(); await c.updateOne({ orgId: oid(orgId), kind: K.exc, providerId, type, ref: String(ref) }, { $set: { message: String(message).slice(0, 300), status: "OPEN", lastSeenAt: nowIso() }, $setOnInsert: { createdAt: nowIso() } }, { upsert: true });
}

/** One sync of a provider connection: idempotent upserts keyed by provider ids, employee matching by email only (never name),
 *  exceptions for anything unmatched, then recordSyncRun() decides ACTIVE/ERROR. Retryable errors are marked as such. */
export async function sync({ orgId, membership = null, actorEmail = "system:payroll-tax-sync", providerId }) {
  if (membership && !canAdmin(membership) && !canSeePayroll(membership)) return fail("Not allowed.", 403);
  const conn = await getConnection(orgId, providerId); if (!conn || conn.status === "DISABLED") return fail("Not connected.", 404);
  const cred = secretOf(conn); if (!cred) return fail("Credentials missing: reconnect the provider.", 409);
  const counts = { newCount: 0, updatedCount: 0, failedCount: 0, conflicts: 0, sourceCount: 0 };
  try {
    if (providerId === "employment_hero" || providerId === "deel") {
      const ad = adapterFor(providerId, { config: conn.config, cred }); const biz = conn.config.businessId || conn.config.legalEntityId;
      if (ad.listEmployees) {
        const emps = await ad.listEmployees(biz); counts.sourceCount += emps.length;
        const { employees } = await getOrgCollections(); const ours = await employees.find({ orgId: toObjectId(orgId), deletedAt: null }, { projection: { memberEmail: 1, contactEmail: 1, fullName: 1 } }).toArray();
        const byEmail = new Map(); for (const e of ours) for (const m of [e.memberEmail, e.contactEmail]) if (m) byEmail.set(String(m).toLowerCase(), e);
        const x = await ccol();
        for (const e of emps) {
          await upsertRec(orgId, providerId, "employee", e.externalId, e); counts.updatedCount++;
          const existing = await x.findOne({ orgId: oid(orgId), kind: K.map, providerId, resource: "employee", externalId: e.externalId });
          if (existing) continue;
          const match = e.email && byEmail.get(e.email);
          if (match) await x.insertOne({ orgId: oid(orgId), kind: K.map, providerId, resource: "employee", externalId: e.externalId, inayaEmployeeId: match._id, matchedBy: "email", createdAt: nowIso() });
          else { counts.conflicts++; await openException(orgId, providerId, "UNMAPPED_EMPLOYEE", e.externalId, `${e.name || "An employee"} (${providerId === "employment_hero" ? "Employment Hero" : "Deel"} id ${e.externalId}) has no matching Inaya employee by email. Map them in Payroll & tax providers.`); }
        }
      }
      const runs = await ad.listPayRuns(biz); counts.sourceCount += runs.length;
      for (const r of runs.slice(-24)) {
        await upsertRec(orgId, providerId, "payrun", r.externalId, r);
        if (r.finalised) { try { const t = await ad.payRunTotals(biz, r.externalId); await upsertRec(orgId, providerId, "payrun_totals", r.externalId, { ...t, periodStart: r.periodStart, periodEnd: r.periodEnd, datePaid: r.datePaid }); counts.newCount++; } catch (e) { counts.failedCount++; if (!e.retryable) await openException(orgId, providerId, "TOTALS_FAILED", r.externalId, e.message); } }
      }
      await coexistenceCheck(orgId, providerId);
    } else if (providerId === "hmrc_vat") {
      const { freshHmrcToken } = await import("./vat.js"); const token = await freshHmrcToken(orgId);
      const ad = A.hmrcVat({ accessToken: token, environment: conn.config.environment, vrn: conn.config.vrn });
      const to = new Date().toISOString().slice(0, 10); const from = new Date(Date.now() - 360 * 86400000).toISOString().slice(0, 10);
      const obs = await ad.obligations({ from, to }); for (const o of obs) await upsertRec(orgId, providerId, "obligation", o.periodKey, o); counts.sourceCount += obs.length;
      const liab = await ad.liabilities({ from, to }).catch(() => []); for (const [i, l] of liab.entries()) await upsertRec(orgId, providerId, "liability", `${l.from}:${l.to}:${l.type}:${i}`, l);
      const pay = await ad.payments({ from, to }).catch(() => []); for (const [i, p] of pay.entries()) await upsertRec(orgId, providerId, "payment", `${p.received}:${p.amount}:${i}`, p);
      counts.updatedCount = obs.length + liab.length + pay.length;
    } else if (providerId === "avalara") {
      const ad = adapterFor(providerId, { config: conn.config, cred }); const cos = await ad.listCompanies(); for (const co of cos) await upsertRec(orgId, providerId, "company", co.externalId, co); counts.updatedCount = cos.length;
    }
    const c = await conns(); await c.updateOne({ _id: conn._id }, { $set: { lastError: null, credentialsStatus: "provided_unverified" } });
    const run = await recordSyncRun({ orgId, providerId, result: "success", ...counts, targetCount: counts.updatedCount, actorEmail });
    return { ok: true, ...counts, status: run.connection?.status };
  } catch (e) {
    const c = await conns(); await c.updateOne({ _id: conn._id }, { $set: { lastError: { code: e.code || "ERROR", message: String(e.message).slice(0, 200), retryable: !!e.retryable, at: nowIso() }, ...(e.code === "AUTH" ? { credentialsStatus: "invalid" } : {}) } });
    await recordSyncRun({ orgId, providerId, result: "error", errorMessage: e.message, actorEmail });
    return fail(`Sync failed: ${e.message}`, e.status && e.status < 500 ? 400 : 502, e.code);
  }
}
/** Native coexistence (SOW 6.4): a month paid both natively in Inaya and by the provider is flagged, never auto-resolved. */
async function coexistenceCheck(orgId, providerId) {
  const c = await ccol(); const runs = await c.find({ orgId: oid(orgId), kind: K.rec, providerId, resource: "payrun" }).toArray();
  const native = new Set((await c.find({ orgId: oid(orgId), kind: "p_run", status: { $in: ["APPROVED", "PAID", "SUBMITTED"] } }, { projection: { period: 1 } }).toArray()).map((r) => r.period));
  for (const r of runs) { const per = String(r.data.periodEnd || "").slice(0, 7); if (per && native.has(per)) await openException(orgId, providerId, "DOUBLE_PAYROLL", r.externalId, `Payroll for ${per} exists both in Inaya Payroll and at the provider. Check it isn't paid twice.`); }
}
export async function exceptions({ orgId, membership }) {
  if (!canSeePayroll(membership) && !canSeeTax(membership)) return fail("Not allowed.", 403);
  const c = await ccol(); return { exceptions: (await c.find({ orgId: oid(orgId), kind: K.exc, status: "OPEN" }).sort({ lastSeenAt: -1 }).limit(200).toArray()).map((x) => ({ id: sid(x._id), providerId: x.providerId, type: x.type, ref: x.ref, message: x.message, lastSeenAt: x.lastSeenAt })) };
}
/** Manual employee mapping by a payroll manager or admin (the only way to map someone without an email match). */
export async function mapEmployee({ orgId, membership, actorEmail, providerId, externalId, employeeId }) {
  if (!(canAdmin(membership) || canManageHR(membership))) return fail("Only an owner, admin or HR manager can map employees.", 403);
  const { employees } = await getOrgCollections(); const e = await employees.findOne({ _id: toObjectId(employeeId), orgId: toObjectId(orgId), deletedAt: null }); if (!e) return fail("Employee not found.", 404);
  const c = await ccol(); const dup = await c.findOne({ orgId: oid(orgId), kind: K.map, providerId, resource: "employee", inayaEmployeeId: e._id, externalId: { $ne: String(externalId) } });
  if (dup) return fail("That Inaya employee is already mapped to another provider employee.", 409);
  await c.updateOne({ orgId: oid(orgId), kind: K.map, providerId, resource: "employee", externalId: String(externalId) }, { $set: { inayaEmployeeId: e._id, matchedBy: "manual", confirmedBy: actorEmail, updatedAt: nowIso() }, $setOnInsert: { createdAt: nowIso() } }, { upsert: true });
  await c.updateMany({ orgId: oid(orgId), kind: K.exc, providerId, type: "UNMAPPED_EMPLOYEE", ref: String(externalId) }, { $set: { status: "RESOLVED", resolvedBy: actorEmail, resolvedAt: nowIso() } });
  await logOrgActivity({ orgId: toObjectId(orgId), recordType: "INTEGRATION_CONNECTION", recordId: e._id, actorEmail, action: "PROVIDER_EMPLOYEE_MAPPED", previousState: null, newState: null, metadata: { providerId, externalId } }).catch(() => {});
  return { ok: true };
}

// ---------------------------------------------------------------- payroll runs, reconciliation and ledger posting
export async function providerPayRuns({ orgId, membership, providerId = null, limit = 12 }) {
  if (!canSeePayroll(membership)) return fail("Payroll provider data is for payroll staff only.", 403);
  const c = await ccol(); const q = { orgId: oid(orgId), kind: K.rec, resource: "payrun_totals", ...(providerId ? { providerId } : {}) };
  const rows = await c.find(q).sort({ "data.periodEnd": -1 }).limit(Math.min(limit, 50)).toArray();
  return { asOf: nowIso(), runs: rows.map((r) => ({ providerId: r.providerId, provider: PROVIDERS[r.providerId]?.name, runId: r.externalId, periodStart: r.data.periodStart, periodEnd: r.data.periodEnd, datePaid: r.data.datePaid, totals: r.data.totals, syncedAt: r.syncedAt })) };
}
/** Provider totals vs the ledger entry Inaya posted for that run: differences are reported, never forced to agree. */
export async function reconcileRun({ orgId, membership, providerId, runId }) {
  if (!canSeePayroll(membership)) return fail("Payroll provider data is for payroll staff only.", 403);
  const c = await ccol(); const r = await c.findOne({ orgId: oid(orgId), kind: K.rec, providerId, resource: "payrun_totals", externalId: String(runId) }); if (!r) return fail("That provider pay run hasn't been synced.", 404);
  const { journalEntries } = await getOrgCollections(); const je = await journalEntries.findOne({ orgId: toObjectId(orgId), "source.type": "provider_payrun", "source.id": `${providerId}:${runId}` });
  const t = r.data.totals; const posted = je ? { gross: je.lines.filter((l) => l.accountCode === "5100").reduce((n, l) => n + l.debit, 0), employer: je.lines.filter((l) => l.accountCode === "5110").reduce((n, l) => n + l.debit, 0), net: je.lines.filter((l) => l.accountCode === "1000").reduce((n, l) => n + l.credit, 0) } : null;
  const diff = posted ? { gross: Math.round((t.gross - posted.gross) * 100) / 100, net: Math.round((t.net - posted.net) * 100) / 100, employerLiabilities: Math.round((t.employerLiabilities - posted.employer) * 100) / 100 } : null;
  const exc = await c.countDocuments({ orgId: oid(orgId), kind: K.exc, providerId, status: "OPEN" });
  return { asOf: nowIso(), provider: PROVIDERS[providerId]?.name, runId, period: { start: r.data.periodStart, end: r.data.periodEnd }, providerTotals: t, postedInInaya: posted, differences: diff, status: !je ? "NOT_POSTED" : Object.values(diff).every((v) => Math.abs(v) < 0.01) ? "MATCHED" : "DIFFERENCES", openExceptions: exc, syncedAt: r.syncedAt };
}
/** Posts a provider pay run to the ledger once (stable source key), by finance or payroll managers. */
export async function postRunToLedger({ orgId, membership, actorEmail, providerId, runId }) {
  if (!(canManageFinance(membership) || canAdmin(membership))) return fail("Only an owner, admin, Finance Controller or Finance manager can post payroll to the books.", 403);
  const c = await ccol(); const r = await c.findOne({ orgId: oid(orgId), kind: K.rec, providerId, resource: "payrun_totals", externalId: String(runId) }); if (!r) return fail("Sync the pay run first.", 404);
  const t = r.data.totals; const L = await import("../ledger.js"); const accounts = await L.listAccounts(orgId); const have = new Set(accounts.map((a) => a.code));
  for (const a of [{ code: "5100", name: "Salaries & Wages", type: "EXPENSE" }, { code: "5110", name: "Employer Payroll Contributions", type: "EXPENSE" }, { code: "2400", name: "Payroll Taxes & Deductions Payable", type: "LIABILITY" }]) if (!have.has(a.code)) await L.createAccount({ orgId, ...a, actorEmail: "system:payroll" });
  const liab = Math.round((t.gross - t.net + t.employerLiabilities) * 100) / 100;
  const lines = [{ accountCode: "5100", debit: t.gross, memo: "Gross pay (provider)" }, ...(t.employerLiabilities > 0 ? [{ accountCode: "5110", debit: t.employerLiabilities, memo: "Employer costs (provider)" }] : []), { accountCode: L.ACCOUNTS.CASH, credit: t.net, memo: "Net pay" }, ...(liab > 0 ? [{ accountCode: "2400", credit: liab, memo: "Tax, deductions and employer contributions to pay" }] : [])];
  const pe = await L.postEntry({ orgId, date: r.data.datePaid || nowIso(), memo: `Payroll ${r.data.periodEnd || runId} (${PROVIDERS[providerId]?.name})`, lines, source: { type: "provider_payrun", id: `${providerId}:${runId}`, event: "posted" }, actorEmail });
  if (pe.error) return pe;
  return { ok: true, created: pe.created, entryId: sid(pe.entry?._id), note: pe.created ? "Posted." : "Already posted earlier: nothing was posted twice." };
}
