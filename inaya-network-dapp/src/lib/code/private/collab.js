// src/lib/code/private/collab.js -- working together, server side: who may open which project, protected branches, reviews and issues.
// Like the rest of the service it can't read anything. Titles, texts, names, labels and code arrive encrypted. What it sees: random
// numbers, states, who, when, who is asked, and the signed sentences of statements.js.
//
// Switch: INAYA_CODE_REVIEWS=on (needs INAYA_CODE_SIGNING=on). Turning it off hides the screens. Branches that are protected stay protected.
// No new collections. Rows in _meta:
//   codeBranch:<branchId>   { kind: "codeBranch", orgId, repoId, id, gen, name, sealed, policy, move, approvals }     a protected branch
//   kind "codeItem"         { orgId, repoId, id, n, type: "review" | "issue", state, rev, by, assignees, sealed, review?, decisions, objects }
//   kind "codeNote"         { orgId, repoId, item, id, by, at, sealed, objects }
//   codeCount:<repoId>      the running number per project;  codeRoom:<orgId>  how much text a company has stored
// repos[].people = { <memberId>: "read" | "write" } (missing = everybody writes);  repos[].guards = ids of its protected branches
import { signingOn } from "./trustServer.js";
import { checksFor, jobFiles } from "./runServer.js";
import { openRunnerRow } from "./runnerProof.js";
import { clean, fits, hashOf, readIt } from "./statements.js";
import { finishLater } from "../../finishLater.js";

export const reviewsOn = () => signingOn() && process.env.INAYA_CODE_REVIEWS === "on";
const SEALED_MAX = 90_000; const MAX_ITEMS = 5000; const MAX_NOTES = 1000; const MAX_GUARDS = 10; const MAX_FILES = 10;
const HEX32 = /^[0-9a-f]{32}$/; const BOX = /^\d{1,6}\.[\w-]{30,}$/; const ALIAS = /^[0-9a-f]{64}$/;
const OPEN = { review: ["draft", "open"], issue: ["open"] }; const STATES = { review: ["draft", "open", "closed"], issue: ["open", "closed"] };

export const isManager = (m) => m?.role === "owner" || m?.role === "admin";
/** What this member may do in a project: "write", "read" or null (it doesn't exist for them). */
export const accessOf = (r, member) => (isManager(member) || !r.people ? "write" : r.people[String(member._id)] || null);

const on = (c) => (reviewsOn() && c.d.items) || c.no(404, "Reviews and issues are not switched on.", "OFF");
const id32 = (c, v, what) => (HEX32.test(String(v || "")) ? String(v) : c.no(400, `Unknown ${what}.`));
const sealed = (c, v, max = SEALED_MAX) => (typeof v === "string" && v.length <= max && BOX.test(v) ? v : c.no(400, "The text is missing, too long or not encrypted."));
const ref = (r) => ({ kind: "codeBranch", _id: { $in: (r.guards || []).map((g) => `codeBranch:${g}`) } });
/** The protected branches of a project, for everybody who reads it. */
export async function branchesOf(c, r) { if (!r.guards?.length) return undefined; const l = await c.d.items.find(ref(r)).limit(MAX_GUARDS).toArray(); if (l.length !== r.guards.length) c.no(502, "The project's protected branches can't be read right now. Try again shortly."); return l.map(({ id, gen, name, sealed: s, policy, move, approvals }) => ({ id, gen, name, sealed: s, policy, move, approvals: approvals || [] })); }
/** A device that doesn't know about protected branches must not save: it would show the wrong main version. */
export function guardsKnown(c, r) { if (!r.guards?.length) return; const g = c.body.guards; if (!Array.isArray(g)) c.no(409, "This project has protected branches. Update the Inaya Code app to save here.", "UPDATE_APP"); if ([...g].sort().join() !== [...r.guards].sort().join()) c.no(409, "Someone changed the protected branches. Try again.", "CONFLICT"); }

