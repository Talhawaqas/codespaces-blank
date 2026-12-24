// src/lib/code/private/together.js -- protected branches, reviews and issues, on the customer's device (website and app).
// Everything a person writes is encrypted and signed here. Everything the server returns is checked here: a protected branch
// counts only if the signed rules, the signed move and the needed approvals are all in order.
import { PrivateError, aliasFor, checkText, openJson, random, sealJson, signText, toHex } from "./core.js";
import { passedChecks } from "./pipeline.js";
import { APPROVAL_DAYS, fits, hashOf, readIt, sayIt } from "./statements.js";

const commitAlias = (ring, repoId, oid) => aliasFor(ring, repoId, `commit:${oid}`); const nameAlias = (ring, repoId, ref) => aliasFor(ring, repoId, `branch:${ref}`);
const broken = (why) => new PrivateError(`A protected branch failed its check (${why}). Nothing was opened or changed. Contact your admin.`, "BRANCH_BROKEN");
const newId = () => toHex(random(16)); const base = (ring, repoId, me) => ({ vaultId: ring.vaultId, repoId, by: me.id });
const needKey = (me) => me?.signer || (() => { throw new PrivateError("Your signing key isn't ready yet. Open Inaya Code on the website first.", "NO_SIGNER"); })();
/** Is this key one the managers have on their list for this person (now or earlier)? */
const theirs = (trust, id, pub) => { const p = trust.people.get(id); return !!p && (p.pub === pub || p.old.includes(pub)); };

export const guardIds = (branches) => (branches || []).map((b) => b.id);
/** Checks the protected branches of a project. known = what this device saw before: { [id]: { v, policy, gen, move } }.
 *  Returns { branches: [{ id, ref, oid, need, who, emergency, checks, v, gen, by, at, emergencyMove, raw }], guards } */
export async function openBranches(call, ring, repoId, list, trust, known = {}) {
  if ((list?.length || Object.keys(known).length) && !trust) throw broken("the list of signing keys is missing");
  const branches = []; const guards = {};
  for (const b of list || []) {
    const ids = { vaultId: ring.vaultId, repoId }; const p = await readIt("policy", b.policy, ids); const m = await readIt("move", b.move, ids); const was = known[b.id];
    if (!p || p.branchId !== b.id || p.off || !trust.bosses.has(b.policy.by) || !theirs(trust, p.by, b.policy.by)) throw broken("its rules aren't signed by a manager");
    if (!m || m.branchId !== b.id || m.gen !== b.gen || !theirs(trust, m.by, b.move.by)) throw broken("the last change isn't signed properly");
    const mark = { v: p.v, policy: await hashOf(b.policy), gen: m.gen, move: await hashOf(b.move) };
    if (was && (p.v < was.v || m.gen < was.gen || (p.v === was.v && mark.policy !== was.policy) || (m.gen === was.gen && mark.move !== was.move) || (m.gen === was.gen + 1 && m.prev !== was.move))) throw broken("the server returned an older or different version than you have already seen");
    const { oid } = await openJson(ring, repoId, `branch/${b.id}`, m.gen, b.sealed); const { ref } = await openJson(ring, repoId, `branchname/${b.id}`, 0, b.name);
    if ((await commitAlias(ring, repoId, oid)) !== m.to || (await nameAlias(ring, repoId, ref)) !== p.name) throw broken("the version doesn't match what was approved");
    if (m.gen === 1 || m.emergency) { if (!trust.bosses.has(b.move.by)) throw broken("the last change isn't signed by a manager"); }
    else if (m.v === p.v) { // under the rules of today: count the approvals again. After a rule change the server's check of that day counts
      const ok = new Set(); for (const s of b.approvals || []) { const a = await readIt("approval", s, ids); if (a?.ok && fits(a, m, m.at) && theirs(trust, a.by, s.by) && (p.who === "all" || trust.bosses.has(s.by))) ok.add(a.by); }
      if (ok.size < p.need) throw broken("approvals are missing");
    } else if (m.v > p.v) throw broken("the rules are older than the last change"); else if (p.tip !== m.to) throw broken("it moved under rules that no longer apply"); // the manager signed where the branch was when the rules changed
    if (branches.some((x) => x.ref === ref)) throw broken("it is listed twice");
    guards[b.id] = mark; branches.push({ id: b.id, ref, oid, need: p.need, who: p.who, emergency: p.emergency, checks: p.checks, v: p.v, gen: m.gen, by: m.by, at: m.at, emergencyMove: m.emergency, raw: b });
  }
  for (const id of Object.keys(known)) if (!guards[id]) { // one we knew is gone: only a manager's signature may do that
    const { policy } = await call("branch.get", { repoId, id }); const p = await readIt("policy", policy, { vaultId: ring.vaultId, repoId }); if (!p?.off || p.branchId !== id || p.v <= known[id].v || !trust.bosses.has(policy.by) || !theirs(trust, p.by, policy.by)) throw broken("its protection disappeared");
  }
  return { branches, guards };
}
/** What the project really looks like: a protected branch is where its signed record says, whatever the saved list claims. */
export function overlay(manifest, branches) { if (!branches.length) return manifest; const refs = { ...manifest.refs }; for (const b of branches) refs[b.ref] = b.oid; return { ...manifest, refs }; }

