// A small Inaya server for tests: the website's REAL private-mode service and folder store over HTTP. Collections are
// in memory, or a real MongoDB when `db` is given. Everything the server ever receives or stores is kept for inspection.
import http from "node:http";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
const site = new URL("../../inaya-network-dapp/src/lib/code/private/", import.meta.url);
export const { handlePrivate, tokenAuth, Refused, sweepPrivate } = await import(new URL("server.js", site)); const { folderStore } = await import(new URL("store.js", site));

/* in-memory collections: only the operators the service uses */
const clone = (x) => (x === undefined ? x : structuredClone(x)); const same = (a, b) => String(a) === String(b);
const get = (o, p) => p.split(".").reduce((v, k) => (Array.isArray(v) && !/^\d+$/.test(k) ? v.flatMap((x) => (x?.[k] === undefined ? [] : [x[k]])) : v?.[k]), o);
function matches(d, q, hit = {}) {
  return Object.entries(q).every(([k, c]) => {
    if (k === "$expr") { const v = (e) => (typeof e === "string" && e[0] === "$" ? get(d, e.slice(1)) : e?.$add ? e.$add.reduce((n, x) => n + v(x), 0) : e?.$ifNull ? v(e.$ifNull[0]) ?? e.$ifNull[1] : e); return v(c.$lte[0]) <= v(c.$lte[1]); }
    const val = get(d, k); const parent = k.split(".").slice(0, -1).join("."); const arr = parent && get(d, parent);
    if (c?.$not) return !matches(d, { [k]: c.$not });
    if (c?.$elemMatch) { const i = (val || []).findIndex((x) => matches(x, c.$elemMatch)); hit.i = i; return i >= 0; }
    if (c && typeof c === "object" && Object.keys(c)[0]?.startsWith("$")) return Object.entries(c).every(([op, x]) => (op === "$exists" ? (val !== undefined && !(Array.isArray(val) && !val.length && Array.isArray(arr))) === x : op === "$gt" ? val > x : op === "$gte" ? val >= x : op === "$lt" ? val < x : op === "$lte" ? val <= x : op === "$in" ? x.includes(val) : op === "$ne" ? val !== x : false));
    if (Array.isArray(arr)) { hit.i = arr.findIndex((x) => same(x[k.split(".").at(-1)], c)); return hit.i >= 0; } return c === null ? val == null : same(val, c) && val !== undefined;
  });
}
function set(d, p, fn, hit) { const ks = p.split(".").map((k) => (k === "$" ? hit.i : k)); let o = d; for (const k of ks.slice(0, -1)) o = o[k] ??= {}; o[ks.at(-1)] = fn(o[ks.at(-1)]); }
export function memory(rows = [], unique) {
  const cur = (list) => ({ sort: (o) => { const [[k, way]] = Object.entries(o || { _: -1 }); return cur(k === "_" || (k === "createdAt" && way < 0) ? [...list].reverse() : [...list].sort((a, b) => (a[k] < b[k] ? -way : a[k] > b[k] ? way : 0))); }, limit: (n) => cur(n ? list.slice(0, n) : list), toArray: async () => clone(list) });
  const insertOne = async (r) => { const x = { _id: randomBytes(12).toString("hex"), ...clone(r) }; if (rows.some((y) => same(y._id, x._id))) throw new Error("E11000 duplicate _id"); if (unique && rows.some((y) => (y[unique] ?? null) === (x[unique] ?? null))) throw new Error(`E11000 duplicate ${unique}`); /* the live database has this index */ rows.push(x); return { insertedId: x._id }; };
  return { rows, findOne: async (q) => clone(rows.find((r) => matches(r, q))) ?? null, find: (q) => cur(rows.filter((r) => matches(r, q))), countDocuments: async (q) => rows.filter((r) => matches(r, q)).length,
    insertOne, deleteOne: async (q) => { const i = rows.findIndex((r) => matches(r, q)); if (i >= 0) rows.splice(i, 1); }, deleteMany: async (q) => { for (let i = rows.length; i--;) if (matches(rows[i], q)) rows.splice(i, 1); },
    async findOneAndUpdate(q, u) { await this.updateOne(q, u); return clone(rows.find((r) => matches(r, q))) ?? null; },
    updateOne: async (q, u, o) => { const hit = {}; let r = rows.find((x) => matches(x, q, hit)); const made = !r; if (made) { if (!o?.upsert) return { matchedCount: 0 }; await insertOne({ ...q, ...u.$setOnInsert }); r = rows.at(-1); } for (const k of Object.keys(u.$unset || {})) set(r, k, () => undefined, hit); for (const [k, v] of Object.entries(u.$set || {})) set(r, k, () => clone(v), hit); for (const [k, v] of Object.entries(u.$inc || {})) set(r, k, (n) => (n || 0) + v, hit); for (const [k, v] of Object.entries(u.$pull || {})) set(r, k, (a) => (a || []).filter((x) => (v && typeof v === "object" ? !matches(x, v) : x !== v)), hit); for (const [k, v] of Object.entries(u.$push || {})) set(r, k, (a) => [...(a || []), clone(v)], hit); return { matchedCount: made ? 0 : 1 }; } };
}

