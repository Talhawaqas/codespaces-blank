// src/lib/code/private/server.js -- Inaya Code private mode, server side.
//
// This server is a locked-box office: it knows who may fetch or add boxes, how big they are and when they moved. It never
// has a key, and no function here can open a box. It must never be given one: requests that carry anything shaped like a
// private key, a keyring or an invite secret are refused (refuseSecrets), and errors never echo a request body.
//
// No new MongoDB collections:
//   orgs.code.vault = { v, vaultId, epoch, rev, createdAt, createdBy, recovery, members[], invites[], repos[], trash[], usedBytes }
//   orgs.code.plan / orgs.code.orders   paid storage (plans.js)
//   repos[].share = the project's own key part. It opens nothing without the company key, which we never have. Deleting a
//   project destroys it, so copies of the files left anywhere can't be opened. trash[] = files still to be removed.
//   The dApp version (spaces.js) runs this same file over its own records
//   api_keys rows of kind "code" with private: true hold access tokens (tokenHash = "code:" + SHA-256, a form no
//   Business OS API key lookup can match, and present on every row because that field has a unique index). Expiry, revocation, package and membership are checked on every request.
//
// Bucket layout: pcode/<vaultId>/<repoId>/o/<objectId>/<part>   encrypted parts
//                pcode/<vaultId>/<repoId>/o/<objectId>.json      { size, parts, done, alias? }
//                pcode/<vaultId>/<repoId>/l/<alias>              which object holds that big file
//                pcode/<vaultId>/<repoId>/m/<gen>-<rand>.json    { gen, manifest (encrypted), objects }
import { createHash, randomBytes } from "node:crypto";
import { planActions, planLimit, planView } from "./plans.js";

export const TOKEN_DAYS = [7, 30, 90];
export const TOKENS_PER_MEMBER = 10;
export const MAX_REPOS = Number(process.env.INAYA_CODE_MAX_REPOS) || 50;
export const MAX_OBJECT_BYTES = (Number(process.env.INAYA_CODE_MAX_FILE_GB) || 5) * 1024 ** 3;
const DEFAULT_LIMIT = () => (Number(process.env.INAYA_CODE_DEFAULT_LIMIT_GB) || 20) * 1024 ** 3;
const PART = 8 * 1024 * 1024; const PART_MAX = PART + 16 + 37;
const INVITE_DAYS = 7; const ORPHAN_MS = 2 * 86400_000; const MANIFEST_MAX = 1_500_000; const PACKS_MAX = 400;

export class Refused extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
const no = (status, message, code) => { throw new Refused(status, message, code); };
const hash = (t) => createHash("sha256").update(t).digest("hex");
const isManager = (m) => m?.role === "owner" || m?.role === "admin";
const id32 = (v, what = "project") => (/^[0-9a-f]{32}$/.test(String(v || "")) ? String(v) : no(400, `Unknown ${what}.`));
const text = (v, max, what) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : no(400, `${what} is missing or too long.`));
const PUB = /^[\w-]{87}$/; // an uncompressed P-256 public key; private keys and keyrings are longer or JSON
const TAG = /^\d{1,6}\.[\w-]{43}$/; const SEALED = /^[\w-]{87}\.[\w-]{40,20000}$/; const BOX = /^\d{1,6}\.[\w-]{30,}$/;
function entry(e, epoch) {
  if (!e || !PUB.test(e.pub || "") || !TAG.test(e.tag || "") || !SEALED.test(e.sealed || "")) no(400, "The key details are not valid.");
  if (Number(e.tag.split(".")[0]) !== epoch) no(409, "The company key was changed meanwhile. Reload and try again.", "CONFLICT");
  return { pub: e.pub, tag: e.tag, sealed: e.sealed };
}
/** Last line of defence against a bug on the device: a request that carries a secret is refused before anything is stored. */
export function refuseSecrets(body) {
  const s = JSON.stringify(body);
  if (/"(priv|privateKey|ring|keys|secret|password|identity|passkey)"\s*:/.test(s) || /INAYAKEY1:/.test(s)) no(400, "This request contained private key material and was refused.", "SECRET_REFUSED");
}