const rulesOf = ({ need = 1, who = "all", emergency = true, checks = [] }) => ({ need, who, emergency, checks });
export async function protectBranch(call, ring, repoId, head, ref, rules, me) {
  needKey(me); const oid = head.manifest.refs[ref]; if (!oid || !ref.startsWith("refs/heads/")) throw new PrivateError("Choose a branch that has saved code.", "NO_BRANCH"); const branchId = newId(); const tip = await commitAlias(ring, repoId, oid);
  const policy = await sayIt("policy", me.signer, { ...base(ring, repoId, me), branchId, v: 1, name: await nameAlias(ring, repoId, ref), tip, ...rulesOf(rules), off: false, prev: "" });
  const move = await sayIt("move", me.signer, { ...base(ring, repoId, me), branchId, gen: 1, v: 1, from: "", to: tip, review: "", prev: "", emergency: false });
  return call("branch.protect", { repoId, gen: head.gen, policy, move, name: await sealJson(ring, repoId, `branchname/${branchId}`, 0, { ref }), sealed: await sealJson(ring, repoId, `branch/${branchId}`, 1, { oid }) });
}
/** New rules, or `off: true` to stop protecting. */
export async function changeRules(call, ring, repoId, b, rules, me, off = false) {
  needKey(me); const was = JSON.parse(b.raw.policy.body);
  return call("branch.policy", { repoId, policy: await sayIt("policy", me.signer, { ...base(ring, repoId, me), branchId: b.id, v: was.v + 1, name: was.name, tip: JSON.parse(b.raw.move.body).to, ...rulesOf(rules), off, prev: await hashOf(b.raw.policy) }) });
}

/* ---------- texts: signed by the writer, then encrypted ---------- */
const at = (id) => `text/${id}`;
async function sealSaid(ring, repoId, id, me, o) { const body = JSON.stringify({ ...o, id, repoId, by: me.id, at: new Date().toISOString() }); return sealJson(ring, repoId, at(id), 0, { body, key: needKey(me).pub, sig: await signText(me.signer, "text", body) }); }
/** Opens a text. `signed` is false if it can't be proven who wrote it. */
export async function openSaid(ring, repoId, id, sealed, by, trust) {
  try { const x = await openJson(ring, repoId, at(id), 0, sealed); const o = JSON.parse(x.body); if (o.id !== id || o.repoId !== repoId) throw new Error(); return { ...o, signed: !!trust && theirs(trust, o.by, x.key) && (!by || by === o.by) && (await checkText(x.key, "text", x.body, x.sig)) }; }
  catch { return { damaged: true, title: "Can't be opened", text: "", signed: false }; }
}
const labels = (l) => [...new Set((l || []).map((x) => String(x).trim().slice(0, 40)).filter(Boolean))].slice(0, 20);
const content = ({ title, text, labels: l, milestone, links, source, oid, base, into, files }) => ({ title: String(title || "").trim().slice(0, 200), text: String(text || "").slice(0, 40_000), ...(l ? { labels: labels(l) } : {}), ...(milestone ? { milestone: String(milestone).slice(0, 80) } : {}), ...(links?.length ? { links: links.slice(0, 50) } : {}), ...(source ? { source, oid, base, into } : {}), ...(files?.length ? { files } : {}) });
const step = async (ring, repoId, b, oid) => ({ branchId: b.id, from: JSON.parse(b.raw.move.body).to, to: await commitAlias(ring, repoId, oid), v: b.v, prev: await hashOf(b.raw.move) });

