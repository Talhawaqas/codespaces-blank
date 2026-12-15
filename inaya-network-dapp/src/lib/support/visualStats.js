// src/lib/support/visualStats.js
//
// Visual Support usage numbers for one support desk (15 Dec 2026): uploads and how many were refused, how often the
// AI was allowed to read a file and what it found, how long the AI took, what it cost, and how many files ended up on
// a ticket for the team. Everything comes from the desk's own recorded audit entries and file records; nothing is
// sampled or invented. Cost is an ESTIMATE from token counts and the list price below (override in the environment).
import { getOrgCollections, toObjectId } from "../orgs.js";
import { getSupportCollections } from "./db.js";

// Google's list price for the vision model (gemini-3.5-flash-lite), US dollars per million tokens, as of Dec 2026.
const PRICE_IN = () => Number(process.env.VISUAL_AI_USD_PER_M_IN) || 0.3;
const PRICE_OUT = () => Number(process.env.VISUAL_AI_USD_PER_M_OUT) || 2.5;

const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };

export async function visualStats({ orgId, days = 30, now = Date.now() }) {
  const since = new Date(now - Math.max(1, Math.min(365, Number(days) || 30)) * 86400000).toISOString();
  const { orgActivity } = await getOrgCollections();
  const rows = await orgActivity.find({ orgId: toObjectId(orgId), action: { $in: ["VISUAL_UPLOADED", "VISUAL_REJECTED", "VISUAL_AI_PROCESSED", "VISUAL_AI_CONSENT_GRANTED", "VISUAL_LINKED_TO_TICKET"] }, timestamp: { $gte: since } }, { projection: { action: 1, metadata: 1 } }).limit(20000).toArray();
  const of = (a) => rows.filter((r) => r.action === a);
  const up = of("VISUAL_UPLOADED"); const rej = of("VISUAL_REJECTED"); const ai = of("VISUAL_AI_PROCESSED");
  const bySurface = {}; for (const r of up) { const k = r.metadata?.surface || "help"; bySurface[k] = (bySurface[k] || 0) + 1; }
  const rejectReasons = {}; for (const r of rej) { const k = r.metadata?.reasonCode || r.metadata?.status || "OTHER"; rejectReasons[k] = (rejectReasons[k] || 0) + 1; }
  const timed = ai.map((r) => Number(r.metadata?.ms)).filter((n) => Number.isFinite(n) && n >= 0);
  const tokensIn = ai.reduce((t, r) => t + (Number(r.metadata?.tokensIn) || 0), 0);
  const tokensOut = ai.reduce((t, r) => t + (Number(r.metadata?.tokensOut) || 0), 0);
  const costUsd = Math.round(((tokensIn * PRICE_IN() + tokensOut * PRICE_OUT()) / 1e6) * 10000) / 10000;

  const { supportAttachments } = await getSupportCollections();
  const files = await supportAttachments.find({ orgId: toObjectId(orgId), kind: "visual", createdAt: { $gte: since } }, { projection: { mediaType: 1, ticketId: 1, consent: 1, "analysis.status": 1 } }).limit(20000).toArray();
  const outcomes = {}; for (const f of files) if (f.analysis?.status) outcomes[f.analysis.status] = (outcomes[f.analysis.status] || 0) + 1;
  const onTicket = files.filter((f) => f.ticketId).length;
  const tried = up.length + rej.length;
  return {
    days: Math.round((now - Date.parse(since)) / 86400000), since,
    uploads: { accepted: up.length, refused: rej.length, successPct: pct(up.length, tried), videos: up.filter((r) => r.metadata?.mediaType === "video").length, bySurface, refusedReasons: rejectReasons },
    ai: { consented: files.filter((f) => f.consent && !f.consent.revokedAt).length, reads: ai.length, failed: ai.filter((r) => r.metadata?.ok === false).length, outcomes, medianSeconds: timed.length ? Math.round(median(timed) / 100) / 10 : null, timedReads: timed.length, tokensIn, tokensOut, costUsd, price: { inPerMillion: PRICE_IN(), outPerMillion: PRICE_OUT() } },
    escalation: { files: files.length, onTicket, pct: pct(onTicket, files.length) },
  };
}