async function defaultDeps() {
  const [{ getOrgCollections, toObjectId }, { openStore }, { logOrgActivity }] = await Promise.all([import("../../orgs.js"), import("./store.js"), import("../../org-activity-log.js")]); const { sales } = await import("./sales.js");
  const { orgs, orgMembers, apiKeys } = await getOrgCollections();
  return { orgs, orgMembers, apiKeys, toObjectId, store: await openStore(), sales: sales("business"), now: () => new Date(), log: (e) => logOrgActivity(e).catch((err) => console.error("inaya-code audit failed:", err.message)) };
}

/**
 * Bearer token -> { orgId, membership, email, scope } or null. The caller still checks package, licence and access scope.
 */
export async function tokenAuth(raw, deps) {
  if (!/^inc_[\w-]{43}$/.test(String(raw || ""))) return null;
  const d = deps || (await defaultDeps());
  const k = await d.apiKeys.findOne({ kind: "code", private: true, tokenHash: `code:${hash(raw)}`, revokedAt: null, expiresAt: { $gt: d.now().toISOString() } });
  if (!k) return null;
  const m = await d.orgMembers.findOne({ _id: d.toObjectId(k.memberId), orgId: k.orgId, status: "active" });
  if (!m || m.identityFrozenAt) return null;
  return { orgId: String(k.orgId), membership: m, email: m.email, scope: k.scope, tokenId: String(k._id) };
}

const TOKEN_ACTIONS = new Set(["status", "head", "commit", "repo.create", "obj.start", "obj.put", "obj.finish", "obj.info", "obj.get"]);
const WRITE_ACTIONS = new Set(["commit", "repo.create", "obj.start", "obj.put", "obj.finish"]);

/** auth = { orgId, membership, email, scope? (tokens only) }. Returns the answer, or throws Refused. */
export async function handlePrivate(auth, body, deps) {
  const d = deps || (await defaultDeps());
  if (!d.store) return body.action === "status" ? { configured: false } : no(503, "Inaya Code is not available yet.", "CODE_NOT_CONFIGURED");
  const fn = Object.hasOwn(actions, body.action) ? actions[body.action] : no(400, "Unknown action.");
  if (auth.scope && !TOKEN_ACTIONS.has(body.action)) no(403, "Sign in on the website for this.");
  if (auth.scope === "read" && WRITE_ACTIONS.has(body.action)) no(403, "This access code can only read.", "READ_ONLY");
  refuseSecrets(body);
  const { membership: m, email, orgId } = auth; const _id = d.toObjectId(orgId); const me = String(m._id);
  let vault = await d.orgs.findOne({ _id }, { projection: { "code.vault": 1, "code.plan": 1, "code.orders": 1, name: 1 } }); const company = String(vault?.name || "").slice(0, 80); const paid = { plan: vault?.code?.plan || null, orders: vault?.code?.orders || [] }; vault = vault?.code?.vault || null;
  if (!vault && !["status", "setup"].includes(body.action)) no(409, "Switch on Inaya Code first.", "CODE_NOT_ENABLED");
  const c = {
    d, body, me, email, orgId, _id, vault, member: m, manager: isManager(m), now: d.now().toISOString(),
    company, paid, no, limit: planLimit(paid.plan, d.now()) || d.freeLimit || DEFAULT_LIMIT(), root: vault && `pcode/${vault.vaultId}`,
    needManager: () => c.manager || no(403, "Only the owner or an admin can do this."),
    /** Changes the vault only if nobody else changed it since it was read. */
    async change(update, extra = {}) {
      const r = await d.orgs.updateOne({ _id, "code.vault.rev": vault.rev, ...extra }, { ...update, $inc: { "code.vault.rev": 1, ...(update.$inc || {}) } });
      if (!r.matchedCount) no(409, "Someone else changed this at the same time. Try again.", "CONFLICT");
    },
    log: (action, metadata = {}, recordType = "inaya_code") => d.log({ orgId, recordType, recordId: orgId, actorEmail: email, action, newState: "done", metadata }),
    repo(write) {
      const r = vault.repos.find((x) => x.id === id32(body.repoId)) || no(404, "Project not found.");
      if (write && r.archived) no(403, "This project is archived, so it can only be read.", "ARCHIVED");
      return r;
    },
  };
  return fn(c);
}