export async function createIssue(call, ring, repoId, o, me) { const id = newId(); return call("item.create", { repoId, id, type: "issue", assignees: o.assignees || [], objects: (o.files || []).map((f) => f.id), sealed: await sealSaid(ring, repoId, id, me, content(o)) }); }
/** Asks for a review: `source` (a branch) should become the protected branch `b`. b's own newest commit must already be in it. */
export async function createReview(call, ring, repoId, head, b, o, me) {
  const id = newId(); const oid = head.manifest.refs[o.source]; if (!oid) throw new PrivateError("Choose a branch that has saved code.", "NO_BRANCH");
  return call("item.create", { repoId, id, type: "review", draft: !!o.draft, assignees: o.assignees || [], objects: (o.files || []).map((f) => f.id), review: await step(ring, repoId, b, oid), sealed: await sealSaid(ring, repoId, id, me, content({ ...o, oid, base: b.oid, into: b.ref })) });
}
/** The branch behind the review has new commits, or the protected branch moved: the review now asks for the newest version. */
export async function updateReview(call, ring, repoId, head, b, it, me) { const oid = head.manifest.refs[it.said.source]; if (!oid) throw new PrivateError("The branch of this review no longer exists.", "NO_BRANCH"); return call("review.result", { repoId, id: it.id, rev: it.rev, review: await step(ring, repoId, b, oid), sealed: await sealSaid(ring, repoId, it.id, me, content({ ...it.said, oid, base: b.oid, into: b.ref })) }); }
export async function editItem(call, ring, repoId, it, change, me) { const { state, assignees, ...text } = change; return call("item.edit", { repoId, id: it.id, rev: it.rev, ...(state ? { state } : {}), ...(assignees ? { assignees } : {}), ...(Object.keys(text).length ? { sealed: await sealSaid(ring, repoId, it.id, me, content({ ...it.said, ...text })) } : {}) }); }
/** o = { text, files?, path?, line?, side?, oid?, replyTo?, resolves? } */
export async function addNote(call, ring, repoId, it, o, me, mentions = []) { const id = newId(); const { files, ...rest } = o; return call("note.add", { repoId, item: it.id, id, mentions, objects: (files || []).map((f) => f.id), sealed: await sealSaid(ring, repoId, id, me, { ...rest, text: String(o.text || "").slice(0, 40_000), item: it.id, ...(files?.length ? { files } : {}) }) }); }
export async function editNote(call, ring, repoId, n, text, me) { const { signed: _s, at: _a, by: _b, ...rest } = n.said; return call("note.edit", { repoId, id: n.id, sealed: await sealSaid(ring, repoId, n.id, me, { ...rest, text }) }); }

