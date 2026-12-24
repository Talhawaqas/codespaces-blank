// src/updates.js -- is there a newer app, and is it really ours? The release job writes updates.json: the version, a counter
// that only goes up, and the size and SHA-256 of every installer. It is signed with a key that exists only as a protected secret
// of that job. The app holds the public half. Nothing is installed by itself: the checked installer is put in Downloads.
//   - a list with a wrong or missing signature is ignored and reported
//   - a list older than one seen before is refused (somebody could offer an old version with a known weakness)
//   - an installer that doesn't match its fingerprint is deleted
import { createHash, createPublicKey, sign as signRaw, verify as verifyRaw } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";

/** Public keys (Ed25519, base64url) that may sign the list. More than one only while a key is being replaced. Empty = no checks. */
export const UPDATE_KEYS = [];
export const FEED = "https://github.com/talhawaqas/codespaces-blank/releases/download/inaya-code-latest/updates.json";
const MARK = "inaya-code updates v1\n"; const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const publicKey = (raw) => createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw }, format: "jwk" });
export const newer = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
export function signList(list, privateKey) { const body = JSON.stringify(list); return JSON.stringify({ body, sig: signRaw(null, Buffer.from(MARK + body), privateKey).toString("base64url") }); }
export function openList(text, keys = UPDATE_KEYS) {
  let body, sig; try { ({ body, sig } = JSON.parse(text)); } catch { throw new Error("The update list is damaged."); }
  if (typeof body !== "string" || typeof sig !== "string" || !keys.some((k) => verifyRaw(null, Buffer.from(MARK + body), publicKey(k), Buffer.from(sig, "base64url")))) throw new Error("The update list isn't signed by Inaya, so it was ignored.");
  const l = JSON.parse(body); if (!VERSION.test(l.version) || !Number.isSafeInteger(l.n) || l.n < 1 || !Array.isArray(l.files) || l.files.some((f) => !/^[\w .+-]{1,120}$/.test(f.name) || !/^[0-9a-f]{64}$/.test(f.sha256) || !(f.size > 0))) throw new Error("The update list is damaged."); return l;
}
/** Which installer belongs to this computer. */
export function fileFor(list, platform = process.platform, arch = process.arch) {
  const has = (re) => list.files.find((f) => re.test(f.name)); if (platform === "win32") return has(/\.exe$/); if (platform === "darwin") return arch === "arm64" ? has(/arm64\.dmg$/) : list.files.find((f) => /\.dmg$/.test(f.name) && !/arm64/.test(f.name)); return process.env.APPIMAGE ? has(/\.AppImage$/) : has(/\.deb$/);
}
/** state = { n } of the newest list seen here. Returns { state, update: { version, file } | null }. */
export async function check({ current, state, feed = FEED, keys = UPDATE_KEYS, get = fetch, platform, arch }) {
  if (!keys.length) return { state, update: null, off: true }; const r = await get(feed, { signal: AbortSignal.timeout(15_000) }); if (!r.ok) throw new Error("The update list can't be reached."); const text = await r.text(); if (text.length > 100_000) throw new Error("The update list is damaged.");
  const l = openList(text, keys); if (state?.n && l.n < state.n) throw new Error("The update list is older than one this computer has already seen, so it was refused."); const file = newer(l.version, current) ? fileFor(l, platform, arch) : null;
  return { state: { n: l.n }, update: file ? { version: l.version, file } : null };
}
/** Downloads next to its final name, checks size and fingerprint, and only then gives it its real name. */
export async function download({ file, folder, base = new URL(".", FEED).href, get = fetch, onProgress }) {
  const r = await get(base + encodeURIComponent(file.name.replace(/ /g, ".")), { signal: AbortSignal.timeout(30 * 60_000) }); if (!r.ok || !r.body) throw new Error("The new version can't be downloaded right now."); await mkdir(folder, { recursive: true }); const to = path.join(folder, path.basename(file.name)); const part = `${to}.part`; const h = createHash("sha256"); let n = 0; const out = createWriteStream(part, { mode: 0o600 });
  try {
    for await (const b of r.body) { n += b.length; if (n > file.size) throw new Error("wrong"); h.update(b); if (!out.write(b)) await new Promise((res) => out.once("drain", res)); onProgress?.(n / file.size); } await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res()))); if (n !== file.size || h.digest("hex") !== file.sha256) throw new Error("wrong");
  } catch (e) { if (!out.closed) await new Promise((r) => { out.once("close", r); out.destroy(); }); /* a file that is still opening or open can't be removed */ await rm(part, { force: true, maxRetries: 5, retryDelay: 100 }); throw new Error(e.message === "wrong" ? "The downloaded file isn't the one Inaya published, so it was deleted." : "The download broke off. Try again."); }
  await rename(part, to); return to;
}
