// src/lib/code/private/runnerProof.js -- our server's own look at a build machine before its word counts for a merge: a manager's
// signature on the machine, and the machine's own keys signed with the one-time key of its join code. Devices check the same again.
import { readIt } from "./statements.js";
export async function openRunnerRow(c, r, m) {
  const ids = { vaultId: c.vault.vaultId, repoId: r.id }; const cert = await readIt("runner", m?.cert, ids); const people = JSON.parse(c.vault.trust.people.body).list; const p = cert && people.find(([id]) => id === cert.by); const known = p && [p[1], ...(p[3] || [])]; const boss = known?.includes(m.cert.by) && c.vault.trust.chain.some((x) => JSON.parse(x.body).list.some(([id, pub]) => id === cert.by && pub === m.cert.by));
  if (!boss || cert.off) return null; const k = await readIt("runnerkey", m.keys, ids); return k && m.keys.by === cert.key && k.runner === cert.runner ? { id: cert.runner, kind: cert.kind, sign: k.sign } : null;
}
