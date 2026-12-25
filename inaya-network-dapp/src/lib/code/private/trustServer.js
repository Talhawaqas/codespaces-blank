// src/lib/code/private/trustServer.js -- stores the signed lists of signing keys (trust.js) and checks them before storing.
// The checks here keep mistakes and stolen sign-ins out. The devices never rely on them: they check every signature themselves.
//   orgs.code.vault.trust = { chain[], people, rootTag, recovery: { pub, box } }      vault.members[].signer = { pub, tag, box }
import { checkText } from "./core.js";

export const signingOn = () => process.env.INAYA_CODE_SIGNING === "on";
const PUB = /^[\w-]{87}$/; const SIG = /^[\w-]{86}$/; const TAG = /^\d{1,6}\.[\w-]{43}$/; const BOX = /^(?:[\w-]{87}|[\w-]{1538})\.[\w-]{40,2000}$/; const CHAIN_MAX = 500; const BODY_MAX = 200_000;

export const trustActions = {
  /** Website only, and only once: a stolen access code must not be able to replace someone's signing key. */
  async "signer.set"(c) {
    if (!signingOn()) c.no(404, "Signatures are not switched on."); const { pub, tag, box } = c.body.signer || {}; const mine = c.vault.members.find((x) => x.memberId === c.me) || c.no(409, "Join your company's Inaya Code first.");
    if (!PUB.test(pub || "") || !TAG.test(tag || "") || !BOX.test(box || "")) c.no(400, "The key details are not valid."); if (Number(tag.split(".")[0]) !== c.vault.epoch) c.no(409, "The company key was changed meanwhile. Reload and try again.", "CONFLICT");
    if (mine.signer) c.no(409, "You already have a signing key.", "HAS_SIGNER");
    await c.change({ $set: { "code.vault.members": c.vault.members.map((x) => (x === mine ? { ...x, signer: { pub, tag, box } } : x)) } }); await c.log("code.private.signer_added", { memberId: c.me }); return { saved: true };
  },
  async "trust.get"(c) {
    const t = c.vault.trust; const live = await c.d.orgMembers.find({ orgId: c._id, status: "active" }, { projection: { email: 1, role: 1, identityFrozenAt: 1 } }).limit(500).toArray();
    const by = new Map(live.filter((x) => !x.identityFrozenAt).map((x) => [String(x._id), x]));
    const signers = c.vault.members.filter((x) => by.has(x.memberId)).map((x) => { const p = by.get(x.memberId); return { memberId: x.memberId, name: p.email, manager: ["owner", "admin"].includes(p.role), pub: x.signer?.pub || null, tag: x.signer?.tag || null }; });
    return { chain: t?.chain || [], people: t?.people || null, rootTag: t?.rootTag || null, signers, ...(c.manager ? { recovery: t?.recovery || null, recoveryPub: c.vault.recovery.pub } : {}) };
  },
  /** Adds to the chain and replaces the list of people. Records already in the chain are never changed or removed. */
  async "trust.put"(c) {
    if (!signingOn()) c.no(404, "Signatures are not switched on."); c.needManager(); if (c.scope) c.no(403, "Sign in on the website for this."); const t = c.vault.trust; const { expect, chain: more, people, rootTag, recovery } = c.body;
    const read = (r) => { if (typeof r?.body !== "string" || r.body.length > BODY_MAX || !PUB.test(r.by || "") || !SIG.test(r.sig || "")) c.no(400, "The signed list is not valid."); try { return JSON.parse(r.body); } catch { return c.no(400, "The signed list is not valid."); } };
    if (!Array.isArray(more) || more.length > 1) c.no(400, "The signed list is not valid."); const last = t ? read(t.chain.at(-1)) : null;
    if (t ? expect?.n !== last.n || expect?.pn !== read(t.people).n : expect !== null || more.length !== 1) c.no(409, "Someone else changed this at the same time. Try again.", "CONFLICT");
    let managers = last?.list.map((x) => x[1]) || (more[0] && [more[0].by]);
    for (const r of more) { const o = read(r); if (o.vaultId !== c.vault.vaultId || o.n !== (last ? last.n + 1 : 0) || !managers.includes(r.by) || !(await checkText(r.by, "managers", r.body, r.sig)) || !Array.isArray(o.list) || !o.list.some((x) => x[0] === "recovery")) c.no(400, "The signed list is not valid."); managers = o.list.map((x) => x[1]); }
    const p = read(people); const n = (last ? last.n : -1) + more.length; if (p.vaultId !== c.vault.vaultId || p.m !== n || p.n !== (t ? read(t.people).n + 1 : 0) || !Array.isArray(p.list) || !managers.includes(people.by) || !(await checkText(people.by, "people", people.body, people.sig))) c.no(400, "The signed list is not valid.");
    const chain = [...(t?.chain || []), ...more]; if (chain.length > CHAIN_MAX) c.no(409, "This company has changed its managers too often. Contact us.");
    if (!t && (!TAG.test(rootTag || "") || !PUB.test(recovery?.pub || "") || !BOX.test(recovery?.box || ""))) c.no(400, "The key details are not valid."); const clean = ({ body, by, sig }) => ({ body, by, sig });
    await c.change({ $set: { "code.vault.trust": { chain: chain.map(clean), people: clean(people), rootTag: t ? t.rootTag : rootTag, recovery: t ? t.recovery : { pub: recovery.pub, box: recovery.box } } } }); await c.log("code.private.signers_changed", { n, people: p.list.length }); return { saved: true };
  },
};
/** After a company key change: the marks that the person changing the key could make again. */
export function newTags(c, members) {
  const tags = new Map((Array.isArray(c.body.signers) ? c.body.signers : []).filter((x) => TAG.test(x?.tag || "")).map((x) => [x.memberId, x.tag])); const was = new Map(c.vault.members.map((x) => [x.memberId, x.signer]));
  return { members: members.map((m) => { const s = was.get(m.memberId); return s ? { ...m, signer: { ...s, tag: tags.get(m.memberId) || s.tag } } : m; }), ...(c.vault.trust && TAG.test(c.body.rootTag || "") ? { trust: { ...c.vault.trust, rootTag: c.body.rootTag } } : {}) };
}