export async function listItems(call, ring, repoId, trust, q) { const r = await call("item.list", { repoId, ...q }); return { more: r.more, items: await Promise.all(r.items.map(async (x) => ({ ...x, said: await openSaid(ring, repoId, x.id, x.sealed, null, trust) }))) }; }
/** One review or issue with its comments. For a review also `state`: what this device could prove about it. */
export async function openItem(call, ring, repoId, id, trust, branches = []) {
  const { item: x, notes } = await call("item.get", { repoId, id }); const it = { ...x, said: await openSaid(ring, repoId, id, x.sealed, null, trust) };
  it.notes = await Promise.all(notes.map(async (n) => (n.gone ? n : { ...n, said: await openSaid(ring, repoId, n.id, n.sealed, n.by, trust) }))); for (const n of it.notes) if (!n.gone && n.said.item !== id) n.said = { damaged: true, text: "", signed: false };
  if (x.type === "review") it.check = await checkReview(ring, repoId, it, trust, branches.find((b) => b.id === x.review.branchId)); return it;
}
/** { matches, stale, approvals: [memberId], changes: [memberId], need, ready } for exactly the version this review names. */
export async function checkReview(ring, repoId, it, trust, b, now = new Date().toISOString()) {
  const matches = !!it.said.oid && !!it.said.base && (await commitAlias(ring, repoId, it.said.oid)) === it.review.to && (await commitAlias(ring, repoId, it.said.base)) === it.review.from; if (!b) return { matches, stale: false, approvals: [], changes: [], need: 0, missing: [], ready: false };
  const s = { ...(await step(ring, repoId, b, it.said.oid || "")), to: it.review.to }; const stale = ["from", "v", "prev"].some((k) => s[k] !== it.review[k]); const approvals = []; const changes = []; const ids = { vaultId: ring.vaultId, repoId };
  for (const d of it.decisions || []) { const a = await readIt("approval", d, ids); if (!a || !fits(a, { ...s, review: it.id }, now) || trust?.people.get(a.by)?.pub !== d.by || trust.people.get(a.by).left || a.by === it.by) continue; if (!a.ok) changes.push(a.by); else if (b.who === "all" || [...trust.managers.values()].includes(d.by)) approvals.push(a.by); }
  const passed = b.checks.length ? await passedChecks(ring, repoId, it.checks, it.review.to, trust) : new Set(); const missing = b.checks.filter((x) => !passed.has(x));
  return { matches, stale, approvals, changes, need: b.need, missing, ready: matches && !stale && it.state === "open" && !changes.length && approvals.length >= b.need && !missing.length };
}
const same = (it) => { if (!it.check?.matches) throw new PrivateError("This review names another version than its text does. Don't approve it. Contact your admin.", "BRANCH_BROKEN"); if (it.check.stale) throw new PrivateError("The protected branch moved, or its rules changed. The review needs an update first.", "CONFLICT"); };
/** Approve (ok) or ask for changes. Signed for exactly this version, for 14 days. */
export async function decide(call, ring, repoId, it, ok, me) { same(it); const { branchId, from, to, v, prev } = it.review; return call("review.decide", { repoId, id: it.id, approval: await sayIt("approval", needKey(me), { ...base(ring, repoId, me), branchId, review: it.id, v, from, to, prev, ok, until: new Date(Date.now() + APPROVAL_DAYS * 86400_000).toISOString() }) }); }
/** Moves the protected branch. `isAncestor(old, new)` is answered by this device's git: nothing may disappear from the branch. */
export async function merge(call, ring, repoId, it, b, me, isAncestor, { emergency = false, reason = "" } = {}) {
  same(it); if (!(await isAncestor(b.oid, it.said.oid))) throw new PrivateError("The protected branch has changes that aren't in this review yet. Bring them in first, then update the review.", "BEHIND"); if (emergency && !reason.trim()) throw new PrivateError("Write down why this can't wait for a review.", "NO_REASON");
  if (!emergency && it.check.missing?.length) throw new PrivateError("A required check hasn't passed for this version.", "NEEDS_CHECK");
  const gen = b.gen + 1; const move = await sayIt("move", needKey(me), { ...base(ring, repoId, me), branchId: b.id, gen, v: b.v, from: it.review.from, to: it.review.to, review: it.id, prev: it.review.prev, emergency });
  return call("branch.move", { repoId, move, sealed: await sealJson(ring, repoId, `branch/${b.id}`, gen, { oid: it.said.oid }), ...(emergency ? { reason: await sealJson(ring, repoId, `reason/${b.id}`, gen, { reason: reason.slice(0, 2000) }) } : {}) });
}