const json = async (store, key) => { const t = await store.get(key); return t ? JSON.parse(t) : null; };

const actions = {
  ...planActions,
  async status(c) {
    const { vault: v, d } = c;
    if (!v) return { configured: true, enabled: false, canManage: c.manager, memberId: c.me };
    const mine = v.members.find((x) => x.memberId === c.me);
    const out = {
      configured: true, enabled: true, canManage: c.manager, memberId: c.me, email: c.email, company: c.company, vaultId: v.vaultId, epoch: v.epoch, enabledAt: v.createdAt,
      me: mine ? { pub: mine.pub, sealed: mine.sealed } : null, maxRepos: MAX_REPOS, storage: { usedBytes: v.usedBytes || 0, limitBytes: c.limit }, ...planView(c),
      repos: v.repos.map(({ id, meta, share, gen, archived, savedAt, createdAt }) => ({ id, meta, share, gen, archived: !!archived, savedAt: savedAt || null, createdAt })),
    };
    if (c.manager) {
      const live = await d.orgMembers.find({ orgId: c._id, status: "active" }, { projection: { email: 1, role: 1, identityFrozenAt: 1 } }).limit(500).toArray();
      const ok = new Set(live.filter((x) => !x.identityFrozenAt).map((x) => String(x._id)));
      out.people = live.map((x) => ({ memberId: String(x._id), email: x.email, state: v.members.some((y) => y.memberId === String(x._id)) ? "joined" : v.invites.some((i) => i.memberId === String(x._id) && i.expiresAt > c.now) ? "invited" : "none" }));
      out.leavers = v.members.filter((x) => !ok.has(x.memberId)).length; // the company key should be changed
    }
    return out;
  },

  async setup(c) {
    c.needManager(); if (c.vault) no(409, "Inaya Code is already switched on.", "ALREADY_ON");
    const vaultId = id32(c.body.vaultId, "key");
    const vault = { v: 1, vaultId, epoch: 0, rev: 1, createdAt: c.now, createdBy: c.email, recovery: entry(c.body.recovery, 0), members: [{ memberId: c.me, addedAt: c.now, ...entry(c.body.me, 0) }], invites: [], repos: [], trash: [], usedBytes: 0 };
    const r = await c.d.orgs.updateOne({ _id: c._id, "code.vault": { $exists: false } }, { $set: { "code.vault": vault } });
    if (!r.matchedCount) no(409, "Inaya Code is already switched on.", "ALREADY_ON");
    await c.log("code.private.enabled"); return { enabled: true };
  },

  /* ---- people ---- */
  async invite(c) {
    c.needManager(); if (Number(c.body.epoch) !== c.vault.epoch) no(409, "The company key was changed meanwhile. Reload and try again.", "CONFLICT");
    let _id; try { _id = c.d.toObjectId(c.body.memberId); } catch { no(400, "Unknown person."); }
    const p = (await c.d.orgMembers.findOne({ _id, orgId: c._id, status: "active" })) || no(404, "This person is not in your company.");
    const inviteId = randomBytes(12).toString("hex"); const expiresAt = new Date(+c.d.now() + INVITE_DAYS * 86400_000).toISOString();
    const invites = [...c.vault.invites.filter((i) => i.memberId !== String(p._id) && i.expiresAt > c.now), { id: inviteId, memberId: String(p._id), sealed: text(c.body.sealed, 20000, "The invite"), by: c.email, expiresAt }];
    await c.change({ $set: { "code.vault.invites": invites } });
    await c.log("code.private.invited", { memberId: String(p._id) }); return { inviteId, expiresAt };
  },
  async "invite.open"(c) {
    const i = c.vault.invites.find((x) => x.id === c.body.inviteId && x.expiresAt > c.now) || no(404, "This invite was used, has expired or was replaced. Ask your admin for a new one.", "INVITE_GONE");
    if (i.memberId !== c.me) no(403, "This invite is for someone else. Sign in with the account it was sent to.", "NOT_YOURS");
    return { sealed: i.sealed, memberId: c.me };
  },
  async "invite.accept"(c) {
    await actions["invite.open"](c); const e = entry(c.body.me, c.vault.epoch);
    await c.change({ $set: { "code.vault.members": [...c.vault.members.filter((x) => x.memberId !== c.me), { memberId: c.me, addedAt: c.now, ...e }], "code.vault.invites": c.vault.invites.filter((x) => x.id !== c.body.inviteId) } });
    await c.log("code.private.joined", { memberId: c.me }); return { joined: true };
  },
  async "recovery.get"(c) { c.needManager(); return { vaultId: c.vault.vaultId, memberId: c.me, recovery: { pub: c.vault.recovery.pub, sealed: c.vault.recovery.sealed } }; },
  async rejoin(c) {
    c.needManager(); if (Number(c.body.epoch) !== c.vault.epoch) no(409, "The company key was changed meanwhile. Try again.", "CONFLICT");
    const e = entry(c.body.me, c.vault.epoch);
    await c.change({ $set: { "code.vault.members": [...c.vault.members.filter((x) => x.memberId !== c.me), { memberId: c.me, addedAt: c.now, ...e }] } });
    await c.log("code.private.recovered", { memberId: c.me }); return { joined: true };
  },
  async "rotate.get"(c) {
    c.needManager(); const live = await c.d.orgMembers.find({ orgId: c._id, status: "active" }, { projection: { identityFrozenAt: 1 } }).toArray();
    const ok = new Set(live.filter((x) => !x.identityFrozenAt).map((x) => String(x._id)));
    return { rev: c.vault.rev, epoch: c.vault.epoch, recovery: { pub: c.vault.recovery.pub, tag: c.vault.recovery.tag }, members: c.vault.members.filter((x) => ok.has(x.memberId)).map(({ memberId, pub, tag }) => ({ memberId, pub, tag })) };
  },
  async rotate(c) {
    c.needManager(); if (Number(c.body.rev) !== c.vault.rev) no(409, "Someone else changed this at the same time. Try again.", "CONFLICT");
    const epoch = c.vault.epoch + 1; const known = new Map(c.vault.members.map((x) => [x.memberId, x])); const list = Array.isArray(c.body.members) ? c.body.members : [];
    if (!list.some((x) => x.memberId === c.me)) no(400, "You would lose access yourself. Reload and try again.");
    const members = list.map((x) => { const was = known.get(x.memberId); if (!was || was.pub !== x.pub) no(400, "The key details are not valid."); return { memberId: x.memberId, addedAt: was.addedAt, ...entry(x, epoch) }; });
    const recovery = entry(c.body.recovery, epoch); if (recovery.pub !== c.vault.recovery.pub) no(400, "The recovery key can't be replaced here.");
    await c.change({ $set: { "code.vault.members": members, "code.vault.recovery": recovery, "code.vault.epoch": epoch, "code.vault.invites": [] } });
    await c.log("code.private.key_changed", { epoch }); return { epoch };
  },

  /* ---- projects (names arrive encrypted) ---- */
  async "repo.create"(c) {
    c.needManager(); const id = id32(c.body.repoId); const meta = text(c.body.meta, 6000, "The project record"); if (!BOX.test(meta)) no(400, "The project record is not encrypted."); const share = /^[\w-]{43}$/.test(c.body.share || "") ? c.body.share : no(400, "The key details are not valid.");
    if (c.vault.repos.length >= MAX_REPOS) no(409, `Your company has reached the limit of ${MAX_REPOS} projects.`, "CODE_REPO_LIMIT");
    if (c.vault.repos.some((r) => r.id === id) || (c.vault.trash || []).some((r) => r.id === id)) no(409, "Try again.");
    await c.change({ $push: { "code.vault.repos": { id, meta, share, gen: 0, head: null, archived: false, createdAt: c.now } } });
    await c.log("code.private.project_created", { project: id }); return { id };
  },
  async "repo.archive"(c) {
    c.needManager(); const r = c.repo(); const archived = c.body.archived !== false;
    await c.d.orgs.updateOne({ _id: c._id, "code.vault.repos.id": r.id }, { $set: { "code.vault.repos.$.archived": archived } });
    await c.log(archived ? "code.private.project_archived" : "code.private.project_restored", { project: r.id }); return { archived };
  },
  /** Deleting for good. First the project's key part goes (from this moment no copy can be opened), then the files. If the files
   *  can't all be removed now, the project stays in trash[] and the daily clean-up tries again until nothing is left. */
  async "repo.delete"(c) {
    c.needManager(); const r = c.repo(); if (c.body.confirm !== r.id) no(400, "Confirm which project to delete.");
    await c.change({ $pull: { "code.vault.repos": { id: r.id } }, $push: { "code.vault.trash": { id: r.id, at: c.now } } });
    await c.log("code.private.project_deleted", { project: r.id });
    const cleaned = await emptyTrash(c, { id: r.id, at: c.now }).catch((e) => { console.error("inaya-code delete will be retried:", e.message); return false; });
    return { deleted: true, cleaned };
  },
  async head(c) {
    const r = c.repo(); if (!r.gen) return { gen: 0 };
    const h = (await json(c.d.store, r.head)) || no(502, "The project's record can't be read right now. Try again shortly."); return { gen: r.gen, manifest: h.manifest };
  },
  async commit(c) {
    const r = c.repo(true); const { store } = c.d; const manifest = text(c.body.manifest, MANIFEST_MAX, "The project record"); if (!BOX.test(manifest)) no(400, "The project record is not encrypted.");
    const objects = Array.isArray(c.body.objects) && c.body.objects.length <= PACKS_MAX ? c.body.objects.map((o) => id32(o, "upload")) : no(400, "Too many pieces.");
    if (Number(c.body.expectGen) !== r.gen) no(409, "Someone else saved first.", "CONFLICT");
    const prev = r.gen ? await json(store, r.head) : null; const had = new Set([...(prev?.objects || []), ...(r.prev ? (await json(store, r.prev))?.objects || [] : [])]);
    for (const o of objects.filter((x) => !had.has(x))) if (!(await json(store, `${c.root}/${r.id}/o/${o}.json`))?.done) no(409, "An upload is missing. Send your changes again.", "UPLOAD_MISSING");
    const gen = r.gen + 1; const key = `${c.root}/${r.id}/m/${gen}-${randomBytes(8).toString("hex")}.json`;
    await store.put(key, JSON.stringify({ gen, manifest, objects }));
    const u = await c.d.orgs.updateOne({ _id: c._id, "code.vault.repos": { $elemMatch: { id: r.id, gen: r.gen, archived: { $ne: true } } } }, { $set: { "code.vault.repos.$.gen": gen, "code.vault.repos.$.head": key, "code.vault.repos.$.prev": r.head, "code.vault.repos.$.savedAt": c.now } });
    if (!u.matchedCount) { await store.remove([key]); no(409, "Someone else saved first.", "CONFLICT"); }
    // Two saved versions are kept. Anything only an older one needed is removed.
    if (r.prev) { const keep = new Set([...objects, ...(prev?.objects || [])]); await dropObjects(c, r.id, [...had].filter((o) => !keep.has(o))).then(() => store.remove([r.prev])).catch((e) => console.error("inaya-code cleanup failed:", e.message)); }
    await c.log("code.private.saved", { project: r.id, gen }); return { gen };
  },

  /* ---- encrypted objects ---- */
  async "obj.start"(c) {
    const r = c.repo(true); const size = Number(c.body.size); const parts = Number(c.body.parts);
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_OBJECT_BYTES + 1e6) no(413, `One upload can be at most ${Math.round(MAX_OBJECT_BYTES / 1024 ** 3)} GB.`, "TOO_BIG");
    if (!Number.isSafeInteger(parts) || parts < 1 || parts > Math.ceil(size / PART) + 1) no(400, "The upload details are not valid.");
    if ((c.vault.usedBytes || 0) + size > c.limit) no(507, "Your company's code storage is full. You can still read your code.", "STORAGE_FULL");
    await c.d.meter?.({ orgId: c.orgId, bytes: size, limit: c.limit }); // public sign-up: caps what can be started in a day
    const id = randomBytes(16).toString("hex"); await c.d.store.put(`${c.root}/${r.id}/o/${id}.json`, JSON.stringify({ size, parts, done: false, by: c.me })); return { id };
  },
  async "obj.put"(c) {
    const o = await object(c, c.repo(true)); if (o.done || o.by !== c.me) no(409, "This upload is already finished.");
    return { links: await links(c, o, (k, i) => c.d.store.signPut(k, partBytes(o, i))) };
  },
  async "obj.finish"(c) {
    const r = c.repo(true); const o = await object(c, r); if (o.by !== c.me) no(403, "This upload was started by someone else."); if (o.done) return { id: o.id };
    const files = await c.d.store.list(`${o.dir}/`); const bytes = files.reduce((n, f) => n + f.size, 0);
    if (files.length !== o.parts || bytes !== o.size || files.some((f) => f.size > PART_MAX)) no(422, "The upload did not finish. Try again.", "UPLOAD_MISSING");
    const alias = c.body.alias === undefined ? null : /^[0-9a-f]{64}$/.test(c.body.alias) ? c.body.alias : no(400, "The upload details are not valid.");
    if (alias) { const at = `${c.root}/${r.id}/l/${alias}`; const had = await c.d.store.get(at); if (had) { await c.d.store.remove([...files.map((f) => f.key), `${o.dir}.json`]); return { id: had }; } }
    const u = await c.d.orgs.updateOne({ _id: c._id, $expr: { $lte: [{ $add: [{ $ifNull: ["$code.vault.usedBytes", 0] }, bytes] }, c.limit] } }, { $inc: { "code.vault.usedBytes": bytes } });
    if (!u.matchedCount) { await c.d.store.remove([...files.map((f) => f.key), `${o.dir}.json`]); no(507, "Your company's code storage is full. You can still read your code.", "STORAGE_FULL"); }
    await c.d.store.put(`${o.dir}.json`, JSON.stringify({ size: o.size, parts: o.parts, done: true, by: o.by, ...(alias ? { alias } : {}) }));
    if (alias) await c.d.store.put(`${c.root}/${r.id}/l/${alias}`, o.id);
    return { id: o.id };
  },
  async "obj.info"(c) {
    const r = c.repo();
    if (c.body.alias !== undefined) { if (!/^[0-9a-f]{64}$/.test(c.body.alias)) no(400, "Unknown file."); c.body.id = (await c.d.store.get(`${c.root}/${r.id}/l/${c.body.alias}`)) || no(404, "This big file is not stored here.", "NOT_FOUND"); }
    const o = await object(c, r); if (!o.done) no(404, "This upload never finished.", "NOT_FOUND"); return { id: o.id, parts: o.parts, size: o.size };
  },
  async "obj.get"(c) { const o = await object(c, c.repo()); if (!o.done) no(404, "This upload never finished.", "NOT_FOUND"); return { links: await links(c, o, (k) => c.d.store.signGet(k)) }; },

  /* ---- access codes for the app and the command line ---- */
  async "token.create"(c) {
    if (!c.vault.members.some((x) => x.memberId === c.me)) no(409, "Join your company's Inaya Code first.");
    const scope = ["read", "write"].includes(c.body.scope) ? c.body.scope : no(400, "Choose read, or read and write."); const days = Number(c.body.days); if (!TOKEN_DAYS.includes(days)) no(400, "Choose 7, 30 or 90 days.");
    const active = await c.d.apiKeys.countDocuments({ orgId: c._id, kind: "code", private: true, memberId: c.me, revokedAt: null, expiresAt: { $gt: c.now } });
    if (active >= TOKENS_PER_MEMBER) no(409, `You already have ${TOKENS_PER_MEMBER} active access codes. Remove one first.`, "CODE_TOKEN_LIMIT");
    const token = `inc_${randomBytes(32).toString("base64url")}`; const expiresAt = new Date(+c.d.now() + days * 86400_000).toISOString();
    const label = String(c.body.label || "My computer").replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 60) || "My computer";
    // engineRevokedAt is set so the engine sweep (service.js) never picks these rows up.
    const { insertedId } = await c.d.apiKeys.insertOne({ orgId: c._id, kind: "code", private: true, tokenHash: `code:${hash(token)}`, label, scope, createdByEmail: c.email, memberId: c.me, createdAt: c.now, expiresAt, revokedAt: null, engineRevokedAt: "private" });
    await c.log("code.token.created", { scope, days }, "inaya_code_token"); return { token, tokenId: String(insertedId), expiresAt };
  },
  async "token.list"(c) {
    const rows = await c.d.apiKeys.find({ orgId: c._id, kind: "code", private: true, memberId: c.me }).sort({ createdAt: -1 }).limit(50).toArray();
    return { tokens: rows.map((k) => ({ tokenId: String(k._id), label: k.label, scope: k.scope, createdAt: k.createdAt, expiresAt: k.expiresAt, revokedAt: k.revokedAt })) };
  },
  async "token.revoke"(c) {
    let _id; try { _id = c.d.toObjectId(c.body.tokenId); } catch { no(400, "Unknown access code."); }
    const r = await c.d.apiKeys.updateOne({ _id, orgId: c._id, kind: "code", private: true, revokedAt: null, ...(c.manager ? {} : { memberId: c.me }) }, { $set: { revokedAt: c.now, revokedReason: "revoked by user" } });
    if (!r.matchedCount) no(404, "Access code not found, or already removed."); await c.log("code.token.revoked", {}, "inaya_code_token"); return { revoked: true };
  },
};

