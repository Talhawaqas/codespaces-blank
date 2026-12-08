// src/lib/legacyDataAccess/connectors/adabas.js
//
// A real Adabas connector over ADATCP, Adabas's own TCP/IP protocol (the
// port an Adabas nucleus listens on, 60001 by default). Plain Node, no
// Software AG client library needed. The wire format (ADATCP header, ACBX
// control block, ABD buffer descriptors, the LF field-table layout and the
// multifetch buffer) follows Software AG's open-source Go client
// github.com/SoftwareAG/adabas-go-api (Apache License 2.0).
//
// Tested against Software AG's Adabas Community Edition 7.5 (Docker image
// softwareag/adabas-ce, demo database): connect, open, field table, a full
// read of every record, multi-value fields, periodic groups and multi-value
// fields inside periodic groups. See test/legacy-adabas.test.mjs.
//
// One credential = one Adabas file = one table, like the RMS connector:
//   { host, port = 60001, dbid, fileNumber, tableName?, tls?, fieldNames?: { AA: "PERSONNEL_ID", ... } }
// Columns are the file's elementary fields (Adabas short names, or the names
// given in fieldNames, e.g. from a Natural DDM). Multi-value fields and
// periodic groups come back as JSON arrays. The query's SQL runs over the
// records read (see sqlOverRows.js); reads are physical-sequential (L2) with
// multifetch, capped by maxScan so a huge file fails clearly instead of
// returning a silently partial answer.
//
// Read-only. Natural security / Adabas SAF security are not handled: a
// nucleus that requires them answers with its own response code, shown as is.

import net from "node:net";
import tls from "node:tls";
import os from "node:os";
import { runSqlOverRows } from "./sqlOverRows.js";

const DEFAULT_PORT = 60001;
const TIMEOUT_MS = 30000;
const DEFAULT_MAX_SCAN = 200000;
const MULTIFETCH = 50;
const MAX_RECORD_BUFFER = 16 * 1024 * 1024;
const LOB_PREVIEW = 16 * 1024; // large objects are read as their first 16 KB plus their full size
const RSP = { NORMAL: 0, EOF: 3, TOO_BIG: 53 };

export function isConfigured() { return true; }

export function capabilities() {
  return { read: true, write: false, transactions: false, cdc: false, metadataImport: true, joins: false, lob: false };
}

function requireCredentials(c) {
  const missing = ["host", "dbid", "fileNumber"].filter((f) => c?.[f] === undefined || c?.[f] === null || c?.[f] === "");
  if (missing.length) throw new Error(`adabas connector requires credentials.${missing.join(", credentials.")}.`);
  const dbid = Number(c.dbid); const fnr = Number(c.fileNumber);
  if (!Number.isInteger(dbid) || dbid < 1 || dbid > 65535) throw new Error("dbid must be 1-65535.");
  if (!Number.isInteger(fnr) || fnr < 1 || fnr > 65535) throw new Error("fileNumber must be 1-65535.");
}

// ---- ADATCP transport ------------------------------------------------------------------------------------------

function adatcpHeader(type, length, uuid) {
  const b = Buffer.alloc(40);
  b.write("ADATCP", 0, "latin1"); b.write("01", 6, "latin1");
  b.writeUInt32BE(length, 8); b.writeUInt32BE(type, 12);
  if (uuid) uuid.copy(b, 16);
  return b;
}

class AdabasSession {
  constructor(c) { this.c = c; this.buf = Buffer.alloc(0); this.waiter = null; this.err = null; }

