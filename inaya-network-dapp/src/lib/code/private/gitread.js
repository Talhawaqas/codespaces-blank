// src/lib/code/private/gitread.js -- reads git packs on the customer's device: files, history, compare and search.
// No network, no dependencies. Bytes in, answers out. Used by the web page; the command line uses git itself.
const td = new TextDecoder();
const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DX = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
function table(lengths) { // one flat lookup: reversed code bits -> (symbol << 4 | length)
  let max = 1; const count = new Uint16Array(16); for (const l of lengths) { count[l]++; if (l > max) max = l; } count[0] = 0;
  const next = new Uint16Array(16); for (let i = 1, c = 0; i < 16; i++) { c = (c + count[i - 1]) << 1; next[i] = c; }
  const t = new Uint16Array(1 << max);
  for (let s = 0; s < lengths.length; s++) { const l = lengths[s]; if (!l) continue; let c = next[l]++, r = 0; for (let i = 0; i < l; i++) { r = (r << 1) | (c & 1); c >>= 1; } for (; r < t.length; r += 1 << l) t[r] = (s << 4) | l; }
  return { t, max };
}
let FIXED;
/** Inflates one zlib stream whose output size is known (git records it). Returns { out, end } with end = next byte. */
export function inflate(src, at, size) {
  const out = new Uint8Array(size); let p = at + 2, o = 0, buf = 0, n = 0;
  const bits = (k) => { while (n < k) { if (p >= src.length) throw new Error("Pack data ends early."); buf |= src[p++] << n; n += 8; } const v = buf & ((1 << k) - 1); buf >>>= k; n -= k; return v; };
  const sym = ({ t, max }) => { while (n < max && p < src.length && n <= 16) { buf |= src[p++] << n; n += 8; } const e = t[buf & ((1 << max) - 1)], l = e & 15; if (!l || l > n) throw new Error("Pack data is damaged."); buf >>>= l; n -= l; return e >> 4; };
  for (let last = 0; !last;) {
    last = bits(1); const type = bits(2);
    if (type === 0) {
      p -= n >> 3; buf = 0; n = 0; const len = src[p] | (src[p + 1] << 8); p += 4;
      if (o + len > size || p + len > src.length) throw new Error("Pack data is damaged."); out.set(src.subarray(p, p + len), o); p += len; o += len; continue;
    }
    if (type === 3) throw new Error("Pack data is damaged.");
    let lit, dist;
    if (type === 1) { if (!FIXED) { const l = new Uint8Array(288).fill(8); l.fill(9, 144, 256); l.fill(7, 256, 280); FIXED = [table(l), table(new Uint8Array(30).fill(5))]; } [lit, dist] = FIXED; }
    else {
      const hl = bits(5) + 257, hd = bits(5) + 1, hc = bits(4) + 4; const cl = new Uint8Array(19); for (let i = 0; i < hc; i++) cl[ORDER[i]] = bits(3);
      const ct = table(cl); const all = new Uint8Array(hl + hd);
      for (let i = 0; i < hl + hd;) { const s = sym(ct); if (s < 16) all[i++] = s; else { const v = s === 16 ? all[i - 1] : 0; let r = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); while (r--) all[i++] = v; } }
      lit = table(all.subarray(0, hl)); dist = table(all.subarray(hl));
    }
    for (;;) {
      const s = sym(lit); if (s === 256) break;
      if (s < 256) { if (o >= size) throw new Error("Pack data is damaged."); out[o++] = s; continue; }
      const len = LB[s - 257] + bits(LX[s - 257]); const d = sym(dist); let from = o - DB[d] - bits(DX[d]);
      if (from < 0 || o + len > size) throw new Error("Pack data is damaged."); for (let i = 0; i < len; i++) out[o++] = out[from++];
    }
  }
  if (o !== size) throw new Error("Pack data is damaged.");
  return { out, end: p - (n >> 3) + 4 };
}

