// src/lib/filerequests/clientCrypto.js
//
// File requests (Competitive Expansion SOW B3): the cryptography that runs in browsers. Standard WebCrypto only; nothing invented.
//
//   Requester (owner), when creating a request:  generateRequestKeys(passphrase)
//       -> an ECDH P-256 key pair. The PUBLIC key goes to Inaya and onto the upload page. The PRIVATE key never leaves the owner's browser in
//          the clear: it is wrapped (AES-256-GCM) under a key derived from the owner's passphrase with PBKDF2-SHA256 and that opaque blob is
//          stored with the request, so the owner can open uploads later from any browser by typing the passphrase. Inaya cannot.
//   Uploader (no account):                        encryptForRequest(publicKeyJwk, bytes, meta, aad)
//       -> a fresh random 256-bit file key encrypts [meta + file] (AES-256-GCM); that file key is sealed to the request's public key with an
//          ephemeral ECDH + HKDF-SHA256 + AES-256-GCM "sealed box". Only ciphertext and the sealed key leave the uploader's browser.
//   Requester, to open an upload:                 unwrapPrivateKey(...) then decryptFromRequest(...)
//
// Version 2 (post-quantum hybrid): the key pair also has an ML-KEM-768 half (publicKeyJwk.kem). The sealed box then mixes BOTH shared secrets, so
// opening it needs both to be broken: elliptic curves alone (a future quantum computer) or ML-KEM alone is not enough. Boxes made for a key without
// that half are version 1, and version 1 boxes can always be opened.
//
// `aad` (the request id) is bound into both encryption layers, so an upload cannot be moved to a different request and still decrypt.

import { ml_kem768 } from "../pqc/mlkem768.js";

const te = new TextEncoder(); const td = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;
const b64 = (u8) => (typeof Buffer !== "undefined" ? Buffer.from(u8).toString("base64") : btoa(String.fromCharCode(...u8)));
const unb64 = (s) => (typeof Buffer !== "undefined" ? new Uint8Array(Buffer.from(s, "base64")) : Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
const rnd = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
export const PBKDF2_ITERATIONS = 310_000;
const INFO = te.encode("inaya-file-request-v1");
const EC = { name: "ECDH", namedCurve: "P-256" };
const cat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };

// ---- the hybrid half: a 64-byte seed that never leaves the owner in the clear; everything else is derived from it
export const KEM_SEED_BYTES = 64; export const KEM_PUBLIC_BYTES = 1184; export const KEM_CT_BYTES = 1088;
export const newKemSeed = () => rnd(KEM_SEED_BYTES);
export const kemPublicB64 = (seed) => b64(ml_kem768.keygen(seed).publicKey);
/** What openSealedBytes/decryptFromRequest take as `privateKey` for a hybrid key. */
export const hybridPrivateKey = (ec, seed, publicKeyJwk) => { const k = ml_kem768.keygen(seed); return { ec, kemSecret: k.secretKey, publicKeyJwk: { ...publicKeyJwk, kem: b64(k.publicKey) } }; };
const jwkText = (k) => `${k.x}.${k.y}`;
async function boxKey({ ecdh, kemShared, info, epk, kemCt, to, use }) {
  const hybrid = !!kemShared; // the transcript (both public halves and both ciphertexts) is bound in, so no part can be swapped
  const salt = hybrid ? new Uint8Array(await subtle().digest("SHA-256", te.encode(["mlkem768+p256", jwkText(epk), kemCt, jwkText(to), to.kem].join("|")))) : new Uint8Array(0);
  const hk = await subtle().importKey("raw", hybrid ? cat(new Uint8Array(ecdh), kemShared) : ecdh, "HKDF", false, ["deriveKey"]);
  return subtle().deriveKey({ name: "HKDF", hash: "SHA-256", salt, info: hybrid ? cat(info, te.encode("/hybrid-mlkem768")) : info }, hk, { name: "AES-GCM", length: 256 }, false, [use]);
}
async function openBoxKey(privateKey, env, info) {
  if (!env || (env.v !== 1 && env.v !== 2)) throw new Error("Unsupported sealed key format.");
  const ec = privateKey.ec || privateKey; let kemShared = null;
  if (env.v === 2) {
    if (!privateKey.kemSecret) throw new Error("This key cannot open a post-quantum box.");
    const ct = unb64(env.kem); if (ct.length !== KEM_CT_BYTES) throw new Error("The sealed key is damaged.");
    kemShared = ml_kem768.decapsulate(ct, privateKey.kemSecret);
  }
  const eph = await subtle().importKey("jwk", { ...env.epk, ext: true }, EC, false, []);
  return boxKey({ ecdh: await subtle().deriveBits({ name: "ECDH", public: eph }, ec, 256), kemShared, info, epk: env.epk, kemCt: env.kem, to: privateKey.publicKeyJwk, use: "decrypt" });
}

