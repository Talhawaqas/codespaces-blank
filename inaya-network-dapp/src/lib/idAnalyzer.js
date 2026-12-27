// src/lib/idAnalyzer.js
//
// Server-only client for ID Analyzer's hosted check (DocuPass 3), the fallback used only when Didit has no credits left.
// Off unless IDANALYZER_FALLBACK=1 and both IDANALYZER_API_KEY and IDANALYZER_PROFILE_ID are set.
//
// From developer.idanalyzer.com (read 27 Dec 2026):
//   - POST /docupass { version: 3, mode: 0, profile, customData } -> { reference, url, ... }. Mode 0 = document + face.
//     Credits are taken when the link is CREATED (2 for mode 0), so links are reused and creation is rate limited.
//   - GET /docupass/{reference} -> { decision, completedAt, transactionId, customData, mode, ... }
//   - GET /transaction/{id} -> { decision: accept | review | reject, data: { documentNumber: [{ value }] }, warning: [...] }
//   - Webhook: X-IDA-Signature "v1=<hex>" = HMAC-SHA256(secret, timestamp + "." + rawBody), X-IDA-Timestamp.
// The error returned when credits run out isn't documented, so every failure to create a link counts as "unavailable".

import { createHmac, timingSafeEqual } from "node:crypto";

export const IDA_PREFIX = "ida:";
const MAX_WEBHOOK_AGE_SECONDS = 300;
const TIMEOUT_MS = 12000;
const base = () => (process.env.IDANALYZER_REGION === "eu" ? "https://api2-eu.idanalyzer.com" : "https://api2.idanalyzer.com");

export const idAnalyzerEnabled = () => process.env.IDANALYZER_FALLBACK === "1" && Boolean(process.env.IDANALYZER_API_KEY && process.env.IDANALYZER_PROFILE_ID);
export const isIdAnalyzerSession = (sessionId) => typeof sessionId === "string" && sessionId.startsWith(IDA_PREFIX);

export class IdAnalyzerNotFoundError extends Error {
  constructor() { super("ID Analyzer has no record of this check (HTTP 404)."); this.name = "IdAnalyzerNotFoundError"; }
}