async function spaceOver(c, more) {
  process.env.NEXT_PUBLIC_INAYA_CODE_DAPP = "on"; const { spaceDeps } = await import(new URL("spaces.js", site)); const activity = { aggregate: () => ({ toArray: async () => [] }), insertOne: async () => {} };
  const d = await spaceDeps({ meta: c.items, activity, apiKeys: c.apiKeys, toObjectId: c.toObjectId, sales: null, ...more });
  // Tests freeze, remove or change a member directly; here a member lives inside the space.
  d.orgMembers.updateOne = (q, u) => c.items.updateOne({ kind: "codeSpace", "members._id": q._id }, { $set: Object.fromEntries(Object.entries(u.$set || {}).map(([k, v]) => [`members.$.${k}`, v])) }); return d;
}
export async function world({ db } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "inaya-code-server-")); const heard = []; const audit = []; let store; let hooks = {};
  const server = http.createServer(async (req, res) => {
    const chunks = []; try { for await (const c of req) chunks.push(c); } catch { return; /* the other side was cut off */ } const body = Buffer.concat(chunks); const u = new URL(req.url, "http://x"); heard.push(Buffer.from(`${req.method} ${req.url} ${JSON.stringify(req.headers)}\n`), body);
    if (u.pathname.endsWith("/blob")) { if (hooks.blob?.(req) === "fail") { res.writeHead(500).end(); return; } const r = await store.serve(req.method, u.searchParams, body); res.writeHead(r.status, { "Access-Control-Allow-Origin": "*" }).end(r.body || ""); return; }
    const reply = (s, o) => res.writeHead(s, { "Content-Type": "application/json" }).end(JSON.stringify(o));
    try { const b = JSON.parse(body); const auth = await tokenAuth(req.headers.authorization?.slice(7), deps); if (!auth) return reply(401, { error: "This access code has expired or was removed.", code: "BAD_TOKEN" }); await hooks.before?.(b); let out = await handlePrivate(auth, b, deps); if (hooks.after) out = await hooks.after(b, out); if (out === "drop") return req.socket.destroy(); reply(200, out); }
    catch (e) { if (!(e instanceof Refused)) console.error("test server:", e); reply(e.status || 500, { error: e.message, code: e.code }); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r)); const url = `http://127.0.0.1:${server.address().port}`; store = folderStore(dir, url);
  const space = !!process.env.INAYA_TEST_SPACE; // the same tests, on a dApp space with the DevOps package instead of a company
  const c = (!space || db?.items) && db ? db : { // a test that brings a database without `items` runs in memory here
     orgs: memory(), orgMembers: memory(), items: memory(), apiKeys: memory([], "tokenHash"), toObjectId: (x) => String(x) };
  const deps = space ? await spaceOver(c, { store, now: () => new Date(world.now || Date.now()), log: async (e) => audit.push(e) }) : { ...c, store, now: () => new Date(world.now || Date.now()), log: async (e) => audit.push(e) };
  const { insertedId: orgId } = space ? await deps.items.insertOne({ _id: deps.toObjectId(randomBytes(12).toString("hex")), kind: "codeSpace", name: "Acme Software Ltd", owner: "email:ana@acme.test", members: [], code: { pack: { id: "devops", devs: 15, month: 499, paidUntil: "2099-01-01T00:00:00.000Z", order: "T-1" } } }) : await c.orgs.insertOne({ name: "Acme Software Ltd", plan: "enterprise" }); const person = async (email, role = "member") => {
    if (space) { const m = { _id: deps.toObjectId(randomBytes(12).toString("hex")), who: `email:${email}`, role, status: "active", addedAt: new Date().toISOString() }; await deps.items.updateOne({ _id: orgId }, { $push: { members: m } }); return { _id: m._id, orgId, email, role, status: "active" }; } const r = { orgId, email, role, status: "active" }; const { insertedId } = await c.orgMembers.insertOne(r); return { ...r, _id: insertedId }; };
  /** What the website does for a signed-in person: the same service without an access code. */
  const web = (m) => async (action, body = {}) => { const b = { ...body, action }; heard.push(Buffer.from(JSON.stringify(b))); const fresh = await deps.orgMembers.findOne({ _id: m._id, orgId }); if (fresh?.status !== "active") throw new Error("not a member"); return handlePrivate({ orgId: String(orgId), membership: fresh, email: m.email }, JSON.parse(JSON.stringify(b)), deps); };
  const files = () => readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => statSync(f).isFile());
  return { url, dir, heard, audit, deps, orgId, person, web, files, hook: (h) => { hooks = h; }, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
    everything: async () => Buffer.concat([...heard, ...files().map((f) => readFileSync(f)), Buffer.from(JSON.stringify([await deps.orgs.find({ _id: orgId }).toArray(), await deps.orgMembers.find({ orgId }).toArray(), await c.apiKeys.find({ orgId }).toArray(), c.items ? await c.items.find({ orgId }).toArray() : [], audit]))]) };
}
