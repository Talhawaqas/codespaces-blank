// src/lib/legacyDataAccess/copybook.js
//
// COBOL copybook -> record layout -> decoded rows. This is how mainframe data
// is read outside the mainframe: VSAM datasets unloaded with IDCAMS REPRO, IMS
// databases unloaded to sequential files, RMS files on OpenVMS. The copybook
// is the record's own definition, written by the customer's COBOL programs.
//
// Supported: levels 01-49 (77 as 01; 66/88 ignored), FILLER, PIC X/A/9/S/V
// with repeat counts, edited numeric pictures (read as text), USAGE DISPLAY,
// COMP / COMP-4 / BINARY / COMP-5, COMP-3 / PACKED-DECIMAL, COMP-1 / COMP-2,
// SIGN LEADING / TRAILING [SEPARATE], OCCURS n, OCCURS n TO m DEPENDING ON,
// REDEFINES, fixed-format (columns 8-72) and free-format source.
// Not supported, and refused with a clear message: P scaling, USAGE INDEX /
// POINTER, SYNC alignment, NATIONAL (N) pictures.
//
// Tested against records written by a real COBOL compiler (GnuCOBOL 3.1 in
// IBM mode) and EBCDIC records built with Python's standard cp037 codec;
// see test/legacy-copybook.test.mjs.

import { decodeText, encodeChar, isEbcdic } from "./codepages.js";

// ---- Parsing --------------------------------------------------------------------------------------------------

function sourceText(src) {
  const lines = String(src).replace(/\r/g, "").split("\n");
  const fixed = lines.filter((l) => l.trim()).every((l) => l.length < 7 || /^[0-9 A-Za-z]{6}[ *\/-]/.test(l) && /^[0-9 ]{6}/.test(l));
  const out = [];
  for (const raw of lines) {
    if (fixed) {
      const ind = raw[6];
      if (ind === "*" || ind === "/") continue;
      out.push(raw.slice(7, 72));
    } else {
      const i = raw.indexOf("*>");
      const l = i >= 0 ? raw.slice(0, i) : raw;
      if (/^\s*\*/.test(l)) continue;
      out.push(l);
    }
  }
  return out.join(" ");
}

function tokenize(sentence) {
  const toks = [];
  const re = /'([^']|'')*'|"([^"]|"")*"|[^\s]+/g;
  let m;
  while ((m = re.exec(sentence))) toks.push(m[0]);
  return toks;
}