async function api(method, path, body) {
  const key = process.env.IDANALYZER_API_KEY;
  if (!key) throw new Error("Missing required env var: IDANALYZER_API_KEY");
  const res = await fetch(base() + path, { method, headers: { "X-API-KEY": key, "Content-Type": "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS), ...(body ? { body: JSON.stringify(body) } : {}) });
  if (res.status === 404) throw new IdAnalyzerNotFoundError();
  const json = await res.json().catch(() => null);
  // Status and short code only: a raw body from a call that carried a credential is never surfaced.
  if (!res.ok || !json || json.success === false || json.error) throw new Error(`ID Analyzer ${method} failed (HTTP ${res.status}, ${String(json?.error?.code || "no code").slice(0, 40)}).`);
  return json;
}

/** Same shape as createDiditSession()'s result. The id carries a prefix so later calls know which provider to ask. */
export async function createIdAnalyzerSession({ vendorData }) {
  const r = await api("POST", "/docupass", { version: 3, mode: 0, profile: process.env.IDANALYZER_PROFILE_ID, customData: String(vendorData) });
  if (!r.reference || !/^https:\/\//.test(r.url || "")) throw new Error("ID Analyzer returned no link.");
  return { sessionId: IDA_PREFIX + r.reference, url: r.url, status: "Not Started" };
}

const field = (data, key) => { const f = data?.[key]; const v = Array.isArray(f) ? f[0]?.value : f?.value ?? f; return typeof v === "string" || typeof v === "number" ? String(v).trim() : ""; };

/** Turns an ID Analyzer answer into the shape of a Didit decision, so the referral rules stay in one place. */
export function toDecision(link, tx) {
  const out = { provider: "idanalyzer", session_id: IDA_PREFIX + link.reference, vendor_data: link.customData || null, id_verifications: [] };
  const verdict = String((tx || link).decision || "").toLowerCase();
  if (!tx && !link.completedAt) return { ...out, status: "In Progress" };
  if (verdict === "reject") {
    const expired = JSON.stringify((tx || link).warning || "").includes("DOCUPASS_EXPIRED");
    return { ...out, status: expired ? "Expired" : "Declined" };
  }
  // Approved only from the finished check itself, never from the link alone, and only for document + face.
  if (verdict !== "accept" || !tx || (link.mode != null && Number(link.mode) !== 0)) return { ...out, status: "In Review" };
  const d = tx.data || {};
  return { ...out, status: "Approved", id_verifications: [{
    status: "Approved", document_number: field(d, "documentNumber") || null, personal_number: field(d, "personalNumber") || null,
    issuing_state: iso3(field(d, "countryIso2") || field(d, "nationalityIso2")) || null, full_name: field(d, "fullName") || null,
  }] };
}

export async function getIdAnalyzerDecision(sessionId) {
  const reference = sessionId.slice(IDA_PREFIX.length);
  const link = await api("GET", `/docupass/${encodeURIComponent(reference)}`);
  const tx = link.transactionId ? await api("GET", `/transaction/${encodeURIComponent(link.transactionId)}`) : null;
  return toDecision({ ...link, reference }, tx);
}

/** Removes the link and, with it, the ID pictures ID Analyzer holds. Their default is to keep them for years. */
export async function deleteIdAnalyzerSession(sessionId) {
  await api("DELETE", `/docupass/${encodeURIComponent(sessionId.slice(IDA_PREFIX.length))}`);
}

/** Call with the raw body, before any parsing. Fails closed. */
export function verifyIdAnalyzerWebhook({ rawBody, headers, now = Date.now() }) {
  const secret = process.env.IDANALYZER_WEBHOOK_SECRET;
  if (!secret) return { valid: false, reason: "no secret set" };
  const timestamp = headers.get("x-ida-timestamp") || "";
  if (!/^\d{10,13}$/.test(timestamp)) return { valid: false, reason: "bad timestamp" };
  const seconds = timestamp.length === 13 ? Number(timestamp) / 1000 : Number(timestamp);
  if (Math.abs(now / 1000 - seconds) > MAX_WEBHOOK_AGE_SECONDS) return { valid: false, reason: "too old" };
  const given = /^v1=([a-f0-9]{64})$/i.exec(headers.get("x-ida-signature") || "")?.[1];
  if (!given) return { valid: false, reason: "bad signature format" };
  const want = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`, "utf8").digest();
  return timingSafeEqual(want, Buffer.from(given, "hex")) ? { valid: true } : { valid: false, reason: "signature mismatch" };
}

// Didit names a country with three letters, ID Analyzer with two. The same document has to give the same answer from both.
const ISO = "AFAFG AXALA ALALB DZDZA ASASM ADAND AOAGO AIAIA AQATA AGATG ARARG AMARM AWABW AUAUS ATAUT AZAZE BSBHS BHBHR BDBGD BBBRB BYBLR BEBEL BZBLZ BJBEN BMBMU BTBTN BOBOL BQBES BABIH BWBWA BRBRA BNBRN BGBGR BFBFA BIBDI CVCPV KHKHM CMCMR CACAN KYCYM CFCAF TDTCD CLCHL CNCHN COCOL KMCOM CGCOG CDCOD CKCOK CRCRI CICIV HRHRV CUCUB CWCUW CYCYP CZCZE DKDNK DJDJI DMDMA DODOM ECECU EGEGY SVSLV GQGNQ ERERI EEEST SZSWZ ETETH FKFLK FOFRO FJFJI FIFIN FRFRA GFGUF PFPYF GAGAB GMGMB GEGEO DEDEU GHGHA GIGIB GRGRC GLGRL GDGRD GPGLP GUGUM GTGTM GGGGY GNGIN GWGNB GYGUY HTHTI VAVAT HNHND HKHKG HUHUN ISISL ININD IDIDN IRIRN IQIRQ IEIRL IMIMN ILISR ITITA JMJAM JPJPN JEJEY JOJOR KZKAZ KEKEN KIKIR KPPRK KRKOR KWKWT KGKGZ LALAO LVLVA LBLBN LSLSO LRLBR LYLBY LILIE LTLTU LULUX MOMAC MGMDG MWMWI MYMYS MVMDV MLMLI MTMLT MHMHL MQMTQ MRMRT MUMUS YTMYT MXMEX FMFSM MDMDA MCMCO MNMNG MEMNE MSMSR MAMAR MZMOZ MMMMR NANAM NRNRU NPNPL NLNLD NCNCL NZNZL NINIC NENER NGNGA NUNIU NFNFK MKMKD MPMNP NONOR OMOMN PKPAK PWPLW PSPSE PAPAN PGPNG PYPRY PEPER PHPHL PLPOL PTPRT PRPRI QAQAT REREU ROROU RURUS RWRWA BLBLM SHSHN KNKNA LCLCA MFMAF PMSPM VCVCT WSWSM SMSMR STSTP SASAU SNSEN RSSRB SCSYC SLSLE SGSGP SXSXM SKSVK SISVN SBSLB SOSOM ZAZAF SSSSD ESESP LKLKA SDSDN SRSUR SESWE CHCHE SYSYR TWTWN TJTJK TZTZA THTHA TLTLS TGTGO TKTKL TOTON TTTTO TNTUN TRTUR TMTKM TCTCA TVTUV UGUGA UAUKR AEARE GBGBR USUSA UYURY UZUZB VUVUT VEVEN VNVNM VGVGB VIVIR WFWLF EHESH YEYEM ZMZMB ZWZWE XKXKX";
const ISO3 = new Map(ISO.split(" ").map((x) => [x.slice(0, 2), x.slice(2)]));
export const iso3 = (code) => { const c = String(code || "").trim().toUpperCase(); return c.length === 2 ? ISO3.get(c) || c : c; };