/** Signing keys as the managers signed them: memberId -> { pub, manager }. */
export function keysOf(c) {
  const t = c.vault.trust || c.no(409, "Open Inaya Code as the owner or an admin first, so the signing keys are set up.", "NO_TRUST"); const boss = new Map(JSON.parse(t.chain.at(-1).body).list); const out = new Map();
  for (const [id, pub, left] of JSON.parse(t.people.body).list) if (!left) out.set(id, { pub, manager: boss.get(id) === pub }); return out;
}
async function said(c, kind, s, r) { const o = (await readIt(kind, s, { vaultId: c.vault.vaultId, repoId: r.id })) || c.no(400, "The signature is not valid.", "BAD_SIGNATURE"); return o; }
/** ...and it is from the person who is signed in, with the key the managers have on their list. */
export async function saidByMe(c, kind, s, r, keys) { const o = await said(c, kind, s, r); const k = keys.get(c.me); if (o.by !== c.me || k?.pub !== s.by) c.no(403, "Your signing key isn't confirmed yet. Ask the owner or an admin to open Inaya Code and confirm it.", "KEY_NOT_CONFIRMED"); if (Math.abs(+new Date(o.at) - +c.d.now()) > 15 * 60_000) c.no(400, "The clock on this device is wrong. Set it and try again.", "CLOCK"); return o; }
const branch = async (c, r, id) => ((r.guards || []).includes(id) && (await c.d.items.findOne({ _id: `codeBranch:${id}`, kind: "codeBranch" }))) || c.no(404, "This branch is not protected.", "NOT_FOUND");
const setGuards = (c, r, op) => c.change(op, { "code.vault.repos.id": r.id });

/** Room for encrypted text, per company, so nobody can fill the database. */
async function room(c, bytes) {
  const _id = `codeRoom:${c.orgId}`; const max = (c.d.textLimit || 50e6) - Math.max(bytes, 0); await c.d.items.updateOne({ _id }, { $setOnInsert: { kind: "codeRoom", orgId: c._id, bytes: 0 } }, { upsert: true });
  const u = await c.d.items.updateOne({ _id, ...(bytes > 0 ? { bytes: { $lte: max } } : {}) }, { $inc: { bytes } }); if (!u.matchedCount) c.no(507, "The space for reviews and issues is full. Remove old ones, or contact us.", "TEXT_FULL");
}
async function files(c, r, list) { if (list === undefined) return []; if (!Array.isArray(list) || list.length > MAX_FILES) c.no(400, `Add at most ${MAX_FILES} files.`); for (const id of list) { id32(c, id, "file"); const o = await c.d.store.get(`${c.root}/${r.id}/o/${id}.json`); if (!o || !JSON.parse(o).done) c.no(409, "A file didn't arrive. Add it again.", "UPLOAD_MISSING"); } return list; }
const item = async (c, r, id = c.body.id) => (await c.d.items.findOne({ kind: "codeItem", repoId: r.id, id: id32(c, id, "item") })) || c.no(404, "This is no longer there.", "NOT_FOUND");
const view = ({ id, n, type, state, rev, by, assignees, sealed: s, review, decisions, notes, createdAt, updatedAt }) => ({ id, n, type, state, rev, by, assignees, sealed: s, ...(review ? { review, decisions: decisions || [] } : {}), notes: notes || 0, createdAt, updatedAt });
async function people(c, r, list) { if (!Array.isArray(list) || list.length > 20) c.no(400, "Choose at most 20 people."); const known = new Set(c.vault.members.map((m) => m.memberId)); const live = new Map((await c.d.orgMembers.find({ orgId: c._id, status: "active" }).limit(500).toArray()).map((m) => [String(m._id), m])); for (const m of list) if (!known.has(m) || !live.has(m) || !accessOf(r, live.get(m))) c.no(400, "Someone on the list can't open this project.", "NO_ACCESS"); return [...new Set(list)]; }
const tell = (c, to, what) => { const l = [...new Set(to)].filter((x) => x && x !== c.me); if (l.length) finishLater(Promise.resolve(c.d.tell?.({ orgId: c.orgId, memberIds: l, what })).catch(() => {})); };
async function save(c, it, set, extra = {}) { const u = await c.d.items.updateOne({ _id: it._id, rev: it.rev }, { $set: { ...set, updatedAt: c.now }, $inc: { rev: 1 }, ...extra }); if (!u.matchedCount) c.no(409, "Someone changed this at the same time. Try again.", "CONFLICT"); return { rev: it.rev + 1 }; }
/** If the branch already moved for this review but we stopped before noting it, note it now. */
async function settle(c, r, it) { if (it.type !== "review" || it.state === "merged" || !(r.guards || []).includes(it.review.branchId)) return it; const b = await c.d.items.findOne({ _id: `codeBranch:${it.review.branchId}`, kind: "codeBranch" }); const m = b && JSON.parse(b.move.body); if (m?.review !== it.id) return it; const set = { state: "merged", merged: { gen: m.gen, by: m.by, at: m.at } }; await c.d.items.updateOne({ _id: it._id, rev: it.rev }, { $set: { ...set, updatedAt: c.now }, $inc: { rev: 1 } }); return { ...it, ...set, rev: it.rev + 1 }; }