async function passphraseKey(passphrase, salt, iterations) {
  const base = await subtle().importKey("raw", te.encode(String(passphrase)), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** Owner side. Returns { publicKeyJwk, wrappedPrivateKey } (the second is an opaque string to store with the request). */
export async function generateRequestKeys(passphrase, { iterations = PBKDF2_ITERATIONS } = {}) {
  if (!passphrase || String(passphrase).length < 10) throw new Error("Use a passphrase of at least 10 characters.");
  const pair = await subtle().generateKey(EC, true, ["deriveBits"]);
  const publicKeyJwk = await subtle().exportKey("jwk", pair.publicKey);
  const pkcs8 = new Uint8Array(await subtle().exportKey("pkcs8", pair.privateKey));
  const salt = rnd(16); const iv = rnd(12);
  const wrapKey = await passphraseKey(passphrase, salt, iterations);
  const seed = newKemSeed(); const secret = cat(seed, pkcs8); // seed (64 bytes) first, then the elliptic key
  const pub = { kty: publicKeyJwk.kty, crv: publicKeyJwk.crv, x: publicKeyJwk.x, y: publicKeyJwk.y, kem: kemPublicB64(seed) };
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv }, wrapKey, secret));
  pkcs8.fill(0); seed.fill(0); secret.fill(0);
  return { publicKeyJwk: pub, wrappedPrivateKey: JSON.stringify({ v: 2, pub: { x: pub.x, y: pub.y }, iter: iterations, salt: b64(salt), iv: b64(iv), ct: b64(ct) }) };
}

export async function unwrapPrivateKey(wrappedPrivateKey, passphrase) {
  let w; try { w = JSON.parse(wrappedPrivateKey); } catch { throw new Error("The stored key is damaged."); }
  if (w.v !== 1 && w.v !== 2) throw new Error("Unsupported key format.");
  try {
    const raw = await subtle().decrypt({ name: "AES-GCM", iv: unb64(w.iv) }, await passphraseKey(passphrase, unb64(w.salt), w.iter), unb64(w.ct));
    if (w.v === 1) return await subtle().importKey("pkcs8", raw, EC, false, ["deriveBits"]);
    const bytes = new Uint8Array(raw);
    return hybridPrivateKey(await subtle().importKey("pkcs8", bytes.slice(KEM_SEED_BYTES), EC, false, ["deriveBits"]), bytes.slice(0, KEM_SEED_BYTES), w.pub);
  } catch { throw new Error("That passphrase does not open this request."); }
}

/** Server-side shape check for a public key someone sends us (the upload page trusts it, so it must be a real P-256 point). */
export function isValidPublicKeyJwk(jwk) {
  return !!jwk && jwk.kty === "EC" && jwk.crv === "P-256" && typeof jwk.x === "string" && typeof jwk.y === "string" && /^[A-Za-z0-9_-]{43}$/.test(jwk.x) && /^[A-Za-z0-9_-]{43}$/.test(jwk.y) && (jwk.kem === undefined || isValidKem(jwk.kem));
}
/** The post-quantum half of a public key: exactly 1,184 bytes of base64. */
export const isValidKem = (s) => typeof s === "string" && s.length === 1580 && /^[A-Za-z0-9+/]{1578}[A-Za-z0-9+/=]=$/.test(s);
/** Only the fields that belong in a stored public key. */
export const cleanPublicKeyJwk = (k) => ({ kty: "EC", crv: "P-256", x: k.x, y: k.y, ...(k.kem ? { kem: k.kem } : {}) });
/** Shape check for the key part of a sealed box, version 1 or 2 (server side; it cannot open them). */
export const isValidBoxKey = (env) => !!env && isValidPublicKeyJwk(env.epk) && env.epk.kem === undefined && (env.v === 1 ? env.kem === undefined : env.v === 2 && typeof env.kem === "string" && env.kem.length === 1452 && /^[A-Za-z0-9+/]+={0,2}$/.test(env.kem));