  async connect() {
    const { host, port = DEFAULT_PORT } = this.c;
    this.sock = await new Promise((resolve, reject) => {
      const s = this.c.tls ? tls.connect({ host, port, servername: host, rejectUnauthorized: this.c.tlsVerify !== false }) : net.connect({ host, port });
      const t = setTimeout(() => { s.destroy(); reject(new Error(`No answer from Adabas at ${host}:${port}.`)); }, TIMEOUT_MS);
      s.once(this.c.tls ? "secureConnect" : "connect", () => { clearTimeout(t); resolve(s); });
      s.once("error", (e) => { clearTimeout(t); reject(e); });
    });
    this.sock.setNoDelay(true);
    this.sock.on("data", (d) => { this.buf = Buffer.concat([this.buf, d]); this.pump(); });
    this.sock.on("error", (e) => { this.err = e; this.pump(); });
    this.sock.on("close", () => { this.err = this.err || new Error("Adabas closed the connection."); this.pump(); });
    // Connect payload: we announce little-endian, ASCII, IEEE floats; the nucleus converts.
    const p = Buffer.alloc(72);
    p.write("INAYA".padEnd(8), 32, "latin1");
    p.write(os.hostname().slice(0, 8).padEnd(8), 40, "latin1");
    p.writeUInt32BE(process.pid, 48);
    p.writeBigUInt64BE(BigInt(Date.now()) * 1000n, 56);
    p[64] = 2; p[65] = 1; p[66] = 1;
    this.sock.write(Buffer.concat([adatcpHeader(1, 112), p]));
    const reply = await this.read(112);
    if (reply.toString("latin1", 0, 6) !== "ADATCP" || reply.readUInt32BE(12) !== 2) throw new Error(`Adabas refused the connection (ADATCP error ${reply.readUInt32BE(32)}).`);
    this.uuid = Buffer.from(reply.subarray(16, 32));
    this.dbVersion = reply.toString("latin1", 40, 56).replace(/\0/g, "").trim();
  }

  pump() {
    if (!this.waiter) return;
    if (this.buf.length >= this.waiter.n) {
      const w = this.waiter; this.waiter = null; clearTimeout(w.t);
      const out = this.buf.subarray(0, w.n); this.buf = this.buf.subarray(w.n); w.resolve(out);
    } else if (this.err) {
      const w = this.waiter; this.waiter = null; clearTimeout(w.t); w.reject(this.err);
    }
  }

  read(n) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.waiter = null; reject(new Error("Adabas did not answer in time.")); }, TIMEOUT_MS);
      this.waiter = { n, resolve, reject, t };
      this.pump();
    });
  }

  /** One Adabas call: ACBX + buffers out, ACBX + buffers back. buffers: [{ id, size, data? }] */
  async call(acbx, buffers) {
    const abds = buffers.map((b) => {
      const d = Buffer.alloc(48);
      d.writeUInt16LE(48, 0); d[2] = 0x47; d[3] = 0x32; d[4] = b.id.charCodeAt(0); d[6] = 0x49;
      d.writeBigUInt64LE(BigInt(b.size), 16); d.writeBigUInt64LE(BigInt(b.data ? b.data.length : 0), 24); d.writeBigUInt64LE(BigInt(b.size), 32);
      return d;
    });
    const body = Buffer.concat([acbx, ...abds, ...buffers.filter((b) => b.data).map((b) => b.data)]);
    const dh = Buffer.alloc(24);
    dh.write("DATA", 0, "latin1"); dh.write("0001", 4, "latin1");
    dh.writeUInt32LE(24 + body.length, 8); dh.writeUInt32LE(1, 12); dh.writeUInt32LE(buffers.length, 16);
    this.sock.write(Buffer.concat([adatcpHeader(7, 64 + body.length, this.uuid), dh, body]));
    const h = await this.read(64);
    const total = h.readUInt32BE(8);
    if (total <= 64) throw new Error(`Adabas transport error ${h.readUInt32BE(32)}.`);
    const rest = await this.read(total - 64);
    rest.copy(acbx, 0, 0, 192);
    const n = h.readUInt32LE(40 + 16);
    const out = [];
    let off = 192;
    for (let i = 0; i < n; i++) { out.push({ id: String.fromCharCode(rest[off + 4]), recv: Number(rest.readBigUInt64LE(off + 32)) }); off += 48; }
    for (const o of out) { o.data = Buffer.from(rest.subarray(off, off + o.recv)); off += o.recv; }
    return { rsp: acbx.readUInt16LE(10), sub: acbx.readUInt16LE(0x72), isn: acbx.readBigUInt64LE(0x18), bufs: out };
  }

  close() { try { this.sock?.end(); } catch { /* already closed */ } }
}

function newAcbx(cmd, dbid, fnr = 0) {
  const a = Buffer.alloc(192);
  a[2] = 0x46; a[3] = 0x32; a.writeUInt16LE(192, 4); a.write(cmd, 6, "latin1");
  a.writeUInt16LE(148, 10); a.writeUInt32LE(dbid, 16); a.writeUInt32LE(fnr, 20);
  a.fill(0x20, 48, 68); // command options and additions 1-2: blanks
  return a;
}