/** Splits on the period that ends an entry (a period followed by whitespace or the end, outside quotes). */
function sentences(text) {
  const out = []; let cur = ""; let q = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; cur += c; continue; }
    if (c === "." && (i === text.length - 1 || /\s/.test(text[i + 1]))) { if (cur.trim()) out.push(cur.trim()); cur = ""; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const USAGES = { DISPLAY: "display", COMP: "binary", "COMP-4": "binary", BINARY: "binary", COMPUTATIONAL: "binary", "COMPUTATIONAL-4": "binary", "COMP-5": "native", "COMPUTATIONAL-5": "native", "COMP-3": "packed", "COMPUTATIONAL-3": "packed", "PACKED-DECIMAL": "packed", "COMP-1": "float4", "COMPUTATIONAL-1": "float4", "COMP-2": "float8", "COMPUTATIONAL-2": "float8" };

function parseEntry(toks) {
  const e = { level: Number(toks[0]), name: "FILLER", usage: null, pic: null, occurs: null, redefines: null, sign: null };
  let i = 1;
  if (toks[i] && !/^(PIC|PICTURE|REDEFINES|OCCURS|USAGE|VALUE|VALUES|SIGN|COMP|BINARY|PACKED-DECIMAL|DISPLAY|SYNC|SYNCHRONIZED|JUST|JUSTIFIED|BLANK|EXTERNAL|GLOBAL)$/i.test(toks[i]) && !USAGES[toks[i].toUpperCase()]) e.name = toks[i++].toUpperCase();
  while (i < toks.length) {
    const t = toks[i].toUpperCase();
    if (t === "PIC" || t === "PICTURE") { i++; if (toks[i]?.toUpperCase() === "IS") i++; e.pic = toks[i++].toUpperCase(); }
    else if (t === "REDEFINES") { e.redefines = toks[i + 1].toUpperCase(); i += 2; }
    else if (t === "OCCURS") {
      const min = Number(toks[i + 1]); i += 2;
      let max = min; let dependsOn = null;
      if (toks[i]?.toUpperCase() === "TO") { max = Number(toks[i + 1]); i += 2; }
      if (toks[i]?.toUpperCase() === "TIMES") i++;
      if (toks[i]?.toUpperCase() === "DEPENDING") { i++; if (toks[i]?.toUpperCase() === "ON") i++; dependsOn = toks[i++].toUpperCase(); }
      e.occurs = { min, max, dependsOn };
    } else if (t === "USAGE") { i++; if (toks[i]?.toUpperCase() === "IS") i++; }
    else if (USAGES[t]) { e.usage = USAGES[t]; i++; }
    else if (t === "SIGN") {
      i++; if (toks[i]?.toUpperCase() === "IS") i++;
      const pos = toks[i++].toUpperCase();
      let separate = false;
      if (toks[i]?.toUpperCase() === "SEPARATE") { separate = true; i++; if (toks[i]?.toUpperCase() === "CHARACTER") i++; }
      e.sign = { leading: pos === "LEADING", separate };
    } else if (t === "LEADING" || t === "TRAILING") {
      i++; let separate = false;
      if (toks[i]?.toUpperCase() === "SEPARATE") { separate = true; i++; if (toks[i]?.toUpperCase() === "CHARACTER") i++; }
      e.sign = { leading: t === "LEADING", separate };
    } else if (t === "SYNC" || t === "SYNCHRONIZED") throw new Error(`${e.name}: SYNC alignment is not supported. Remove SYNC or give the copybook without it.`);
    else if (t === "INDEX" || t === "POINTER") throw new Error(`${e.name}: USAGE ${t} is not supported.`);
    else if (t === "VALUE" || t === "VALUES") break; // the rest of the entry is the literal(s)
    else if (t === "INDEXED" || t === "ASCENDING" || t === "DESCENDING") break; // table keys/indexes don't change the layout
    else i++;
  }
  return e;
}

function analysePic(pic, name) {
  const expanded = pic.replace(/(.)\((\d+)\)/g, (_, c, n) => c.repeat(Number(n)));
  if (/N/.test(expanded)) throw new Error(`${name}: NATIONAL (PIC N) data is not supported.`);
  if (/P/.test(expanded)) throw new Error(`${name}: P scaling in PIC ${pic} is not supported.`);
  if (/[XA]/.test(expanded)) return { kind: "alnum", length: expanded.length };
  if (/^S?9*(V9*)?$/.test(expanded)) {
    const [intPart, frac = ""] = expanded.replace("S", "").split("V");
    return { kind: "numeric", digits: intPart.length + frac.length, scale: frac.length, signed: expanded.startsWith("S") };
  }
  // Edited numeric (Z, *, +, -, CR, DB, ., ,, $, B, 0, /): stored as the printed text.
  return { kind: "edited", length: expanded.replace(/CR|DB/g, "..").length };
}

function binaryBytes(digits, binarySize) {
  if (binarySize === "1-2-4-8" && digits <= 2) return 1;
  return digits <= 4 ? 2 : digits <= 9 ? 4 : 8;
}

/** Parses a copybook into one layout per 01 record. options: { binarySize: "2-4-8" | "1-2-4-8" } */
export function parseCopybook(src, options = {}) {
  const binarySize = options.binarySize === "1-2-4-8" ? "1-2-4-8" : "2-4-8";
  const entries = sentences(sourceText(src)).map(tokenize).filter((t) => /^\d+$/.test(t[0])).map(parseEntry).filter((e) => e.level !== 66 && e.level !== 88);
  if (!entries.length) throw new Error("No COBOL record entries found in the copybook.");
  const records = [];
  const stack = [];
  for (const e of entries) {
    const level = e.level === 77 ? 1 : e.level;
    if (level < 1 || level > 49) throw new Error(`Unexpected level ${e.level} for ${e.name}.`);
    const node = { name: e.name, level, occurs: e.occurs, redefines: e.redefines, children: [] };
    if (e.pic || e.usage === "float4" || e.usage === "float8") {
      const usage = e.usage || "display";
      if (usage === "float4" || usage === "float8") Object.assign(node, { type: usage, size: usage === "float4" ? 4 : 8 });
      else {
        const p = analysePic(e.pic, e.name);
        if (p.kind !== "numeric" && usage !== "display") throw new Error(`${e.name}: PIC ${e.pic} can't be ${usage === "packed" ? "COMP-3" : "binary"}.`);
        if (p.kind === "alnum" || p.kind === "edited") Object.assign(node, { type: p.kind, size: p.length });
        else if (usage === "display") Object.assign(node, { type: "zoned", digits: p.digits, scale: p.scale, signed: p.signed, sign: e.sign, size: p.digits + (e.sign?.separate ? 1 : 0) });
        else if (usage === "packed") Object.assign(node, { type: "packed", digits: p.digits, scale: p.scale, signed: p.signed, size: Math.floor(p.digits / 2) + 1 });
        else Object.assign(node, { type: usage === "native" ? "native" : "binary", digits: p.digits, scale: p.scale, signed: p.signed, size: binaryBytes(p.digits, binarySize) });
      }
    }
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    if (level === 1) records.push(node);
    else {
      if (!stack.length) throw new Error(`${e.name} (level ${e.level}) has no 01 record above it.`);
      const parent = stack[stack.length - 1];
      if (parent.type) throw new Error(`${parent.name} has a PIC but also subordinate items.`);
      parent.children.push(node);
    }
    stack.push(node);
  }
  for (const r of records) {
    if (!r.type && !r.children.length) throw new Error(`${r.name} has no PIC and no fields.`);
    fixedSize(r);
    assignColumns(r);
  }
  return records;
}

/** Size of a node with every OCCURS at its maximum (the record length of a fixed-length layout). */
function fixedSize(node) {
  let one;
  if (node.type) one = node.size;
  else {
    let off = 0; let end = 0; const starts = {};
    for (const c of node.children) {
      const start = c.redefines ? starts[c.redefines] : off;
      if (start === undefined) throw new Error(`${c.name} REDEFINES ${c.redefines}, which isn't an earlier item at the same level.`);
      starts[c.name] = start;
      const sz = fixedSize(c);
      if (!c.redefines) off = start + sz;
      end = Math.max(end, start + sz, off);
    }
    one = end;
  }
  node.unitSize = one;
  return one * (node.occurs ? node.occurs.max : 1);
}

/** Column names: elementary items (and OCCURS items as one JSON column), COBOL names with - -> _, made unique. */
function assignColumns(record) {
  const leaves = [];
  const walk = (n, path, inOccurs) => {
    const p = [...path, n.name];
    if (n.name !== "FILLER" && (n.occurs || n.type) && !inOccurs) leaves.push({ node: n, path: p });
    if (!n.type) for (const c of n.children) walk(c, p, inOccurs || !!n.occurs);
  };
  for (const c of record.type ? [record] : record.children) walk(c, [record.name], false);
  const clean = (s) => s.replace(/-/g, "_");
  const used = new Set();
  for (const l of leaves) {
    let k = 1; let name = clean(l.node.name);
    while (used.has(name) && k < l.path.length) { k++; name = clean(l.path.slice(-k).join("_")); }
    used.add(name);
    l.node.column = name;
  }
  record.columns = leaves.map((l) => ({ name: l.node.column, sqlType: sqlType(l.node), cobol: l.node.name, json: !!l.node.occurs || !l.node.type }));
}

function sqlType(n) {
  if (n.occurs || !n.type) return "TEXT";
  if (n.type === "float4" || n.type === "float8") return "REAL";
  if (["zoned", "packed", "binary", "native"].includes(n.type)) return n.scale ? "DECIMAL" : "INTEGER";
  return "TEXT";
}

// ---- Decoding -------------------------------------------------------------------------------------------------

function withScale(digits, negative, scale) {
  // digits: string of decimal digits
  const v = digits.replace(/^0+(?=\d)/, "");
  if (!scale) {
    const big = BigInt(v) * (negative ? -1n : 1n);
    return big <= BigInt(Number.MAX_SAFE_INTEGER) && big >= -BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : big.toString();
  }
  const padded = v.padStart(scale + 1, "0");
  const s = `${negative ? "-" : ""}${padded.slice(0, -scale)}.${padded.slice(-scale)}`;
  return padded.length <= 15 ? Number(s) : s;
}

function decodeZoned(buf, n, cp) {
  const ebc = isEbcdic(cp);
  let bytes = buf; let negative = false;
  if (n.sign?.separate) {
    const sb = n.sign.leading ? bytes[0] : bytes[bytes.length - 1];
    negative = sb === encodeChar("-", cp);
    bytes = n.sign.leading ? bytes.subarray(1) : bytes.subarray(0, bytes.length - 1);
  }
  let digits = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    const signByte = n.signed && !n.sign?.separate && (n.sign?.leading ? i === 0 : i === bytes.length - 1);
    if (ebc) {
      const zone = b >> 4; const d = b & 15;
      if (d > 9) return null;
      if (signByte) { if (zone === 0xd || zone === 0xb) negative = true; else if (![0xc, 0xf, 0xa, 0xe].includes(zone)) return null; }
      else if (zone !== 0xf) { if (b === 0x40) { digits += "0"; continue; } return null; }
      digits += d;
    } else if (signByte && !(b >= 0x30 && b <= 0x39)) {
      // ASCII overpunch conventions: 0x70-0x79 (GnuCOBOL / Micro Focus), {A-I = +0..9, }J-R = -0..9
      if (b >= 0x70 && b <= 0x79) { negative = true; digits += b - 0x70; }
      else if (b === 0x7b) digits += "0";
      else if (b >= 0x41 && b <= 0x49) digits += b - 0x40;
      else if (b === 0x7d) { negative = true; digits += "0"; }
      else if (b >= 0x4a && b <= 0x52) { negative = true; digits += b - 0x49; }
      else return null;
    } else if (b >= 0x30 && b <= 0x39) digits += b - 0x30;
    else if (b === 0x20) digits += "0";
    else return null;
  }
  return digits.length ? withScale(digits, negative, n.scale) : null;
}