/** Sealed box: encrypt `fileKey` bytes to a P-256 public key (ephemeral ECDH + HKDF-SHA256 + AES-256-GCM). `info` separates uses (file requests, notes). */
export async function sealBytes(publicKeyJwk, fileKey, aad, info = INFO) {
  if (!isValidPublicKeyJwk(publicKeyJwk)) throw new Error("This request's key is not valid.");
  const { kem: toKem, ...toEc } = publicKeyJwk;
  const recipient = await subtle().importKey("jwk", { ...toEc, ext: true }, EC, false, []);
  const eph = await subtle().generateKey(EC, true, ["deriveBits"]);
  const jwk = await subtle().exportKey("jwk", eph.publicKey); const epk = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
  const ecdh = await subtle().deriveBits({ name: "ECDH", public: recipient }, eph.privateKey, 256);
  let kemCt, kemShared; if (toKem) { const k = ml_kem768.encapsulate(unb64(toKem)); kemCt = b64(k.cipherText); kemShared = k.sharedSecret; }
  const wrapKey = await boxKey({ ecdh, kemShared, info, epk, kemCt, to: publicKeyJwk, use: "encrypt" });
  const iv = rnd(12);
  const sealed = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: aad }, wrapKey, fileKey));
  return { v: toKem ? 2 : 1, epk, ...(toKem ? { kem: kemCt } : {}), iv: b64(iv), sealed: b64(sealed) };
}

/** Uploader side. `meta` (name, type, size) travels INSIDE the ciphertext. Returns { ciphertext, keyEnvelope(JSON string) }. */
export async function encryptForRequest(publicKeyJwk, bytes, meta, aad) {
  const aadBytes = typeof aad === "string" ? te.encode(aad) : aad;
  const fileKey = rnd(32); const iv = rnd(12);
  const header = te.encode(JSON.stringify({ v: 1, name: String(meta?.name || "file").slice(0, 200), type: String(meta?.type || "application/octet-stream").slice(0, 100), size: bytes.length }));
  const plain = new Uint8Array(4 + header.length + bytes.length);
  new DataView(plain.buffer).setUint32(0, header.length); plain.set(header, 4); plain.set(bytes, 4 + header.length);
  const key = await subtle().importKey("raw", fileKey, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: aadBytes }, key, plain));
  const env = await sealBytes(publicKeyJwk, fileKey, aadBytes);
  fileKey.fill(0);
  return { ciphertext, keyEnvelope: JSON.stringify({ ...env, fileIv: b64(iv) }) };
}

/** Requester side. Throws if anything was changed or the upload was moved to another request. */
export async function decryptFromRequest(privateKey, keyEnvelope, ciphertext, aad) {
  const aadBytes = typeof aad === "string" ? te.encode(aad) : aad;
  const env = JSON.parse(keyEnvelope); const wrapKey = await openBoxKey(privateKey, env, INFO);
  const fileKeyBytes = new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: unb64(env.iv), additionalData: aadBytes }, wrapKey, unb64(env.sealed)));
  const key = await subtle().importKey("raw", fileKeyBytes, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: unb64(env.fileIv), additionalData: aadBytes }, key, ciphertext));
  const hl = new DataView(plain.buffer, plain.byteOffset).getUint32(0);
  if (hl > 4096 || 4 + hl > plain.length) throw new Error("The upload is damaged.");
  const meta = JSON.parse(td.decode(plain.subarray(4, 4 + hl)));
  return { meta, bytes: plain.slice(4 + hl) };
}

/** Open a sealed box made by sealBytes. Returns the raw bytes. Throws if the key, aad or info differ or anything was altered. */
export async function openSealedBytes(privateKey, env, aad, info = INFO) {
  const aadBytes = typeof aad === "string" ? te.encode(aad) : aad;
  const wrapKey = await openBoxKey(privateKey, env, info);
  return new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: unb64(env.iv), additionalData: aadBytes }, wrapKey, unb64(env.sealed)));
}