function responseError(what, r) {
  const known = { 17: "the file does not exist or is not loaded", 48: "the file is locked or in use exclusively", 148: "the database is not active", 200: "security: access to this file is not allowed" };
  return new Error(`Adabas ${what} failed with response ${r.rsp}${r.sub ? `/${r.sub}` : ""}${known[r.rsp] ? ` (${known[r.rsp]})` : ""}.`);
}

async function withSession(c, fn) {
  requireCredentials(c);
  const s = new AdabasSession(c);
  await s.connect();
  const dbid = Number(c.dbid);
  try {
    const op = await s.call(newAcbx("OP", dbid), [{ id: "F", size: 1 }, { id: "R", size: 4, data: Buffer.from("ACC.") }]);
    if (op.rsp !== RSP.NORMAL) throw responseError("open", op);
    return await fn(s, dbid, Number(c.fileNumber));
  } finally {
    await s.call(newAcbx("CL", dbid), []).catch(() => {});
    s.close();
  }
}

// ---- Field table (LF) ------------------------------------------------------------------------------------------

const OPT = { UQ: 0x01, PE: 0x08, NU: 0x10, MU: 0x20, FI: 0x40, DE: 0x80 };

async function readFieldTable(s, dbid, fnr) {
  const a = newAcbx("LF", dbid, fnr);
  a[48] = 0x20; a[49] = 0x58; // option 2 'X': extended field table
  a.writeBigUInt64LE(1n, 0x18);
  const r = await s.call(a, [{ id: "F", size: 1, data: Buffer.from(".") }, { id: "R", size: 65536 }]);
  if (r.rsp !== RSP.NORMAL) throw responseError("reading the field table", r);
  const b = r.bufs[1].data;
  const fields = [];
  const special = [];
  let off = 16;
  while (off + 2 <= b.length) {
    const id = String.fromCharCode(b[off]); const len = b[off + 1];
    if (!len) break;
    const name = b.toString("latin1", off + 2, off + 4);
    if (id === "F") {
      fields.push({ name, format: String.fromCharCode(b[off + 4]), option: b[off + 5], option2: b[off + 6], level: b[off + 7], length: b.readUInt32LE(off + 12) });
    } else special.push({ kind: { S: "sub-descriptor", T: "super-descriptor", P: "phonetic", C: "collation", H: "hyper-descriptor", R: "referential" }[id] || id, name });
    off += len;
  }
  return { fields, special };
}

/** Elementary fields become columns; groups only structure them. A periodic group (PE) is one JSON column. */
function buildPlan(fields) {
  const plan = [];
  let pe = null;
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (pe && f.level <= pe.level) pe = null;
    if (f.format === " ") {
      // Everything inside a periodic group carries the PE flag too, so only a group outside one starts a new one;
      // a group nested inside just structures the periodic group's members.
      if (!pe && f.option & OPT.PE) { pe = { kind: "pe", name: f.name, level: f.level, members: [] }; plan.push(pe); }
      continue;
    }
    const item = { name: f.name, format: f.format, length: f.length, mu: !!(f.option & OPT.MU), lenBytes: f.option2 & 0x04 ? 4 : f.option2 & 0x08 ? 2 : 1, descriptor: !!(f.option & OPT.DE), unique: !!(f.option & OPT.UQ) };
    if (pe) pe.members.push(item);
    else plan.push({ kind: item.mu ? "mu" : item.lenBytes === 4 ? "lob" : "scalar", ...item });
  }
  return plan;
}

const fbField = (spec, f) => `${spec},${f.length},${f.format}`;

function formatBuffer(plan) {
  const parts = [];
  for (const p of plan) {
    if (p.kind === "scalar") parts.push(fbField(p.name, p));
    else if (p.kind === "lob") parts.push(`${p.name}L,4,B`, `${p.name}(1,${LOB_PREVIEW})`);
    else if (p.kind === "mu") parts.push(`${p.name}C,4,B`, fbField(`${p.name}1-N`, p));
    else {
      parts.push(`${p.name}C,4,B`);
      for (const m of p.members) if (!m.mu) parts.push(fbField(`${m.name}1-N`, m));
    }
  }
  return `${parts.join(",")}.`;
}