/** Who approved this exact step, by the rules of the branch. Used before a move; the devices check the same again. */
export async function approvers(c, r, it, step, policy, keys) {
  const live = new Map((await c.d.orgMembers.find({ orgId: c._id, status: "active" }).limit(500).toArray()).filter((m) => !m.identityFrozenAt).map((m) => [String(m._id), m])); const good = new Map(); let blocked = null; const wrote = new Set([it.by, ...(it.review.authors || [])]);
  for (const s of it.decisions || []) { const o = await readIt("approval", s, { vaultId: c.vault.vaultId, repoId: r.id }); if (!o || !fits(o, step, c.now) || wrote.has(o.by)) continue; const k = keys.get(o.by), m = live.get(o.by); if (!m || k?.pub !== s.by || accessOf(r, m) !== "write" || (policy.who === "managers" && !(k.manager && isManager(m)))) continue; if (o.ok) good.set(o.by, s); else { good.delete(o.by); blocked = o.by; } }
  return { good, blocked };
}

export const collabActions = {
  /** Who may open this project. null = everybody in Inaya Code. Managers always can. */
  async "repo.people"(c) {
    c.needManager(); const r = c.repo(); const p = c.body.people; const set = {}; if (p !== null && !r.people) c.needLevel("team");
    if (p !== null) { if (!p || typeof p !== "object" || Array.isArray(p) || Object.keys(p).length > 500) c.no(400, "The list is not valid."); const known = new Set(c.vault.members.map((m) => m.memberId)); for (const [id, a] of Object.entries(p)) { if (!known.has(id) || !["read", "write"].includes(a)) c.no(400, "Someone on the list isn't in Inaya Code.", "NO_ACCESS"); set[id] = a; } }
    await setGuards(c, r, p === null ? { $unset: { "code.vault.repos.$.people": "" } } : { $set: { "code.vault.repos.$.people": set } }); await c.log("code.private.project_access", { project: r.id, people: p === null ? "everyone" : Object.keys(set).length }); return { people: p === null ? null : set };
  },

  /* ---- protected branches ---- */
  async "branch.protect"(c) {
    on(c); c.needManager(); c.needLevel("team"); const r = c.repo(true); const keys = keysOf(c); const { policy, move } = c.body; const p = await saidByMe(c, "policy", policy, r, keys); const m = await saidByMe(c, "move", move, r, keys);
    if (!keys.get(c.me).manager) c.no(403, "Your signing key isn't on the managers' list yet.", "KEY_NOT_CONFIRMED"); if ((r.guards || []).length >= MAX_GUARDS) c.no(409, `A project can have ${MAX_GUARDS} protected branches.`); if ((r.guards || []).includes(p.branchId)) c.no(409, "This branch is already protected.", "CONFLICT");
    if (p.v !== 1 || p.prev !== "" || p.off || m.branchId !== p.branchId || m.gen !== 1 || m.v !== 1 || m.from !== "" || m.to !== p.tip || m.prev !== "" || m.review || m.emergency) c.no(400, "The signature is not valid.", "BAD_SIGNATURE");
    for (const b of (await branchesOf(c, r)) || []) if (JSON.parse(b.policy.body).name === p.name) c.no(409, "This branch is already protected.", "CONFLICT");
    if (Number(c.body.gen) !== r.gen) c.no(409, "Someone saved meanwhile. Try again.", "CONFLICT"); const _id = `codeBranch:${p.branchId}`; const row = { kind: "codeBranch", orgId: c._id, repoId: r.id, id: p.branchId, gen: 1, name: sealed(c, c.body.name, 2000), sealed: sealed(c, c.body.sealed, 2000), policy: clean(policy), move: clean(move), approvals: [], createdAt: c.now };
    if (await c.d.items.findOne({ _id })) c.no(409, "Try again.", "CONFLICT"); await c.d.items.insertOne({ _id, ...row }); try { await setGuards(c, r, { $push: { "code.vault.repos.$.guards": p.branchId } }); } catch (e) { await c.d.items.deleteOne({ _id }); throw e; }
    await c.log("code.private.branch_protected", { project: r.id, branch: p.branchId, need: p.need }); return { id: p.branchId };
  },
  /** The last rules of a branch, also after its protection ended: the proof that a manager ended it. */
  async "branch.get"(c) { const r = c.repo(); const b = (await c.d.items.findOne({ _id: `codeBranch:${id32(c, c.body.id, "branch")}`, repoId: r.id })) || c.no(404, "This branch is not protected.", "NOT_FOUND"); return { policy: b.policy }; },
  async "branch.policy"(c) {
    c.needManager(); const r = c.repo(true); const keys = keysOf(c); const p = await saidByMe(c, "policy", c.body.policy, r, keys); if (!keys.get(c.me).manager) c.no(403, "Your signing key isn't on the managers' list yet.", "KEY_NOT_CONFIRMED"); const b = await branch(c, r, p.branchId); const was = JSON.parse(b.policy.body);
    if (p.v !== was.v + 1 || p.prev !== (await hashOf(b.policy)) || p.name !== was.name || p.tip !== JSON.parse(b.move.body).to) c.no(409, "Someone changed this at the same time. Try again.", "CONFLICT");
    if (p.off) { await setGuards(c, r, { $pull: { "code.vault.repos.$.guards": p.branchId } }); await c.d.items.updateOne({ _id: b._id }, { $set: { kind: "codeBranchOff", policy: clean(c.body.policy), offAt: c.now } }); }
    else { const u = await c.d.items.updateOne({ _id: b._id, kind: "codeBranch", gen: b.gen, "policy.sig": b.policy.sig }, { $set: { policy: clean(c.body.policy) } }); if (!u.matchedCount) c.no(409, "Someone changed this at the same time. Try again.", "CONFLICT"); }
    await c.log(p.off ? "code.private.branch_unprotected" : "code.private.branch_rules", { project: r.id, branch: p.branchId, need: p.need, v: p.v }); return { v: p.v };
  },
  /** The only way a protected branch goes forward. */
  async "branch.move"(c) {
    const r = c.repo(true); const keys = keysOf(c); const m = await saidByMe(c, "move", c.body.move, r, keys); const b = await branch(c, r, m.branchId); const p = JSON.parse(b.policy.body); const last = JSON.parse(b.move.body);
    if (m.gen !== b.gen + 1 || m.from !== last.to || m.prev !== (await hashOf(b.move)) || m.v !== p.v) c.no(409, "The branch moved meanwhile. Update the review and ask again.", "CONFLICT"); if (m.to === m.from) c.no(400, "There is nothing to merge.");
    const it = await item(c, r, m.review); if (it.type !== "review" || it.review.branchId !== m.branchId) c.no(400, "This review is for another branch."); if (it.state !== "open") c.no(409, it.state === "draft" ? "This review is still a draft." : "This review is closed.", "NOT_OPEN"); if (it.review.to !== m.to || it.review.from !== m.from) c.no(409, "The review was changed. Look at it again.", "CONFLICT");
    const { good, blocked } = await approvers(c, r, it, m, p, keys); let reason = null;
    if (m.emergency) { if (c.member.role !== "owner" || !p.emergency) c.no(403, "Only the owner can do this, and only if the branch rules allow it."); reason = sealed(c, c.body.reason, 6000); }
    else {
      if (blocked) c.no(403, "Someone asked for changes. They need to look again first.", "CHANGES_REQUESTED"); if (good.size < p.need) c.no(403, `This needs ${p.need} approval${p.need === 1 ? "" : "s"} of exactly this version. It has ${good.size}.`, "NEEDS_APPROVAL");
      const passed = new Set(); for (const x of p.checks.length ? await checksFor(c, r, m.to) : []) { const o = await readIt("check", x.result, { vaultId: c.vault.vaultId, repoId: r.id }); const k = await openRunnerRow(c, r, x.runner); if (o?.ok && o.commit === m.to && k?.kind === "build" && k.sign === x.result.by && k.id === o.runner) passed.add(o.check); } if (p.checks.some((x) => !passed.has(x))) c.no(403, "A required check hasn't passed for this version.", "NEEDS_CHECK");
    }
    const u = await c.d.items.updateOne({ _id: b._id, kind: "codeBranch", gen: b.gen, "policy.sig": b.policy.sig, "move.sig": b.move.sig }, { $set: { gen: m.gen, sealed: sealed(c, c.body.sealed, 2000), move: clean(c.body.move), approvals: [...good.values()].map(clean), ...(reason ? { reason } : {}), movedAt: c.now } }); if (!u.matchedCount) c.no(409, "The branch moved meanwhile. Update the review and ask again.", "CONFLICT");
    await c.d.items.updateOne({ _id: it._id }, { $set: { state: "merged", merged: { gen: m.gen, by: c.me, at: c.now, ...(m.emergency ? { emergency: true } : {}) }, updatedAt: c.now }, $inc: { rev: 1 } }); await c.log(m.emergency ? "code.private.branch_emergency" : "code.private.branch_merged", { project: r.id, branch: b.id, gen: m.gen, review: it.n, approvals: good.size }); tell(c, [it.by, ...(m.emergency ? [...keys].filter(([, k]) => k.manager).map(([id]) => id) : [])], m.emergency ? "emergency" : "merged"); return { gen: m.gen };
  },

  /* ---- reviews and issues ---- */
  async "item.list"(c) {
    on(c); const r = c.repo(); const type = c.body.type === "issue" ? "issue" : "review"; const before = Number(c.body.before) || Infinity; const q = { kind: "codeItem", repoId: r.id, type, ...(before < Infinity ? { n: { $lt: before } } : {}), ...(c.body.open ? { state: { $in: OPEN[type] } } : {}) };
    const l = await c.d.items.find(q).sort({ n: -1 }).limit(100).toArray(); return { items: await Promise.all(l.map(async (x) => view(x.type === "review" && x.state !== "closed" && x.state !== "merged" ? await settle(c, r, x) : x))), more: l.length === 100 };
  },
  async "item.get"(c) { on(c); const r = c.repo(); const it = await settle(c, r, await item(c, r)); const notes = await c.d.items.find({ kind: "codeNote", item: it.id }).sort({ at: 1 }).limit(MAX_NOTES).toArray(); return { item: { ...view(it), ...(it.merged ? { merged: it.merged } : {}), checks: it.type === "review" ? await checksFor(c, r, it.review.to) : [] }, notes: notes.map(({ id, by, at, sealed: s, objects, editedAt, gone }) => ({ id, by, at, ...(gone ? { gone: true } : { sealed: s, objects: objects || [] }), ...(editedAt ? { editedAt } : {}) })) }; },
  async "item.create"(c) {
    on(c); c.needLevel("team"); const r = c.repo(true); const id = id32(c, c.body.id, "item"); const type = STATES[c.body.type] ? c.body.type : c.no(400, "Unknown item."); const s = sealed(c, c.body.sealed); const review = type === "review" ? await result(c, r, c.body.review) : undefined; const assignees = await people(c, r, c.body.assignees || []); const objects = await files(c, r, c.body.objects);
    if ((await c.d.items.countDocuments({ kind: "codeItem", repoId: r.id })) >= MAX_ITEMS) c.no(409, `A project can hold ${MAX_ITEMS} reviews and issues.`); if (await c.d.items.findOne({ kind: "codeItem", id })) c.no(409, "Try again.", "CONFLICT"); await room(c, s.length + 500);
    await c.d.items.updateOne({ _id: `codeCount:${r.id}` }, { $setOnInsert: { kind: "codeCount", orgId: c._id, repoId: r.id, n: 0 } }, { upsert: true }); const x = await c.d.items.findOneAndUpdate({ _id: `codeCount:${r.id}` }, { $inc: { n: 1 } }, { returnDocument: "after" }); const n = (x?.value || x).n;
    await c.d.items.insertOne({ kind: "codeItem", orgId: c._id, repoId: r.id, id, n, type, state: c.body.draft && type === "review" ? "draft" : "open", rev: 1, by: c.me, assignees, sealed: s, objects, ...(review ? { review: { ...review, authors: [c.me] }, decisions: [] } : {}), notes: 0, createdAt: c.now, updatedAt: c.now });
    await c.log(`code.private.${type}_opened`, { project: r.id, n }); tell(c, assignees, type); return { id, n };
  },
  /** Text, people and state. Whoever wrote it, or a manager; in issues everybody who may write. */
  async "item.edit"(c) {
    on(c); const r = c.repo(true); const it = await item(c, r); if (it.type === "review" && it.by !== c.me && !c.manager) c.no(403, "Only the person who opened it, or an admin, can change this."); if (it.state === "merged") c.no(409, "This review is already merged.", "NOT_OPEN"); if (Number(c.body.rev) !== it.rev) c.no(409, "Someone changed this at the same time. Look again.", "CONFLICT"); const set = {};
    if (c.body.sealed !== undefined) { set.sealed = sealed(c, c.body.sealed); if (set.sealed.length > it.sealed.length) await room(c, set.sealed.length - it.sealed.length); } if (c.body.assignees !== undefined) set.assignees = await people(c, r, c.body.assignees); if (c.body.state !== undefined) { if (!STATES[it.type].includes(c.body.state)) c.no(400, "Unknown state."); set.state = c.body.state; } if (!Object.keys(set).length) c.no(400, "Nothing to change.");
    const out = await save(c, it, set); if (set.state && set.state !== it.state) await c.log(`code.private.${it.type}_${set.state}`, { project: r.id, n: it.n }); if (set.assignees) tell(c, set.assignees.filter((x) => !it.assignees.includes(x)), it.type); return out;
  },
  /** A new version of what is to be merged. Earlier approvals stop counting by themselves: they name the old version. */
  async "review.result"(c) { on(c); const r = c.repo(true); const it = await item(c, r); if (it.type !== "review" || !OPEN.review.includes(it.state)) c.no(409, "This review is closed.", "NOT_OPEN"); if (Number(c.body.rev) !== it.rev) c.no(409, "Someone changed this at the same time. Look again.", "CONFLICT"); const review = await result(c, r, c.body.review); if (review.branchId !== it.review.branchId) c.no(400, "This review is for another branch."); const out = await save(c, it, { review: { ...review, authors: [...new Set([...(it.review.authors || []), c.me])].slice(-50) }, ...(c.body.sealed !== undefined ? { sealed: sealed(c, c.body.sealed) } : {}) }); tell(c, it.assignees, "review_changed"); return out; },
  async "review.decide"(c) {
    on(c); const r = c.repo(true); const it = await item(c, r); const keys = keysOf(c); const o = await saidByMe(c, "approval", c.body.approval, r, keys); if (it.type !== "review" || it.state !== "open") c.no(409, it.state === "draft" ? "This review is still a draft." : "This review is closed.", "NOT_OPEN");
    if (it.by === c.me || (it.review.authors || []).includes(c.me)) c.no(403, "You can't approve your own change. Someone else needs to look at it.", "OWN_CHANGE"); if (o.review !== it.id || o.branchId !== it.review.branchId || o.to !== it.review.to || o.from !== it.review.from || o.v !== it.review.v || o.prev !== it.review.prev) c.no(409, "The review was changed. Look at it again.", "CONFLICT"); if (+new Date(o.until) - +c.d.now() > 15 * 86400_000) c.no(400, "The signature is not valid.", "BAD_SIGNATURE");
    const out = await save(c, it, { decisions: [...(it.decisions || []).filter((s) => JSON.parse(s.body).by !== c.me), clean(c.body.approval)].slice(-60) }); await c.log(o.ok ? "code.private.review_approved" : "code.private.review_changes", { project: r.id, n: it.n }); tell(c, [it.by], o.ok ? "approved" : "changes"); return out;
  },
  async "note.add"(c) {
    on(c); const r = c.repo(); const it = await item(c, r, c.body.item); const id = id32(c, c.body.id, "comment"); const s = sealed(c, c.body.sealed); const objects = await files(c, r, c.body.objects); if (objects.length && accessOf(r, c.member) !== "write") c.no(403, "You can only read this project.", "READ_ONLY"); if ((it.notes || 0) >= MAX_NOTES) c.no(409, "This has too many comments. Open a new one.");
    if (await c.d.items.findOne({ kind: "codeNote", id })) return { id }; const to = await people(c, r, c.body.mentions || []); await room(c, s.length + 300); await c.d.items.insertOne({ kind: "codeNote", orgId: c._id, repoId: r.id, item: it.id, id, by: c.me, at: c.now, sealed: s, objects }); await c.d.items.updateOne({ _id: it._id }, { $inc: { notes: 1 }, $set: { updatedAt: c.now } }); tell(c, to, "mention"); if (it.by !== c.me && !to.includes(it.by)) tell(c, [it.by], "comment"); return { id, at: c.now };
  },
  async "note.edit"(c) { on(c); const { x, r } = await note(c); if (x.by !== c.me) c.no(403, "Only the person who wrote it can change it."); const s = sealed(c, c.body.sealed); if (s.length > x.sealed.length) await room(c, s.length - x.sealed.length); await c.d.items.updateOne({ _id: x._id }, { $set: { sealed: s, editedAt: c.now } }); return { id: x.id, repo: r.id }; },
  async "note.remove"(c) { on(c); const { x, r } = await note(c); if (x.by !== c.me && !c.manager) c.no(403, "Only the person who wrote it, or an admin, can remove it."); await c.d.items.updateOne({ _id: x._id }, { $set: { gone: true, sealed: "", objects: [], editedAt: c.now } }); await room(c, -x.sealed.length); await c.log("code.private.comment_removed", { project: r.id }); return { removed: true }; },
};
async function note(c) { const r = c.repo(); const x = (await c.d.items.findOne({ kind: "codeNote", repoId: r.id, id: id32(c, c.body.id, "comment") })) || c.no(404, "This comment is no longer there.", "NOT_FOUND"); if (x.gone) c.no(404, "This comment is no longer there.", "NOT_FOUND"); return { r, x }; }
/** What a review wants: this branch, from where it is now, to this exact commit, under the rules of today. */
async function result(c, r, x) { const b = await branch(c, r, id32(c, x?.branchId, "branch")); const last = JSON.parse(b.move.body); const p = JSON.parse(b.policy.body); if (!ALIAS.test(x.to || "")) c.no(400, "Unknown version."); if (x.from !== last.to || x.v !== p.v || x.prev !== (await hashOf(b.move))) c.no(409, "The branch moved meanwhile. Try again.", "CONFLICT"); if (x.to === x.from) c.no(400, "There is nothing to merge."); return { branchId: b.id, from: x.from, to: x.to, v: x.v, prev: x.prev, at: c.now }; }

/** Files attached to reviews and issues. The daily clean-up must not take them for leftovers. */
export async function attached(d, repoId) { if (!d.items) return []; const builds = await jobFiles(d, repoId); const l = await d.items.find({ kind: { $in: ["codeItem", "codeNote"] }, repoId, "objects.0": { $exists: true } }).toArray(); return [...builds, ...l.flatMap((x) => x.objects || [])]; }
/** A deleted project takes everything about it along. */
export async function forgetRepo(d, orgId, repoId) { if (!d.items) return; const l = await d.items.find({ kind: { $in: ["codeItem", "codeNote"] }, repoId }).toArray(); const bytes = l.reduce((n, x) => n + (x.sealed?.length || 0) + (x.kind === "codeItem" ? 500 : 300), 0); await d.items.deleteMany({ kind: { $in: ["codeItem", "codeNote", "codeBranch", "codeBranchOff", "codeCount", "codeRules", "codeRunner", "codeRunnerOff", "codeSecret", "codeJob", "codeGoal"] }, repoId }); if (bytes) await d.items.updateOne({ _id: `codeRoom:${orgId}` }, { $inc: { bytes: -bytes } }); }