async function object(c, r) {
  const id = id32(c.body.id, "upload"); const dir = `${c.root}/${r.id}/o/${id}`;
  return { ...((await json(c.d.store, `${dir}.json`)) || no(404, "Upload not found.", "NOT_FOUND")), id, dir };
}
async function links(c, o, sign) {
  const from = Number(c.body.from); const count = Number(c.body.count);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(count) || from < 0 || count < 1 || count > 50 || from + count > o.parts) no(400, "No parts in that range.");
  return Promise.all(Array.from({ length: count }, (_, k) => sign(`${o.dir}/${from + k}`, from + k)));
}
/** The exact size of one encrypted part (part 0 carries a 37-byte header), so a link can't be used to upload more. */
function partBytes(o, i) { return i < o.parts - 1 ? PART + 16 + (i ? 0 : 37) : o.size - (o.parts - 1) * (PART + 16) - (i ? 37 : 0); }
/** Removes every file of a deleted project, checks that none is left, and only then forgets it. Safe to repeat. */
async function emptyTrash({ d, root, _id }, { id: repoId, at: since }) {
  const at = `${root}/${repoId}/`; const files = await d.store.list(at); const counted = new Set();
  for (const f of files.filter((x) => /\/o\/[0-9a-f]{32}\.json$/.test(x.key))) { const o = await json(d.store, f.key).catch(() => null); if (o?.done) counted.add(f.key.slice(0, -5)); }
  // Parts go before records: if this stops half way, the record of what was counted is still there for the next try.
  const parts = files.filter((f) => /\/o\/[0-9a-f]{32}\/\d+$/.test(f.key)); const freed = parts.filter((f) => counted.has(f.key.replace(/\/\d+$/, ""))).reduce((n, f) => n + f.size, 0);
  if (parts.length) { await d.store.remove(parts.map((f) => f.key)); if (freed) await d.orgs.updateOne({ _id }, { $inc: { "code.vault.usedBytes": -freed } }); }
  const rest = files.filter((f) => !parts.includes(f)).map((f) => f.key); if (rest.length) await d.store.remove(rest);
  if ((await d.store.list(at)).length) return false;
  // An upload link handed out just before the deletion works for one more hour, so the project is looked at again after that.
  if (+d.now() - +new Date(since) > 2 * 3600_000) await d.orgs.updateOne({ _id }, { $pull: { "code.vault.trash": { id: repoId } } });
  return true;
}
async function dropObjects({ d, root, _id }, repoId, ids) {
  let freed = 0; const keys = [];
  for (const o of ids) { const files = await d.store.list(`${root}/${repoId}/o/${o}/`); freed += files.reduce((n, f) => n + f.size, 0); keys.push(...files.map((f) => f.key), `${root}/${repoId}/o/${o}.json`); }
  if (keys.length) { await d.store.remove(keys); await d.orgs.updateOne({ _id }, { $inc: { "code.vault.usedBytes": -freed } }); }
}