function decodePacked(buf, n) {
  let digits = "";
  for (let i = 0; i < buf.length; i++) {
    const hi = buf[i] >> 4; const lo = buf[i] & 15;
    if (hi > 9) return null;
    digits += hi;
    if (i < buf.length - 1) { if (lo > 9) return null; digits += lo; }
    else if (lo <= 9) return null;
    else if (lo === 0xd || lo === 0xb) return withScale(digits, true, n.scale);
  }
  return withScale(digits, false, n.scale);
}

function decodeBinary(buf, n, littleEndian) {
  const sz = buf.length; let v;
  if (sz === 1) v = BigInt(n.signed ? buf.readInt8(0) : buf[0]);
  else if (sz === 2) v = BigInt(n.signed ? (littleEndian ? buf.readInt16LE(0) : buf.readInt16BE(0)) : (littleEndian ? buf.readUInt16LE(0) : buf.readUInt16BE(0)));
  else if (sz === 4) v = BigInt(n.signed ? (littleEndian ? buf.readInt32LE(0) : buf.readInt32BE(0)) : (littleEndian ? buf.readUInt32LE(0) : buf.readUInt32BE(0)));
  else v = n.signed ? (littleEndian ? buf.readBigInt64LE(0) : buf.readBigInt64BE(0)) : (littleEndian ? buf.readBigUInt64LE(0) : buf.readBigUInt64BE(0));
  const neg = v < 0n;
  return withScale((neg ? -v : v).toString(), neg, n.scale);
}

