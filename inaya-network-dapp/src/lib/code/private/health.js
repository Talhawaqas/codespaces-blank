// src/lib/code/private/health.js -- is Inaya Code working well? Counts for the founder that say nothing about anyone.
// Kept per day and per action (from a fixed list): how many worked, how many were refused and with which of our own codes, how many
// failed on our side, and how long they took in five rough groups. Never a company, person, project, size, address or message.
//   _meta { _id: "codeHealth:2026-12-25", kind: "codeHealth", at, n: { "<action>": { ok, no, bad, t0..t4, c: { CODE: n } } } }   kept 60 days
// Counted in memory and written at most every half minute, so it adds almost no work. A few can be lost when a server stops.
const ACTIONS = new Set(["erx.get", "erx.set", "goal.list", "goal.set", "pipe.get", "rules.set", "runner.create", "runner.off", "runner.pause", "runner.grant", "runner.open", "runner.join", "runner.me", "secret.set", "secret.remove", "job.create", "job.list", "job.get", "job.cancel", "job.approve", "job.next", "job.beat", "job.done", "backup.tested", "branch.get", "branch.move", "branch.policy", "branch.protect", "item.create", "item.edit", "item.get", "item.list", "note.add", "note.edit", "note.remove", "repo.people", "review.decide", "review.result", "big.list", "big.mark", "big.remove", "commit", "head", "invite", "invite.accept", "invite.open", "obj.finish", "obj.get", "obj.info", "obj.parts", "obj.put", "obj.start", "recovery.get", "rejoin", "repo.archive", "repo.create", "repo.delete", "rotate", "rotate.get", "setup", "signer.set", "status", "token.create", "token.list", "token.revoke", "trust.get", "trust.put", "version.get", "versions"]);
const STEPS = [200, 1000, 3000, 10_000]; let bag = {}, held = 0, last = Date.now();
export function note(action, { code, failed, ms }) {
  const a = ACTIONS.has(action) ? action.replace(/\./g, "_") : "other"; const add = (k) => { bag[`n.${a}.${k}`] = (bag[`n.${a}.${k}`] || 0) + 1; }; add(failed ? "bad" : code !== undefined ? "no" : "ok"); const t = STEPS.findIndex((s) => ms < s); add(`t${t < 0 ? 4 : t}`); if (/^[A-Z_]{3,30}$/.test(code || "")) add(`c.${code}`); held++;
}
export async function flush(meta, { now = new Date(), force } = {}) {
  if (!held || (!force && held < 40 && +now - last < 30_000)) return false; const inc = bag; bag = {}; held = 0; last = +now;
  try { await meta.updateOne({ _id: `codeHealth:${now.toISOString().slice(0, 10)}`, kind: "codeHealth" }, { $inc: inc, $set: { at: now } }, { upsert: true }); return true; } catch { return false; } // counting must never get in the way
}
/** The last days, newest first, with what needs a look. */
export async function health(meta, { days = 14, now = new Date() } = {}) {
  const from = new Date(+now - days * 86400_000); const rows = await meta.find({ kind: "codeHealth", at: { $gte: from } }).sort({ _id: -1 }).limit(days).toArray();
  return rows.map((r) => { const sum = { ok: 0, no: 0, bad: 0, slow: 0 }; const codes = {}, failing = []; for (const [a, v] of Object.entries(r.n || {})) { sum.ok += v.ok || 0; sum.no += v.no || 0; sum.bad += v.bad || 0; sum.slow += v.t4 || 0; if (v.bad) failing.push(a.replace(/_/g, ".")); for (const [c, n] of Object.entries(v.c || {})) codes[c] = (codes[c] || 0) + n; } return { day: r._id.slice(11), ...sum, failing, codes: Object.entries(codes).sort((x, y) => y[1] - x[1]).slice(0, 4) }; });
}
export const forgetOld = (meta, now = new Date()) => meta.deleteMany({ kind: "codeHealth", at: { $lt: new Date(+now - 60 * 86400_000) } });
/** Wraps a request: counts it, then passes its answer or its error on unchanged. */
export async function counted(action, work, meta, Refused) {
  const t = Date.now(); try { const r = await work(); note(action, { ms: Date.now() - t }); return r; } catch (e) { note(action, e instanceof Refused || e?.status < 500 ? { code: e.code || "", ms: Date.now() - t } : { failed: true, ms: Date.now() - t }); throw e; } finally { await meta().then((m) => flush(m)).catch(() => {}); }
}
