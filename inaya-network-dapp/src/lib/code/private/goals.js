// src/lib/code/private/goals.js -- the dates of a project in the browser: milestones and planned security reviews (DevOps SOW 8). The name
// is encrypted here. The date, the kind and "reached" are signed here, so ERX can check who said it. What a milestone puts on an invoice
// draft is chosen by hand and readable by us, like every invoice in Finance.
import { PrivateError, openJson, random, sealJson, sha256Hex, toHex } from "./core.js";
import { hashOf, readIt, sayIt } from "./statements.js";

export async function openGoals(call, ring, repoId, trust) {
  const { goals } = await call("goal.list", { repoId });
  return Promise.all(goals.map(async (g) => { let name = "Can't be opened"; try { ({ name } = await openJson(ring, repoId, `goal/${g.id}`, 0, g.name)); } catch { /* shown as it is */ } const o = await readIt("goal", g.said, { vaultId: ring.vaultId, repoId }); const proven = !!o && o.goal === g.id && !!trust && [...trust.managers.values()].includes(g.said.by); return { ...g, name, proven, ...(o ? { kind: o.kind, due: o.due, state: o.state, v: o.v, by: o.by, at: o.at } : {}) }; }));
}
/** was: the date as it is now (to change it), or null for a new one. state: open, done or gone. */
export async function setGoal(call, ring, repoId, { was, name, kind, due, map = null, state = "open" }, me) {
  if (!me?.signer) throw new PrivateError("Your signing key isn't ready yet. Open Inaya Code on the website first.", "NO_SIGNER"); const goal = was?.id || toHex(random(16)); const text = String(name || "").trim().slice(0, 100); if (!text) throw new PrivateError("Give it a name.", "NO_NAME");
  const m = map ? { contactId: map.contactId, departmentId: map.departmentId, currency: map.currency, amount: map.amount, text: String(map.text).trim(), days: map.days } : null; // this order is the one that is signed
  const said = await sayIt("goal", me.signer, { vaultId: ring.vaultId, repoId, by: me.id, goal, kind, due, state, v: (was?.v || 0) + 1, map: m ? await sha256Hex(JSON.stringify(m)) : "", prev: was ? await hashOf(was.said) : "" });
  await call("goal.set", { repoId, said, name: await sealJson(ring, repoId, `goal/${goal}`, 0, { name: text }), map: m }); return goal;
}
