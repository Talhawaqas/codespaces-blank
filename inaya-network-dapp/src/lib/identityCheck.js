// src/lib/identityCheck.js
//
// One door to the identity check behind the referral program. Didit is always asked first. Only when Didit says the account has
// no credits left, and only while the fallback is switched on, does a person get an ID Analyzer link instead. The session id
// saved on the record says which provider holds the check ("ida:" = ID Analyzer), so every later question goes to the right one.

import { createDiditSession, getDiditDecision, DiditOutOfCreditsError, DiditSessionNotFoundError } from "./didit.js";
import { idAnalyzerEnabled, isIdAnalyzerSession, createIdAnalyzerSession, getIdAnalyzerDecision, deleteIdAnalyzerSession, IdAnalyzerNotFoundError } from "./idAnalyzer.js";
import { slidingWindowCheck } from "./rateLimit.js";

const DAY = 86400000;

/** clientKey: the caller's address. Each ID Analyzer link costs credits even if nobody opens it, so one caller gets a few a day. */
export async function createIdentitySession({ vendorData, clientKey = "unknown" }) {
  try {
    return await createDiditSession({ vendorData });
  } catch (err) {
    if (!(err instanceof DiditOutOfCreditsError) || !idAnalyzerEnabled()) throw err;
    const one = await slidingWindowCheck({ action: "ida:link", key: clientKey, max: 3, windowMs: DAY });
    const all = one.allowed && await slidingWindowCheck({ action: "ida:link", key: "everyone", max: Number(process.env.IDANALYZER_DAILY_LIMIT) || 10, windowMs: DAY });
    if (!one.allowed || !all.allowed) { console.error("ID Analyzer: daily limit of links reached."); throw err; }
    try {
      return await createIdAnalyzerSession({ vendorData });
    } catch (e) {
      console.error("ID Analyzer: could not create a link:", e.message);
      throw err; // the person sees "temporarily unavailable", as before
    }
  }
}

/** Either provider's answer, in the shape of a Didit decision. An unknown check is a DiditSessionNotFoundError from both. */
export async function getIdentityDecision(sessionId) {
  if (!isIdAnalyzerSession(sessionId)) return getDiditDecision(sessionId);
  try {
    return await getIdAnalyzerDecision(sessionId);
  } catch (err) {
    if (err instanceof IdAnalyzerNotFoundError) throw new DiditSessionNotFoundError(sessionId);
    throw err;
  }
}

/** Once a record is settled we no longer need the ID pictures, so ask ID Analyzer to delete them. Never blocks the result. */
export async function forgetSettledCheck(record) {
  if (!isIdAnalyzerSession(record?.diditSessionId) || !["verified", "rejected"].includes(record.status)) return;
  await deleteIdAnalyzerSession(record.diditSessionId).catch((e) => { if (!(e instanceof IdAnalyzerNotFoundError)) console.error("ID Analyzer: could not delete a finished check:", e.message); });
}