// ---- Value decoding -------------------------------------------------------------------------------------------

function text(buf) {
  const s = buf.toString("utf8");
  return (s.includes("�") ? buf.toString("latin1") : s).replace(/[\s\0]+$/, "");
}

function packed(buf) {
  let digits = "";
  for (let i = 0; i < buf.length; i++) {
    const hi = buf[i] >> 4; const lo = buf[i] & 15;
    digits += hi;
    if (i < buf.length - 1) digits += lo;
    else if (lo === 0x0d || lo === 0x0b) digits = `-${digits}`;
  }
  const v = BigInt(digits);
  return v <= BigInt(Number.MAX_SAFE_INTEGER) && v >= -BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString();
}

function unpacked(buf) {
  if (!buf.length) return null;
  const last = buf[buf.length - 1];
  const neg = last >= 0x70 && last <= 0x79; // ASCII-platform negative zoned digit
  let s = "";
  for (let i = 0; i < buf.length; i++) s += String((buf[i] & 0x0f) % 10);
  const v = BigInt(s) * (neg ? -1n : 1n);
  return v <= BigInt(Number.MAX_SAFE_INTEGER) && v >= -BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString();
}

function decode(f, buf) {
  switch (f.format) {
    case "A": case "W": return text(buf);
    case "P": return buf.length ? packed(buf) : null;
    case "U": return unpacked(buf);
    case "F": return buf.length === 1 ? buf.readInt8(0) : buf.length === 2 ? buf.readInt16LE(0) : buf.length === 4 ? buf.readInt32LE(0) : buf.length === 8 ? buf.readBigInt64LE(0).toString() : buf.toString("hex");
    case "B": return buf.length === 1 ? buf[0] : buf.length === 2 ? buf.readUInt16LE(0) : buf.length === 4 ? buf.readUInt32LE(0) : buf.toString("hex");
    case "G": return buf.length === 4 ? buf.readFloatLE(0) : buf.length === 8 ? buf.readDoubleLE(0) : null;
    default: return buf.toString("hex");
  }
}

function sqlTypeOf(f) {
  if (f.format === "F" || (f.format === "B" && f.length && f.length <= 4)) return "INTEGER";
  if (f.format === "G") return "REAL";
  if (f.format === "P" || f.format === "U") return "DECIMAL";
  return "TEXT";
}

class Reader {
  constructor(buf) { this.b = buf; this.o = 0; }
  count() { const v = this.b.readUInt32LE(this.o); this.o += 4; return v; }
  value(f) {
    let n = f.length;
    if (!n) {
      const w = f.lenBytes;
      const total = w === 1 ? this.b[this.o] : w === 2 ? this.b.readUInt16LE(this.o) : this.b.readUInt32LE(this.o);
      n = total - w; this.o += w;
    }
    const v = decode(f, this.b.subarray(this.o, this.o + n));
    this.o += n;
    return v;
  }
}

function parseRecord(plan, buf) {
  const r = new Reader(buf);
  const row = {};
  const peCounts = {};
  for (const p of plan) {
    if (p.kind === "scalar") row[p.name] = r.value(p);
    else if (p.kind === "lob") {
      const total = r.count();
      row[p.name] = decode(p, r.b.subarray(r.o, r.o + Math.min(total, LOB_PREVIEW)));
      row[`${p.name}_BYTES`] = total;
      r.o += LOB_PREVIEW;
    }
    else if (p.kind === "mu") { const n = r.count(); row[p.name] = Array.from({ length: n }, () => r.value(p)); }
    else {
      const n = r.count(); peCounts[p.name] = n;
      const occ = Array.from({ length: n }, () => ({}));
      for (const m of p.members) if (!m.mu) for (let i = 0; i < n; i++) occ[i][m.name] = r.value(m);
      row[p.name] = occ;
    }
  }
  return { row, peCounts };
}

