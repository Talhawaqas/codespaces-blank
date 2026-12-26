// src/lib/ownEmail.js -- a company's messages to its customers and suppliers, sent from its own address through its own mailbox.
//
// The company enters its mail provider's outgoing server and an app password. We store that encrypted with the other connection
// secrets (workflowCredentials) and never show it again. It works only after a code, sent through that mailbox to that very
// address, was typed in: that proves both that sending works and that the address is theirs. No free relay: every message leaves
// through the company's own account, under its provider's limits.
//
// If the mailbox refuses a message, it goes out from our address as before, so nothing is lost. If we can't know whether the
// mailbox took it, it is NOT sent again: twice is worse than a clear "not confirmed".
import dns from "node:dns/promises";
import net from "node:net";
import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import nodemailer from "nodemailer";
import { getOrgCollections, toObjectId } from "./orgs.js";
import { canManageOrg } from "./orgGates.js";
import { logOrgActivity } from "./org-activity-log.js";
import { encryptIntegrationSecret, decryptIntegrationSecret, isIntegrationCryptoConfigured } from "./integrationCrypto.js";
import { isPrivateAddress } from "./workflows/http.js";

const KIND = "own_email"; const PORTS = [465, 587]; const REST = 10 * 60_000; const CODE_LIFE = 30 * 60_000; const TRIES = 5; const PER_HOUR = 10;
const MAIL = /^[^\s@<>",;:\\()[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i; const HOST = /^(?=.{4,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const bad = (error, status = 400) => ({ error, status }); const oid = toObjectId; const now = () => new Date().toISOString();
const name = (v) => String(v || "").replace(/[\r\n"<>\\]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
const codeHash = (id, code) => createHmac("sha256", process.env.INTEGRATION_ENCRYPTION_KEY).update(`own-email:${id}:${code}`).digest("hex");
const localTest = () => process.env.NODE_ENV === "test" && process.env.OWN_EMAIL_TEST_PORT; // a mail server of the test itself
const store = async () => (await getOrgCollections()).workflowCredentials;
const row = async (orgId, status = "ACTIVE") => (await store()).findOne({ orgId: oid(orgId), provider: KIND, status, ...(status === "PENDING" ? { "check.until": { $gt: now() } } : {}) });
const view = (d) => (d ? { on: d.status === "ACTIVE", address: d.own.address, name: d.own.name, host: d.own.host, port: d.own.port, user: d.own.user, problem: d.own.problem || null, lastSentAt: d.lastUsedAt || null } : { on: false });
const log = (orgId, id, actorEmail, action, metadata) => logOrgActivity({ orgId, recordType: "OWN_EMAIL", recordId: id, actorEmail, action, previousState: null, newState: null, metadata }).catch(() => {});

/** Opens the mailbox's server: only a public address, always encrypted, and the certificate must belong to the name entered. */
async function connect(own, pass) {
  const seen = { began: false }; const watch = (_, text) => { if (/^DATA\b/.test(String(text))) seen.began = true; }; const logger = Object.fromEntries(["trace", "debug", "info", "warn", "error", "fatal"].map((k) => [k, watch])); // keeps and prints nothing: this talk contains the password
  let host = own.host, port = own.port, tls = { servername: own.host, minVersion: "TLSv1.2" };
  if (localTest()) { host = "127.0.0.1"; port = Number(process.env.OWN_EMAIL_TEST_PORT); tls = { rejectUnauthorized: false }; }
  else { const list = await dns.lookup(own.host, { all: true }).catch(() => []); if (!list.length) throw Object.assign(new Error("unknown host"), { code: "EDNS" }); if (list.some((a) => isPrivateAddress(a.address))) throw Object.assign(new Error("private host"), { code: "EPRIVATE" }); host = (list.find((a) => a.family === 4) || list[0]).address; }
  const t = nodemailer.createTransport({ logger, transactionLog: true, host, port, secure: own.port === 465 && !localTest(), requireTLS: true, tls, auth: { user: own.user, pass }, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15_000, disableFileAccess: true, disableUrlAccess: true });
  return { get began() { return seen.began; }, sendMail: (m) => t.sendMail(m), close: () => t.close() };
}
/** A reason a person can act on. Never the server's own text: it could repeat the user name or worse. */
export function why(e) {
  if (e?.code === "EAUTH") return "Your mail provider refused the user name or password. Most providers need an app password here, not your normal one.";
  if (e?.code === "EDNS") return "This mail server doesn't exist. Check the name."; if (e?.code === "EPRIVATE") return "This server isn't on the public internet.";
  if (e?.code === "ETLS" || /certificate|altname/i.test(e?.message || "")) return "The mail server has no valid encryption for this name.";
  if (["ETIMEDOUT", "ESOCKET", "ECONNECTION", "ECONNREFUSED", "ECONNRESET"].includes(e?.code)) return "The mail server didn't answer. Check the name and the port.";
  return e?.responseCode ? `Your mail provider refused the message (code ${Number(e.responseCode)}). Its sending limit may be reached, or this mailbox may not send from this address.` : "The message couldn't be sent through your mailbox.";
}
/** True if the server may have taken the message although we got no answer: the message itself had started to leave. The library's own
 *  error can't tell (a line that breaks there reads like "couldn't connect"), so connect() watches the conversation for it. */
const unsure = (t, e) => !!t?.began && !e?.responseCode;

export async function getOwnEmail({ orgId, membership }) { if (!canManageOrg(membership)) return bad("Only an owner or admin can see this.", 403); const [a, p] = [await row(orgId), await row(orgId, "PENDING")]; return { ownEmail: { ...view(a), waiting: p?.own.address || null } }; }

/** Step 1: tries the mailbox by sending a code to its own address. The address that works today stays on until the new one is confirmed. */
export async function setOwnEmail({ orgId, membership, actorEmail, input = {} }) {
  if (!canManageOrg(membership)) return bad("Only an owner or admin can change this.", 403);
  const { requirePlanFeature } = await import("./planGates.js"); const g = await requirePlanFeature(orgId, "ownEmailAddress"); if (g) return bad(g.error, 403);
  if (!isIntegrationCryptoConfigured()) return bad("Passwords can't be stored safely on this server yet.", 503);
  const own = { address: String(input.address || "").trim().toLowerCase(), name: name(input.name), host: String(input.host || "").trim().toLowerCase(), port: Number(input.port) || 587, user: String(input.user || input.address || "").trim().slice(0, 254) }; const pass = String(input.password || "");
  if (own.address.length > 254 || !MAIL.test(own.address)) return bad("Enter the full email address to send from."); if (!own.name) return bad("Enter the name people should see."); if (!HOST.test(own.host) || net.isIP(own.host)) return bad("Enter the name of the outgoing mail server, for example smtp.gmail.com."); if (!PORTS.includes(own.port)) return bad("Use port 587 or 465."); if (/[\r\n]/.test(own.user) || !pass || pass.length > 500 || /[\r\n]/.test(pass)) return bad("Enter the user name and the app password.");
  const c = await store(); const since = new Date(Date.now() - 3600_000).toISOString(); if ((await c.countDocuments({ orgId: oid(orgId), provider: KIND, createdAt: { $gt: since } })) >= PER_HOUR) return bad("Too many tries. Wait an hour and try again.", 429);
  const code = String(randomInt(1e6)).padStart(6, "0"); const doc = { orgId: oid(orgId), provider: KIND, label: "Own sender address", scope: { allowedHosts: [own.host] }, secretEncrypted: encryptIntegrationSecret(pass), createdBy: actorEmail, createdAt: now(), expiresAt: null, status: "TRYING", usageCount: 0, lastUsedAt: null, own };
  const id = (await c.insertOne(doc)).insertedId; const drop = () => c.updateOne({ _id: id }, { $set: { status: "REVOKED", revokedAt: now() }, $unset: { secretEncrypted: "" } });
  let t; try { t = await connect(own, pass); await t.sendMail({ from: { name: own.name, address: own.address }, to: own.address, subject: `Your code: ${code}`, text: `Type this code in Inaya to send your company's emails from this address:\n\n${code}\n\nIt works for 30 minutes. If you didn't ask for this, change the password of this mailbox: someone has it.` }); } catch (e) { await drop(); return bad(why(e)); } finally { t?.close(); }
  await c.updateMany({ orgId: oid(orgId), provider: KIND, status: "PENDING" }, { $set: { status: "REVOKED", revokedAt: now() }, $unset: { secretEncrypted: "" } });
  await c.updateOne({ _id: id }, { $set: { status: "PENDING", check: { hash: codeHash(id, code), until: new Date(Date.now() + CODE_LIFE).toISOString(), tries: 0 } } }); await log(orgId, id, actorEmail, "OWN_EMAIL_TRIED", { address: own.address, host: own.host });
  return getOwnEmail({ orgId, membership });
}
/** Step 2: the code from the mailbox. */
export async function confirmOwnEmail({ orgId, membership, actorEmail, code }) {
  if (!canManageOrg(membership)) return bad("Only an owner or admin can change this.", 403); const c = await store();
  const d = await c.findOneAndUpdate({ orgId: oid(orgId), provider: KIND, status: "PENDING", "check.tries": { $lt: TRIES }, "check.until": { $gt: now() } }, { $inc: { "check.tries": 1 } }, { returnDocument: "after" }); if (!d) return bad("This code ran out. Start again.", 410);
  const a = Buffer.from(codeHash(d._id, String(code || "").trim())), b = Buffer.from(d.check.hash); if (!timingSafeEqual(a, b)) return bad("That code isn't right.");
  await c.updateMany({ orgId: oid(orgId), provider: KIND, _id: { $ne: d._id }, status: { $ne: "REVOKED" } }, { $set: { status: "REVOKED", revokedAt: now() }, $unset: { secretEncrypted: "" } }); await c.updateOne({ _id: d._id }, { $set: { status: "ACTIVE" }, $unset: { check: "" } });
  await log(orgId, d._id, actorEmail, "OWN_EMAIL_ON", { address: d.own.address }); return getOwnEmail({ orgId, membership });
}
export async function removeOwnEmail({ orgId, membership, actorEmail }) {
  if (!canManageOrg(membership)) return bad("Only an owner or admin can change this.", 403); const d = await row(orgId); await (await store()).updateMany({ orgId: oid(orgId), provider: KIND, status: { $ne: "REVOKED" } }, { $set: { status: "REVOKED", revokedAt: now() }, $unset: { secretEncrypted: "" } });
  if (d) await log(orgId, d._id, actorEmail, "OWN_EMAIL_OFF", { address: d.own.address }); return { ownEmail: { on: false, waiting: null } };
}

/** Sends through the company's mailbox. null: no own address, or it refused, so the caller sends from ours. */
export async function sendOwn(orgId, { to, subject, html, text, headers = {}, replyTo, attachments, idempotencyKey }) {
  let c, d; try { c = await store(); d = await c.findOne({ orgId: oid(orgId), provider: KIND, status: "ACTIVE" }); } catch { return null; }
  if (!d || (d.own.problemAt && Date.now() - Date.parse(d.own.problemAt) < REST)) return null; // it failed a moment ago: don't let every message wait for it
  const { requirePlanFeature } = await import("./planGates.js"); if (await requirePlanFeature(orgId, "ownEmailAddress")) return null;
  const key = idempotencyKey ? createHash("sha256").update(String(idempotencyKey)).digest("hex").slice(0, 32) : null; let t;
  if (key) { const r = await c.updateOne({ _id: d._id, "sends.k": { $ne: key } }, { $push: { sends: { $each: [{ k: key, s: 0 }], $slice: -500 } } }); if (!r.modifiedCount) { const x = (await c.findOne({ _id: d._id }, { projection: { sends: 1 } }))?.sends?.find((y) => y.k === key); return x?.s ? { sent: true, id: null, own: true } : { sent: false, reason: "network_error" }; } }
  const { "Message-ID": given, ...rest } = headers || {};
  try {
    t = await connect(d.own, decryptIntegrationSecret(d.secretEncrypted));
    const r = await t.sendMail({ from: { name: d.own.name, address: d.own.address }, to, subject, html, text, headers: rest, ...(given || key ? { messageId: given || `<${key}@${d.own.address.split("@")[1]}>` } : {}), ...(replyTo ? { replyTo } : {}), attachments: (attachments || []).map((a) => ({ filename: a.filename, content: Buffer.from(a.content, "base64"), contentType: a.contentType || a.content_type })) });
    await c.updateOne({ _id: d._id }, { $set: { lastUsedAt: now(), ...(key ? { "sends.$[x].s": 1 } : {}) }, $inc: { usageCount: 1 }, $unset: { "own.problem": "", "own.problemAt": "" } }, key ? { arrayFilters: [{ "x.k": key }] } : {}).catch(() => {}); return { sent: true, id: typeof r?.messageId === "string" ? r.messageId : null, own: true };
  } catch (e) {
    const lost = unsure(t, e); const one = e?.code === "EENVELOPE" && /RCPT/i.test(e.command || ""); // one wrong recipient says nothing about the mailbox
    if (!one) await c.updateOne({ _id: d._id }, { $set: { "own.problem": why(e), "own.problemAt": now() } }).catch(() => {}); console.error("own email failed:", e?.code || "unknown", e?.responseCode || "");
    if (lost) return { sent: false, reason: "network_error" }; if (key) await c.updateOne({ _id: d._id }, { $pull: { sends: { k: key } } }).catch(() => {}); return null;
  } finally { t?.close(); }
}
