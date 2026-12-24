// src/lib/code/private/statements.js -- the signed sentences behind protected branches. Used by the customer's device to write and
// check them, and by our server to refuse a move that isn't allowed. They hold no names and no content: only random numbers and
// keyed fingerprints ("alias") that mean something only to people with the project's key.
//
//   policy    a manager says how a branch is protected.        { branchId, v, name, tip, need, who, emergency, checks, off, prev }
//   approval  one person looked at exactly this change.         { branchId, review, v, from, to, prev, by, ok, until }
//   move      the branch goes from one version to the next.     { branchId, gen, v, from, to, review, prev, by, emergency }
//
// from/to are fingerprints of whole commits, so an approval is worth nothing for any other result, any other starting point, any
// other branch or project, or after the rules changed. `prev` is the hash of the move before, which ties all moves to a chain.
import { checkText, sha256Hex, signText } from "./core.js";
export const APPROVAL_DAYS = 14; export const MAX_NEED = 5;
const HEX32 = /^[0-9a-f]{32}$/; const ALIAS = /^[0-9a-f]{64}$/; const SIG = /^[\w-]{86}$/; const PUB = /^[\w-]{87}$/;
const day = (s) => typeof s === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(s);
const hash = (s) => s === "" || ALIAS.test(s || "");
const SHAPE = {
  policy: (o) => HEX32.test(o.branchId) && Number.isSafeInteger(o.v) && o.v > 0 && ALIAS.test(o.name) && ALIAS.test(o.tip) && Number.isInteger(o.need) && o.need >= 0 && o.need <= MAX_NEED && ["managers", "all"].includes(o.who) && typeof o.emergency === "boolean" && Array.isArray(o.checks) && o.checks.length <= 20 && o.checks.every((x) => HEX32.test(x)) && typeof o.off === "boolean" && hash(o.prev),
  approval: (o) => HEX32.test(o.branchId) && HEX32.test(o.review) && Number.isSafeInteger(o.v) && ALIAS.test(o.from) && ALIAS.test(o.to) && hash(o.prev) && typeof o.ok === "boolean" && day(o.until),
  move: (o) => HEX32.test(o.branchId) && Number.isSafeInteger(o.gen) && o.gen > 0 && Number.isSafeInteger(o.v) && hash(o.from) && ALIAS.test(o.to) && (o.review === "" || HEX32.test(o.review)) && hash(o.prev) && typeof o.emergency === "boolean",
  check: (o) => HEX32.test(o.check) && ALIAS.test(o.commit) && typeof o.ok === "boolean" && HEX32.test(o.job),
};
export async function sayIt(kind, signer, o) { const body = JSON.stringify({ t: kind, at: new Date().toISOString(), ...o }); return { body, by: signer.pub, sig: await signText(signer, kind, body) }; }
/** The sentence, if it is really one of this kind, for this project, and signed with the key it names. Otherwise null. */
export async function readIt(kind, s, { vaultId, repoId }) {
  if (typeof s?.body !== "string" || s.body.length > 4000 || !PUB.test(s.by || "") || !SIG.test(s.sig || "")) return null; let o; try { o = JSON.parse(s.body); } catch { return null; }
  if (!o || o.t !== kind || o.vaultId !== vaultId || o.repoId !== repoId || !day(o.at) || (kind !== "check" && (typeof o.by !== "string" || o.by.length > 40)) || !SHAPE[kind](o)) return null;
  return (await checkText(s.by, kind, s.body, s.sig)) ? o : null;
}
export const clean = ({ body, by, sig }) => ({ body, by, sig });
export const hashOf = (s) => sha256Hex(s.body);
/** Does this approval count for exactly this step of the branch? */
export const fits = (a, { branchId, review, v, from, to, prev }, now) => a.branchId === branchId && a.review === review && a.v === v && a.from === from && a.to === to && a.prev === prev && a.until > now;
