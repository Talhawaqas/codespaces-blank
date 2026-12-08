// src/lib/legacyDataAccess/connectors/mainframeFile.js
//
// Mainframe record files: the way VSAM, IMS and RMS data is read outside the
// mainframe. The customer unloads the dataset (IDCAMS REPRO for VSAM, an IMS
// unload for IMS, CONVERT for RMS) or points us at an existing sequential
// dataset; this connector fetches it over SFTP or FTP/FTPS (including z/OS
// FTP, where 'HLQ.DATASET' names and SITE RDW keep variable records intact)
// and decodes every record with the customer's COBOL copybook (copybook.js).
//
//   { transport: "sftp" | "ftp" | "ftps", host, port?, username, password?, privateKey?,
//     path,                    // remote file, or a z/OS dataset name in quotes: 'PROD.CUSTOMER.UNLOAD'
//     copybook,                // COBOL copybook text (one 01 record, or one per IMS segment)
//     recordFormat = "F",      // F fixed | V each record has a 4-byte RDW | VB blocks (BDW) of RDW records
//     codepage = "cp037",      // cp037 | cp1140 | cp500 | cp273 | ascii | latin1
//     binarySize = "2-4-8", nativeByteOrder = "big", floatFormat?,   // COMP sizes, COMP-5/float order, hfp|ieee
//     tableName?, segmentField?, parents?,   // IMS: which field holds the segment code, and child -> parent segment
//     segments?: { "<code>": "<01 name>" } }
//
// Live VSAM or IMS access (CICS, IMS Connect, z/OS Connect) is NOT built: it
// needs a z/OS system to test against, and none is available. This connector
// is honest about that: it reads unloaded data, it does not talk to VSAM or IMS.
// Tested with files written by GnuCOBOL (IBM mode), EBCDIC files built with
// Python's cp037 codec, over a real SFTP server and a real FTP server.

import net from "node:net";
import tls from "node:tls";
import { Client } from "ssh2";
import { parseCopybook, decodeRecord } from "../copybook.js";
import { CODEPAGES } from "../codepages.js";
import { runSqlOverRows } from "./sqlOverRows.js";

const TIMEOUT_MS = 60000;
const DEFAULT_MAX_BYTES = 512 * 1024 * 1024;

export function isConfigured() { return true; }

export function capabilities() {
  return { read: true, write: false, transactions: false, cdc: false, metadataImport: true, joins: true, lob: false };
}

function requireCredentials(c) {
  const missing = ["transport", "host", "username", "path", "copybook"].filter((f) => !c?.[f]);
  if (missing.length) throw new Error(`mainframeFile connector requires credentials.${missing.join(", credentials.")}.`);
  if (!["sftp", "ftp", "ftps"].includes(c.transport)) throw new Error("transport must be sftp, ftp or ftps.");
  if (c.recordFormat && !["F", "V", "VB"].includes(c.recordFormat)) throw new Error("recordFormat must be F, V or VB.");
  if (c.codepage && !CODEPAGES.includes(c.codepage)) throw new Error(`codepage must be one of ${CODEPAGES.join(", ")}.`);
  if (!c.password && !c.privateKey) throw new Error("Give a password or a private key.");
}

const json = (v) => (typeof v === "string" && v.trim() ? JSON.parse(v) : v || undefined);
const cleanName = (s) => String(s).replace(/-/g, "_");

// ---- Layouts --------------------------------------------------------------------------------------------------

function layoutsOf(c) {
  const layouts = parseCopybook(c.copybook, { binarySize: c.binarySize });
  const segments = json(c.segments);
  if (layouts.length > 1 && !(c.segmentField && segments)) throw new Error("The copybook has several 01 records: give segmentField and segments (code -> 01 name) to tell them apart.");
  return { layouts, segments, parents: json(c.parents) || {} };
}

function tablesOf(c, { layouts, segments }) {
  if (layouts.length === 1 && !segments) return [{ name: String(c.tableName || cleanName(layouts[0].name)), layout: layouts[0] }];
  return layouts.map((l) => ({ name: cleanName(l.name), layout: l }));
}

function decodeOptions(c) {
  return { codepage: c.codepage || "cp037", nativeByteOrder: c.nativeByteOrder || "big", floatFormat: c.floatFormat };
}

// ---- Record framing -------------------------------------------------------------------------------------------

function* records(buf, c, fixedLength) {
  const fmt = c.recordFormat || "F";
  if (fmt === "F") {
    const len = Number(c.recordLength) || fixedLength;
    if (!len) throw new Error("Give recordLength for a fixed-length file.");
    if (buf.length % len) throw new Error(`The file is ${buf.length} bytes, not a whole number of ${len}-byte records. Check recordLength / recordFormat.`);
    for (let o = 0; o < buf.length; o += len) yield buf.subarray(o, o + len);
    return;
  }
  const rdws = function* (block, start, end) {
    let o = start;
    while (o + 4 <= end) {
      const len = block.readUInt16BE(o);
      if (len < 4 || o + len > end) throw new Error(`Bad record descriptor word at byte ${o}. Check recordFormat (V needs SITE RDW on z/OS FTP).`);
      yield block.subarray(o + 4, o + len);
      o += len;
    }
  };
  if (fmt === "V") { yield* rdws(buf, 0, buf.length); return; }
  let o = 0;
  while (o + 4 <= buf.length) {
    const blen = buf.readUInt16BE(o);
    if (blen < 8 || o + blen > buf.length) throw new Error(`Bad block descriptor word at byte ${o}.`);
    yield* rdws(buf, o + 4, o + blen);
    o += blen;
  }
}