/** Multi-value fields inside a periodic group need the group's count first: one extra read by ISN for those records. */
async function fillMuInPe(s, dbid, fnr, plan, isn, row, peCounts) {
  const parts = []; const order = [];
  for (const p of plan) {
    if (p.kind !== "pe") continue;
    for (const m of p.members) {
      if (!m.mu) continue;
      // Large objects inside a periodic group: only how many there are (their contents aren't read in table scans).
      for (let i = 1; i <= (peCounts[p.name] || 0); i++) { parts.push(`${m.name}${i}C,4,B`, ...(m.lenBytes === 4 ? [] : [fbField(`${m.name}${i}(1-N)`, m)])); order.push([p.name, i - 1, m]); }
    }
  }
  if (!parts.length) return;
  const a = newAcbx("L1", dbid, fnr);
  a.writeBigUInt64LE(BigInt(isn), 0x18);
  const fb = `${parts.join(",")}.`;
  let r;
  for (let size = 256 * 1024; ; size *= 8) {
    r = await s.call(a, [{ id: "F", size: fb.length, data: Buffer.from(fb, "latin1") }, { id: "R", size }]);
    if (r.rsp !== RSP.TOO_BIG || size >= MAX_RECORD_BUFFER) break;
  }
  if (r.rsp !== RSP.NORMAL) throw responseError(`reading record ${isn}`, r);
  const rd = new Reader(r.bufs[1].data);
  for (const [pe, idx, m] of order) { const n = rd.count(); row[pe][idx][m.name] = Array.from({ length: n }, () => (m.lenBytes === 4 ? null : rd.value(m))); }
}

function columnsOf(plan, names) {
  const nm = (n) => (names && names[n]) || n;
  return plan.flatMap((p) => (p.kind === "lob" ? [
    { name: nm(p.name), source: p.name, sqlType: "TEXT", kind: "lob", adabasFormat: `${p.format} (large object, first ${LOB_PREVIEW / 1024} KB)`, descriptor: false },
    { name: `${nm(p.name)}_BYTES`, source: `${p.name}_BYTES`, sqlType: "INTEGER", kind: "scalar", adabasFormat: "full size in bytes", descriptor: false },
  ] : [{ name: nm(p.name), source: p.name, sqlType: p.kind === "scalar" ? sqlTypeOf(p) : "TEXT", kind: p.kind, adabasFormat: p.kind === "pe" ? "PE" : `${p.format}${p.length || ""}`, descriptor: !!p.descriptor, members: p.kind === "pe" ? p.members.map((m) => nm(m.name) + (m.lenBytes === 4 ? " (large object: count only)" : "")) : undefined }]));
}

const tableNameOf = (c) => String(c.tableName || `FILE_${c.fileNumber}`);

// ---- Connector interface ---------------------------------------------------------------------------------------