/** IBM hexadecimal floating point (mainframe COMP-1 / COMP-2). */
function decodeHfp(buf) {
  const neg = buf[0] & 0x80; const exp = (buf[0] & 0x7f) - 64;
  let frac = 0;
  for (let i = 1; i < buf.length; i++) frac = frac * 256 + buf[i];
  const v = (frac / 2 ** (8 * (buf.length - 1))) * 16 ** exp;
  return neg ? -v : v;
}

function decodeLeaf(n, buf, opt) {
  switch (n.type) {
    case "alnum": case "edited": return decodeText(buf, opt.codepage).replace(/[ \0]+$/, "");
    case "zoned": return decodeZoned(buf, n, opt.codepage);
    case "packed": return decodePacked(buf, n);
    case "binary": return decodeBinary(buf, n, false);
    case "native": return decodeBinary(buf, n, opt.nativeLittleEndian);
    case "float4": case "float8":
      if (opt.floatFormat === "hfp") return decodeHfp(buf);
      return n.type === "float4" ? (opt.nativeLittleEndian ? buf.readFloatLE(0) : buf.readFloatBE(0)) : (opt.nativeLittleEndian ? buf.readDoubleLE(0) : buf.readDoubleBE(0));
    default: return null;
  }
}

/** Decodes one item starting at `off`. Returns [value, bytesUsed]. `scope` holds values seen so far (for DEPENDING ON). */
function decodeNode(n, buf, off, opt, scope) {
  const count = n.occurs ? (n.occurs.dependsOn ? Math.max(0, Math.min(n.occurs.max, Number(scope[n.occurs.dependsOn]) || 0)) : n.occurs.max) : 1;
  const one = (o) => {
    if (n.type) {
      const v = o + n.size <= buf.length ? decodeLeaf(n, buf.subarray(o, o + n.size), opt) : null;
      return [v, n.size];
    }
    const obj = {}; let cur = o; let end = o; const starts = {};
    for (const c of n.children) {
      const start = c.redefines ? starts[c.redefines] : cur;
      starts[c.name] = start;
      const [v, used] = decodeNode(c, buf, start, opt, scope);
      if (c.type && !c.occurs) scope[c.name] = v;
      if (c.name !== "FILLER") {
        if (v && typeof v === "object" && !Array.isArray(v) && !c.occurs) Object.assign(obj, v);
        else obj[c.name.replace(/-/g, "_")] = v;
      }
      if (!c.redefines) cur = start + used;
      end = Math.max(end, start + used, cur);
    }
    return [obj, end - o];
  };
  if (!n.occurs) return one(off);
  const arr = []; let used = 0;
  for (let i = 0; i < count; i++) { const [v, u] = one(off + used); arr.push(v); used += u; }
  if (!n.occurs.dependsOn) used = n.unitSize * n.occurs.max;
  return [arr, used];
}

/** Decodes one record with a parsed layout into a flat row keyed by column name. */
export function decodeRecord(layout, buf, options = {}) {
  const opt = { codepage: options.codepage || "cp037", nativeLittleEndian: options.nativeByteOrder === "little", floatFormat: options.floatFormat || (isEbcdic(options.codepage || "cp037") ? "hfp" : "ieee") };
  const scope = {};
  const row = {};
  const put = (n, v) => { if (n.column) row[n.column] = v; };
  const walk = (n, off) => {
    if (n.occurs || n.type) { const [v, used] = decodeNode(n, buf, off, opt, scope); put(n, v); if (n.type && !n.occurs) scope[n.name] = v; return used; }
    let cur = off; let end = off; const starts = {};
    for (const c of n.children) {
      const start = c.redefines ? starts[c.redefines] : cur;
      starts[c.name] = start;
      const used = walk(c, start);
      if (!c.redefines) cur = start + used;
      end = Math.max(end, start + used, cur);
    }
    return end - off;
  };
  return { row, length: walk(layout, 0) };
}