function decodeFile(buf, c) {
  const parsed = layoutsOf(c);
  const tables = tablesOf(c, parsed);
  const opt = decodeOptions(c);
  const out = Object.fromEntries(tables.map((t) => [t.name, []]));
  const byLayout = Object.fromEntries(tables.map((t) => [t.layout.name, t]));
  const lastOf = {}; // segment layout -> last record number, for parent links
  let n = 0;
  const single = tables.length === 1 && !parsed.segments;
  const fixedLength = single ? tables[0].layout.unitSize : null;
  const segCol = c.segmentField ? cleanName(String(c.segmentField).toUpperCase()) : null;
  for (const rec of records(buf, c, fixedLength)) {
    n++;
    let t = tables[0];
    if (!single) {
      const code = decodeRecord(parsed.layouts[0], rec, opt).row[segCol];
      const name = parsed.segments[String(code ?? "").trim()];
      t = name && byLayout[String(name).toUpperCase()];
      if (!t) continue; // a segment type the copybook doesn't describe
    }
    const { row } = decodeRecord(t.layout, rec, opt);
    row._RECORD_NO = n;
    const parent = parsed.parents[t.layout.name] || parsed.parents[t.name];
    if (parent) row._PARENT_RECORD_NO = lastOf[String(parent).toUpperCase()] ?? null;
    lastOf[t.layout.name] = n;
    out[t.name].push(row);
  }
  return { tables, rows: out, parents: parsed.parents, recordCount: n };
}

function columnsOf(t, parents) {
  const cols = [...t.layout.columns.map(({ name, sqlType }) => ({ name, sqlType })), { name: "_RECORD_NO", sqlType: "INTEGER" }];
  if (parents && (parents[t.layout.name] || parents[t.name])) cols.push({ name: "_PARENT_RECORD_NO", sqlType: "INTEGER" });
  return cols;
}

// ---- Transports -----------------------------------------------------------------------------------------------

function fetchSftp(c, maxBytes) {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    const t = setTimeout(() => { conn.end(); reject(new Error("SFTP timed out.")); }, TIMEOUT_MS * 5);
    const fail = (e) => { clearTimeout(t); conn.end(); reject(e); };
    conn.on("ready", () => conn.sftp((err, sftp) => {
      if (err) return fail(err);
      sftp.stat(c.path, (e1, st) => {
        if (e1) return fail(new Error(`File not found: ${c.path}`));
        if (st.size > maxBytes) return fail(new Error(`The file is ${st.size} bytes, over the ${maxBytes}-byte limit for one query.`));
        const chunks = [];
        sftp.createReadStream(c.path).on("data", (d) => chunks.push(d)).on("error", fail).on("end", () => { clearTimeout(t); conn.end(); resolve(Buffer.concat(chunks)); });
      });
    })).on("error", fail).connect({
      host: c.host, port: Number(c.port) || 22, username: c.username, password: c.password || undefined, privateKey: c.privateKey || undefined, readyTimeout: TIMEOUT_MS,
    });
  });
}

/** A small FTP client: binary RETR in passive mode, explicit TLS for ftps, SITE RDW for z/OS variable records. */
class Ftp {
  constructor(c) { this.c = c; this.buf = ""; this.waiters = []; }
  attach(sock) {
    this.sock = sock;
    sock.setEncoding("latin1");
    sock.on("data", (d) => { this.buf += d; this.pump(); });
    sock.on("error", (e) => { this.err = e; this.pump(); });
    sock.on("close", () => { this.err = this.err || new Error("The FTP server closed the connection."); this.pump(); });
  }
  pump() {
    while (this.waiters.length) {
      const m = /^(\d{3}) [^\r\n]*\r?\n/m.exec(this.buf);
      if (!m) { if (this.err) this.waiters.shift().reject(this.err); return; }
      const text = this.buf.slice(0, m.index + m[0].length);
      this.buf = this.buf.slice(m.index + m[0].length);
      this.waiters.shift().resolve({ code: Number(m[1]), text: text.trim() });
    }
  }
  reply() { return new Promise((resolve, reject) => { this.waiters.push({ resolve, reject }); this.pump(); }); }
  async cmd(line, ok) {
    this.sock.write(`${line}\r\n`);
    const r = await this.reply();
    if (ok && !ok.includes(Math.floor(r.code / 100))) throw new Error(`FTP ${line.split(" ")[0] === "PASS" ? "PASS ****" : line}: ${r.text}`);
    return r;
  }
}