/** Removes uploads that were never used: started or finished more than two days ago and in neither saved version. */
export async function sweepPrivate(deps) {
  const d = deps || (await defaultDeps()); if (!d.store) return { skipped: "not configured" }; let removed = 0;
  for (const org of await d.orgs.find({ "code.vault.vaultId": { $exists: true } }, { projection: { "code.vault": 1 } }).limit(500).toArray()) {
    const v = org.code.vault; const root = `pcode/${v.vaultId}`;
    for (const t of v.trash || []) if (await emptyTrash({ d, root, _id: org._id }, t).catch((e) => { console.error("inaya-code delete still waiting:", e.message); return false; })) removed++;
    for (const r of v.repos) {
      const files = await d.store.list(`${root}/${r.id}/`); const old = Date.now() - ORPHAN_MS; const used = new Set();
      for (const k of [r.head, r.prev]) if (k) for (const o of (await json(d.store, k))?.objects || []) used.add(o);
      for (const f of files.filter((x) => /\/l\/[0-9a-f]{64}$/.test(x.key))) used.add(await d.store.get(f.key));
      const records = files.map((f) => ({ f, m: f.key.match(/\/o\/([0-9a-f]{32})\.json$/) })).filter((x) => x.m && x.f.at < old && !used.has(x.m[1]));
      const done = []; const open = [];
      for (const { m } of records) ((await json(d.store, `${root}/${r.id}/o/${m[1]}.json`))?.done ? done : open).push(m[1]);
      if (done.length) await dropObjects({ d, root, _id: org._id }, r.id, done);
      for (const o of open) await d.store.remove([...files.filter((f) => f.key.startsWith(`${root}/${r.id}/o/${o}/`)).map((f) => f.key), `${root}/${r.id}/o/${o}.json`]);
      removed += done.length + open.length;
    }
  }
  return { removed };
}