const TYPES = { 1: "commit", 2: "tree", 3: "blob", 4: "tag" };
const hex = (b) => { let s = ""; for (const x of b) s += (x < 16 ? "0" : "") + x.toString(16); return s; };
async function oidOf(type, data) { const h = new TextEncoder().encode(`${type} ${data.length}\0`); const all = new Uint8Array(h.length + data.length); all.set(h); all.set(data, h.length); return hex(new Uint8Array(await crypto.subtle.digest("SHA-1", all))); }
function patch(base, d) {
  let p = 0; const num = () => { let v = 0, s = 1, b; do { b = d[p++]; v += (b & 127) * s; s *= 128; } while (b & 128); return v; };
  if (num() !== base.length) throw new Error("Pack data is damaged."); const out = new Uint8Array(num()); let o = 0;
  while (p < d.length) {
    const c = d[p++];
    if (c & 128) { let off = 0, len = 0; for (let i = 0; i < 4; i++) if (c & (1 << i)) off += d[p++] * 2 ** (8 * i); for (let i = 0; i < 3; i++) if (c & (16 << i)) len += d[p++] << (8 * i); len ||= 0x10000; out.set(base.subarray(off, off + len), o); o += len; }
    else { out.set(d.subarray(p, p + c), o); p += c; o += c; }
  }
  if (o !== out.length) throw new Error("Pack data is damaged."); return out;
}