async function fetchFtp(c, maxBytes) {
  const host = c.host; const port = Number(c.port) || 21;
  const ftp = new Ftp(c);
  const plain = await new Promise((resolve, reject) => { const s = net.connect({ host, port }, () => resolve(s)); s.once("error", reject); s.setTimeout(TIMEOUT_MS, () => s.destroy(new Error("FTP timed out."))); });
  ftp.attach(plain);
  try {
    const hello = await ftp.reply();
    if (hello.code !== 220) throw new Error(`FTP server said: ${hello.text}`);
    if (c.transport === "ftps") {
      await ftp.cmd("AUTH TLS", [2]);
      plain.removeAllListeners("data");
      const secure = tls.connect({ socket: plain, servername: host, rejectUnauthorized: c.tlsVerify !== false });
      await new Promise((resolve, reject) => { secure.once("secureConnect", resolve); secure.once("error", reject); });
      ftp.attach(secure);
    }
    const u = await ftp.cmd(`USER ${c.username}`, [2, 3]);
    if (u.code === 331) await ftp.cmd(`PASS ${c.password}`, [2]);
    if (c.transport === "ftps") { await ftp.cmd("PBSZ 0", [2]); await ftp.cmd("PROT P", [2]); }
    await ftp.cmd("TYPE I", [2]);
    if ((c.recordFormat === "V" || c.recordFormat === "VB") && /^'.*'$/.test(c.path)) await ftp.cmd("SITE RDW", [2]); // z/OS keeps the RDWs
    const pasv = await ftp.cmd("PASV", [2]);
    const m = /(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/.exec(pasv.text);
    if (!m) throw new Error(`Unexpected PASV reply: ${pasv.text}`);
    const dport = Number(m[5]) * 256 + Number(m[6]);
    // Connect to the control host, not the address in the reply (servers behind NAT give private addresses).
    let data = await new Promise((resolve, reject) => { const s = net.connect({ host, port: dport }, () => resolve(s)); s.once("error", reject); });
    const chunks = []; let size = 0;
    const done = new Promise((resolve, reject) => {
      const attach = (s) => {
        s.on("data", (d) => { size += d.length; if (size > maxBytes) { s.destroy(); reject(new Error(`The file is over the ${maxBytes}-byte limit for one query.`)); } else chunks.push(d); });
        s.on("end", resolve); s.on("error", reject);
      };
      if (c.transport === "ftps") {
        data = tls.connect({ socket: data, servername: host, rejectUnauthorized: c.tlsVerify !== false, session: ftp.sock.getSession?.() });
      }
      attach(data);
    });
    const r = await ftp.cmd(`RETR ${c.path}`, [1, 2]);
    await done;
    if (Math.floor(r.code / 100) === 1) { const fin = await ftp.reply(); if (Math.floor(fin.code / 100) !== 2) throw new Error(`FTP transfer failed: ${fin.text}`); }
    await ftp.cmd("QUIT").catch(() => {});
    return Buffer.concat(chunks);
  } finally {
    ftp.sock.destroy();
  }
}

async function fetchFile(c) {
  requireCredentials(c);
  const maxBytes = Number(c.maxBytes) || DEFAULT_MAX_BYTES;
  return c.transport === "sftp" ? fetchSftp(c, maxBytes) : fetchFtp(c, maxBytes);
}

// ---- Connector interface --------------------------------------------------------------------------------------

export async function testConnection(credentials) {
  try {
    requireCredentials(credentials);
    layoutsOf(credentials); // a copybook mistake is reported before any transfer
    const buf = await fetchFile(credentials);
    const { recordCount } = decodeFile(buf, credentials);
    return { ok: true, detail: `${recordCount} records` };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export async function discoverMetadata(credentials) {
  requireCredentials(credentials);
  const parsed = layoutsOf(credentials);
  return {
    tables: tablesOf(credentials, parsed).map((t) => ({
      name: t.name,
      columns: columnsOf(t, parsed.parents).map((col) => ({ name: col.name, sqlType: col.sqlType, nullable: true, ...(t.layout.columns.find((x) => x.name === col.name)?.json ? { repeating: "OCCURS (JSON array)" } : {}) })),
      primaryKey: ["_RECORD_NO"],
      recordAttributes: { recordFormat: credentials.recordFormat || "F", recordLength: t.layout.unitSize, codepage: credentials.codepage || "cp037" },
    })),
  };
}

export async function executeQuery(credentials, sql, params = [], limits = {}) {
  const startedAt = Date.now();
  const buf = await fetchFile(credentials);
  const { tables, rows, parents, recordCount } = decodeFile(buf, credentials);
  // Every table of the file is loaded, so a query can join an IMS child segment to its parent.
  const result = runSqlOverRows({ tables: tables.map((t) => ({ tableName: t.name, columns: columnsOf(t, parents), rows: rows[t.name] })), sql, limits });
  return { ...result, elapsedMs: Date.now() - startedAt, scanned: recordCount };
}

export async function health(credentials) {
  const r = await testConnection(credentials);
  return r.ok ? { status: "CONNECTED" } : { status: "SOURCE_UNAVAILABLE", detail: r.error };
}

export { decodeFile };