export async function testConnection(credentials) {
  try {
    await withSession(credentials, async (s, dbid, fnr) => { await readFieldTable(s, dbid, fnr); });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export async function discoverMetadata(credentials) {
  return withSession(credentials, async (s, dbid, fnr) => {
    const { fields, special } = await readFieldTable(s, dbid, fnr);
    const plan = buildPlan(fields);
    const columns = columnsOf(plan, credentials.fieldNames);
    const uq = plan.find((p) => p.kind === "scalar" && p.unique);
    return {
      tables: [{
        name: tableNameOf(credentials),
        columns: columns.map(({ name, sqlType, kind, adabasFormat, descriptor, members }) => ({ name, sqlType, nullable: true, adabasFormat, descriptor, ...(kind === "mu" || kind === "pe" ? { repeating: kind === "pe" ? "periodic group (JSON array of objects)" : "multi-value (JSON array)", members } : {}) })),
        primaryKey: uq ? [(credentials.fieldNames && credentials.fieldNames[uq.name]) || uq.name] : undefined,
        adabasAttributes: { dbid, fileNumber: fnr, databaseVersion: s.dbVersion, specialDescriptors: special },
      }],
    };
  });
}

/** Physical-sequential read of the whole file (multifetch), then the query's SQL over it. */
export async function readAll(credentials, { maxScan = DEFAULT_MAX_SCAN } = {}) {
  return withSession(credentials, async (s, dbid, fnr) => {
    const { fields } = await readFieldTable(s, dbid, fnr);
    const plan = buildPlan(fields);
    const fb = Buffer.from(formatBuffer(plan), "latin1");
    const hasMuInPe = plan.some((p) => p.kind === "pe" && p.members.some((m) => m.mu));
    let rbSize = 256 * 1024;
    const lobs = plan.filter((p) => p.kind === "lob").length;
    let mf = lobs ? Math.max(1, Math.min(MULTIFETCH, Math.floor(rbSize / (lobs * LOB_PREVIEW + 4096)))) : MULTIFETCH;
    // A record that doesn't fit (large objects) restarts the scan with a fresh cursor: fewer records per call,
    // then a bigger buffer, up to 16 MB for one record.
    for (let attempt = 1; ; attempt++) {
      const rows = await scan(s, dbid, fnr, plan, fb, hasMuInPe, maxScan, mf, rbSize, `IN${String(attempt).padStart(2, "0")}`);
      if (rows) return { plan, rows };
      if (mf > 1) mf = Math.max(1, Math.floor(mf / 4));
      else if (rbSize < MAX_RECORD_BUFFER) rbSize = Math.min(MAX_RECORD_BUFFER, rbSize * 8);
      else throw new Error("A record in this Adabas file is larger than 16 MB and can't be read here.");
    }
  });
}

/** One physical-sequential pass. Returns the rows, or null when a record didn't fit the buffers. */
async function scan(s, dbid, fnr, plan, fb, hasMuInPe, maxScan, mf, rbSize, cid) {
  const a = newAcbx("L2", dbid, fnr);
  a.write(cid, 12, "latin1"); // command ID keeps the sequential position between calls
  a[48] = 0x4d; // 'M' multifetch
  const rows = [];
  try {
    for (;;) {
      a.writeBigUInt64LE(BigInt(mf), 0x20);
      const r = await s.call(a, [{ id: "F", size: fb.length, data: fb }, { id: "R", size: rbSize }, { id: "M", size: 4 + mf * 16 }]);
      if (r.rsp === RSP.EOF) return rows;
      if (r.rsp === RSP.TOO_BIG) return null;
      if (r.rsp !== RSP.NORMAL) throw responseError("reading", r);
      const rec = r.bufs[1].data; const mb = r.bufs[2].data;
      const n = mb.readUInt32LE(0);
      let off = 0;
      for (let i = 0; i < n; i++) {
        const len = mb.readUInt32LE(4 + i * 16); const rsp = mb.readUInt32LE(8 + i * 16); const isn = mb.readUInt32LE(12 + i * 16);
        if (rsp === RSP.EOF) return rows;
        if (rsp === RSP.TOO_BIG) return null;
        if (rsp !== RSP.NORMAL) throw responseError(`reading record ${isn}`, { rsp, sub: 0 });
        const { row, peCounts } = parseRecord(plan, rec.subarray(off, off + len));
        off += len;
        if (hasMuInPe) await fillMuInPe(s, dbid, fnr, plan, isn, row, peCounts);
        rows.push(row);
        if (rows.length > maxScan) throw new Error(`This Adabas file has more than ${maxScan} records. Raise maxScan for this data source, or read a smaller file.`);
      }
      if (n === 0) return rows;
    }
  } finally {
    const rc = newAcbx("RC", dbid, fnr); rc.write(cid, 12, "latin1");
    await s.call(rc, []).catch(() => {});
  }
}

export async function executeQuery(credentials, sql, params = [], limits = {}) {
  const startedAt = Date.now();
  const { plan, rows } = await readAll(credentials, { maxScan: Number(credentials.maxScan) || DEFAULT_MAX_SCAN });
  const columns = columnsOf(plan, credentials.fieldNames);
  const named = rows.map((r) => Object.fromEntries(columns.map((c) => [c.name, renameMembers(r[c.source], credentials.fieldNames)])));
  const out = runSqlOverRows({ tableName: tableNameOf(credentials), columns, rows: named, sql, limits });
  return { ...out, elapsedMs: Date.now() - startedAt, scanned: rows.length };
}

function renameMembers(v, names) {
  if (!names || !Array.isArray(v) || !v.length || typeof v[0] !== "object" || v[0] === null) return v;
  return v.map((o) => Object.fromEntries(Object.entries(o).map(([k, x]) => [names[k] || k, x])));
}

export async function health(credentials) {
  try {
    await withSession(credentials, async () => {});
    return { status: "CONNECTED" };
  } catch (err) {
    return { status: "SOURCE_UNAVAILABLE", detail: err.message };
  }
}