/** All objects of a project, from its packs in order. */
export class GitObjects {
  constructor() { this.index = new Map(); this.cache = new Map(); this.held = 0; }
  has(oid) { return this.index.has(oid); }
  #keep(oid, o) { if (o.data.length > 4e6) return; this.cache.set(oid, o); this.held += o.data.length; while (this.held > 64e6) { const [k, v] = this.cache.entries().next().value; this.cache.delete(k); this.held -= v.data.length; } }
  #header(pack, at) { let p = at, b = pack[p++]; const type = (b >> 4) & 7; let size = b & 15, m = 16; while (b & 128) { b = pack[p++]; size += (b & 127) * m; m *= 128; } let base; if (type === 6) { b = pack[p++]; let off = b & 127; while (b & 128) { b = pack[p++]; off = (off + 1) * 128 + (b & 127); } base = at - off; } else if (type === 7) { base = hex(pack.subarray(p, p + 20)); p += 20; } return { type, size, base, p }; }
  async addPack(pack, onProgress) {
    if (td.decode(pack.subarray(0, 4)) !== "PACK") throw new Error("This isn't a git pack.");
    const n = new DataView(pack.buffer, pack.byteOffset).getUint32(8); let at = 12; const byOffset = new Map(); const waiting = [];
    for (let i = 0; i < n; i++) {
      const h = this.#header(pack, at); const { out, end } = inflate(pack, h.p, h.size); const start = at; at = end;
      const e = { pack, at: start }; let obj;
      if (TYPES[h.type]) obj = { type: TYPES[h.type], data: out };
      else { const b = h.type === 6 ? byOffset.get(h.base) : h.base; const base = b && this.index.has(b) ? this.read(b) : null; if (!base) { waiting.push({ e, h, start }); continue; } obj = { type: base.type, data: patch(base.data, out) }; }
      const oid = await oidOf(obj.type, obj.data); byOffset.set(start, oid); if (!this.index.has(oid)) this.index.set(oid, e); this.#keep(oid, obj);
      if (i % 500 === 0) onProgress?.(i / n);
    }
    for (let left = waiting; left.length;) { // deltas whose base came later in the pack
      const again = [];
      for (const w of left) { const b = w.h.type === 6 ? byOffset.get(w.h.base) : w.h.base; if (!b || !this.index.has(b)) { again.push(w); continue; } const base = this.read(b); const obj = { type: base.type, data: patch(base.data, inflate(pack, w.h.p, w.h.size).out) }; const oid = await oidOf(obj.type, obj.data); byOffset.set(w.start, oid); this.index.set(oid, w.e); this.#keep(oid, obj); }
      if (again.length === left.length) throw new Error("Part of this project is missing."); left = again;
    }
    for (const [off, oid] of byOffset) (pack.oids ||= new Map()).set(off, oid);
  }
  read(oid) {
    const c = this.cache.get(oid); if (c) return c; const e = this.index.get(oid); if (!e) throw new Error("Part of this project is missing.");
    const h = this.#header(e.pack, e.at); const { out } = inflate(e.pack, h.p, h.size); let o;
    if (TYPES[h.type]) o = { type: TYPES[h.type], data: out }; else { const base = this.read(h.type === 6 ? e.pack.oids.get(h.base) : h.base); o = { type: base.type, data: patch(base.data, out) }; }
    this.#keep(oid, o); return o;
  }
  commit(oid) {
    let o = this.read(oid); while (o.type === "tag") { oid = td.decode(o.data).match(/^object (\w+)/)[1]; o = this.read(oid); }
    const t = td.decode(o.data); const cut = t.indexOf("\n\n"); const head = t.slice(0, cut); const a = head.match(/^author (.*) <(.*)> (\d+)/m) || [];
    return { oid, tree: head.match(/^tree (\w+)/m)[1], parents: [...head.matchAll(/^parent (\w+)/gm)].map((m) => m[1]), author: a[1] || "", email: a[2] || "", at: Number(a[3] || 0) * 1000, message: t.slice(cut + 2).trimEnd() };
  }
  tree(oid) { const d = this.read(oid).data; const out = []; for (let p = 0; p < d.length;) { const s = d.indexOf(32, p), z = d.indexOf(0, s); out.push({ mode: td.decode(d.subarray(p, s)), name: td.decode(d.subarray(s + 1, z)), oid: hex(d.subarray(z + 1, z + 21)), dir: d[p] === 52 }); p = z + 21; } return out; }
  /** Every file of a commit: Map path -> { oid, mode }. */
  files(treeOid, prefix = "", out = new Map()) { for (const e of this.tree(treeOid)) { if (e.dir) this.files(e.oid, `${prefix}${e.name}/`, out); else out.set(prefix + e.name, { oid: e.oid, mode: e.mode }); } return out; }
  /** Newest first. */
  history(tip, limit = 200) { const seen = new Set(); const heap = [this.commit(tip)]; const out = []; while (heap.length && out.length < limit) { heap.sort((a, b) => b.at - a.at); const c = heap.shift(); if (seen.has(c.oid)) continue; seen.add(c.oid); out.push(c); for (const p of c.parents) if (!seen.has(p) && this.has(p)) heap.push(this.commit(p)); } return out; }
  /** Is everything of `old` also in `tip`? */
  contains(tip, old) { const seen = new Set(); const left = [this.commit(tip).oid]; old = this.commit(old).oid; while (left.length) { const o = left.pop(); if (o === old) return true; if (seen.has(o) || !this.has(o)) continue; seen.add(o); left.push(...this.commit(o).parents); } return false; }
  /** The newest commit both have in common, or null. */
  meeting(a, b) { const mine = new Set(this.history(a, Infinity).map((c) => c.oid)); return this.history(b, Infinity).find((c) => mine.has(c.oid)) || null; }
  /** Files that differ between two commits (either may be null). */
  changes(fromTree, toTree) { const a = fromTree ? this.files(fromTree) : new Map(), b = toTree ? this.files(toTree) : new Map(); const out = []; for (const [path, f] of b) { const was = a.get(path); if (!was) out.push({ path, kind: "added", to: f.oid }); else if (was.oid !== f.oid || was.mode !== f.mode) out.push({ path, kind: "changed", from: was.oid, to: f.oid }); } for (const [path, f] of a) if (!b.has(path)) out.push({ path, kind: "removed", from: f.oid }); return out.sort((x, y) => (x.path < y.path ? -1 : 1)); }
  blob(oid) { return this.read(oid).data; }
  search(treeOid, words, { limit = 200 } = {}) {
    const q = words.toLowerCase(); const out = [];
    for (const [path, f] of this.files(treeOid)) { if (f.mode === "160000") continue; if (path.toLowerCase().includes(q)) out.push({ path, line: 0, text: "" }); const d = this.blob(f.oid); if (d.length > 2e6 || isBinary(d)) continue; const t = td.decode(d); if (!t.toLowerCase().includes(q)) continue; const lines = t.split("\n"); for (let i = 0; i < lines.length && out.length < limit; i++) if (lines[i].toLowerCase().includes(q)) out.push({ path, line: i + 1, text: lines[i].slice(0, 300) }); if (out.length >= limit) break; }
    return out;
  }
}
export const isBinary = (d) => d.subarray(0, 8000).includes(0);
export const textOf = (d) => td.decode(d);
/** A Git LFS pointer -> { oid, size }, or null. */
export function lfsPointer(d) { if (d.length > 1024) return null; const t = td.decode(d); const m = t.startsWith("version https://git-lfs.github.com/spec/v1") && t.match(/oid sha256:([0-9a-f]{64})\nsize (\d+)/); return m ? { oid: m[1], size: Number(m[2]) } : null; }

/** Line-by-line comparison (Myers). Returns [{ t: " " | "+" | "-", a, b, s }]; null when the files are too different to show. */
export function diffLines(x, y, maxD = 4000) {
  const lines = (t) => { const l = t.split("\n"); if (l.at(-1) === "") l.pop(); return l; }; const A = lines(x), B = lines(y);
  let s = 0; while (s < A.length && s < B.length && A[s] === B[s]) s++; let e = 0; while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  const a = A.slice(s, A.length - e), b = B.slice(s, B.length - e); const N = a.length, M = b.length, max = Math.min(N + M, maxD); let v = new Int32Array(2 * max + 3); const o = max + 1; const trace = []; let found = -1;
  for (let d = 0; d <= max && found < 0; d++) { trace.push(v.slice(o - d - 1, o + d + 2)); for (let k = -d; k <= d; k += 2) { let i = k === -d || (k !== d && v[o + k - 1] < v[o + k + 1]) ? v[o + k + 1] : v[o + k - 1] + 1; let j = i - k; while (i < N && j < M && a[i] === b[j]) { i++; j++; } v[o + k] = i; if (i >= N && j >= M) { found = d; break; } } }
  if (found < 0) return null; const mid = []; let i = N, j = M;
  for (let d = found; d >= 0; d--) { const w = trace[d], c = d + 1, k = i - j; const pk = k === -d || (k !== d && w[c + k - 1] < w[c + k + 1]) ? k + 1 : k - 1; const pi = d ? w[c + pk] : 0, pj = d ? pi - pk : 0; while (i > pi && j > pj && i > 0 && j > 0 && a[i - 1] === b[j - 1]) { i--; j--; mid.push({ t: " ", a: s + i + 1, b: s + j + 1, s: a[i] }); } if (d) { if (i === pi) { j--; mid.push({ t: "+", b: s + j + 1, s: b[j] }); } else { i--; mid.push({ t: "-", a: s + i + 1, s: a[i] }); } } }
  const out = A.slice(0, s).map((t, n) => ({ t: " ", a: n + 1, b: n + 1, s: t })); out.push(...mid.reverse()); for (let n = 0; n < e; n++) out.push({ t: " ", a: A.length - e + n + 1, b: B.length - e + n + 1, s: A[A.length - e + n] }); return out;
}
/** Only the changed parts with three lines around them; null marks a gap. */
export function hunks(d, around = 3) { const show = new Set(); d.forEach((l, i) => { if (l.t !== " ") for (let k = i - around; k <= i + around; k++) show.add(k); }); const out = []; let last = -1; d.forEach((l, i) => { if (!show.has(i)) return; if (i !== last + 1) out.push(null); out.push(l); last = i; }); return out; }
