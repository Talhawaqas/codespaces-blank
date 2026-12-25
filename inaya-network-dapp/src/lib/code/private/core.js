// src/lib/code/private/core.js -- Inaya Code private mode: every cryptographic step, in one file so it can be reviewed.
//
// Runs only on the customer's device (browser or the inaya-code command). Uses WebCrypto, plus ML-KEM-768 (mlkem768.js),
// which WebCrypto doesn't have yet. No network
// calls here. The server never receives anything in this file's "secret" column:
//
//   secret on the device                      what the server gets
//   identity private key (P-256 + ML-KEM-768) the public key
//   company keyring (32 random bytes/epoch)   the keyring sealed to each member's public key
//   invite secret (in the code an admin sends) the keyring sealed with a key derived from it
//   project names, branches, commits, files   AES-256-GCM output only
//   signing private key (P-256, one per person) the public key, and the private key sealed to that person's own identity
//
// Rules that keep a dishonest server from slipping in its own key:
//   * a device only accepts a keyring that EXTENDS the one it already holds (a server doesn't know the old keys);
//   * a member's public key carries an HMAC made with the company key, checked before a new key is sealed to it;
//   * every encrypted item is bound to its company, project, kind and number, so items can't be swapped or cut short.
import { ml_kem768 } from "./mlkem768.js";
const te = new TextEncoder(); const td = new TextDecoder();
const subtle = globalThis.crypto.subtle;
export const VERSION = "inaya-code/private/v1";
export const PART_SIZE = 8 * 1024 * 1024;

export class PrivateError extends Error { constructor(message, code) { super(message); this.name = "PrivateError"; this.code = code; } }

export const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
export const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export function b64(bytes) { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
export function unb64(s) { const bin = atob(String(s).replace(/-/g, "+").replace(/_/g, "/")); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
export const sha256Hex = async (b) => toHex(new Uint8Array(await subtle.digest("SHA-256", typeof b === "string" ? te.encode(b) : b)));
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };

async function hkdf(secret, info, salt = new Uint8Array(0)) {
  const k = await subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: te.encode(`${VERSION}/${info}`) }, k, 256));
}
const aes = (raw, use) => subtle.importKey("raw", raw, "AES-GCM", false, [use]);
async function sealBytes(key, plain, aad) {
  const iv = random(12);
  return join(iv, new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv, additionalData: te.encode(aad) }, await aes(key, "encrypt"), plain)));
}
async function openBytes(key, box, aad) {
  try { return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: box.subarray(0, 12), additionalData: te.encode(aad) }, await aes(key, "decrypt"), box.subarray(12))); }
  catch { throw new PrivateError("This couldn't be opened: the key is wrong, or the data was changed.", "CANNOT_OPEN"); }
}

/* ---------- identities (one per member, and one for company recovery) ----------
   Hybrid since December 2026: an identity has an elliptic-curve half (P-256) and a post-quantum half (ML-KEM-768). A sealed box
   mixes both shared secrets, so it stays closed unless BOTH are broken.
     pub   base64url( P-256 point, 65 bytes | ML-KEM public key, 1184 bytes )
     priv  base64url( P-256 key, PKCS#8 ) "." base64url( ML-KEM seed, 64 bytes )
     box   base64url( one-time P-256 point, 65 bytes | ML-KEM ciphertext, 1088 bytes ) "." base64url( AES-256-GCM )
   An identity made before that has only the first half; boxes for it are the older kind, and both kinds can be opened. */
const EC = { name: "ECDH", namedCurve: "P-256" }; const POINT = 65; const KEM_PUB = 1184; const KEM_CT = 1088; const KEM_SEED = 64;
async function newPoint() {
  const p = await subtle.generateKey(EC, true, ["deriveBits"]);
  return { pub: new Uint8Array(await subtle.exportKey("raw", p.publicKey)), key: p.privateKey };
}
export async function newIdentity() {
  const p = await newPoint(); const seed = random(KEM_SEED);
  return { pub: b64(join(p.pub, ml_kem768.keygen(seed).publicKey)), priv: `${b64(new Uint8Array(await subtle.exportKey("pkcs8", p.key)))}.${b64(seed)}` };
}
/** Is this public key one with the post-quantum half? */
export const isHybrid = (pub) => unb64(pub).length === POINT + KEM_PUB;
const splitPub = (pub) => { const raw = unb64(pub); if (raw.length !== POINT && raw.length !== POINT + KEM_PUB) throw new PrivateError("This public key is damaged.", "BAD_KEY"); return { point: raw.slice(0, POINT), kem: raw.length > POINT ? raw.slice(POINT) : null }; };
const ecdh = async (key, point) => new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: await subtle.importKey("raw", point, EC, false, []) }, key, 256));
/* The salt holds everything both sides saw (one-time point, ML-KEM ciphertext, the receiver's whole public key), so no part can be swapped. */
const boxKey = (secret, head, to) => hkdf(secret, head.length > POINT ? "sealed-box/hybrid-mlkem768" : "sealed-box", join(head, unb64(to)));
async function sealTo(pub, obj, aad) {
  const to = splitPub(pub); const e = await newPoint(); let head = e.pub; let secret = await ecdh(e.key, to.point);
  if (to.kem) { const k = ml_kem768.encapsulate(to.kem); head = join(e.pub, k.cipherText); secret = join(secret, k.sharedSecret); }
  return `${b64(head)}.${b64(await sealBytes(await boxKey(secret, head, pub), te.encode(JSON.stringify(obj)), aad))}`;
}
async function openSealed(identity, sealed, aad) {
  const [eph, box] = String(sealed || "").split("."); const no = () => { throw new PrivateError("This key can't be opened on this device.", "CANNOT_OPEN"); };
  if (!eph || !box) no();
  const head = unb64(eph); const [ec, seed] = identity.priv.split("."); const hybrid = head.length === POINT + KEM_CT;
  if (!hybrid && head.length !== POINT) no();
  if (hybrid !== !!seed) no(); // a key with the post-quantum half never accepts the weaker kind of box
  let secret = await ecdh(await subtle.importKey("pkcs8", unb64(ec), EC, false, ["deriveBits"]), head.slice(0, POINT));
  if (hybrid) secret = join(secret, ml_kem768.decapsulate(head.slice(POINT), ml_kem768.keygen(unb64(seed)).secretKey));
  return JSON.parse(td.decode(await openBytes(await boxKey(secret, head, identity.pub), unb64(box), aad)));
}

/** Something only one device may open, for one purpose (`label`): used for build machines and their secrets. */
export const sealFor = (pub, obj, label) => sealTo(pub, obj, `for|${label}`);
export const openFor = (identity, sealed, label) => openSealed(identity, sealed, `for|${label}`);

/* ---------- company keyring: { vaultId, keys: [base64url, ...] }; the last key encrypts new data ---------- */
export const newKeyring = () => ({ vaultId: toHex(random(16)), keys: [b64(random(32))] });
export const nextKeyring = (ring) => ({ vaultId: ring.vaultId, keys: [...ring.keys, b64(random(32))] });
export const epochOf = (ring) => ring.keys.length - 1;
const keyAt = (ring, epoch) => { const k = ring.keys[epoch]; if (!k) throw new PrivateError("Your company changed its key. Open Inaya Code again to get the new one.", "OLD_KEYRING"); return unb64(k); };
const ringAad = (vaultId, who) => `keyring|${vaultId}|${who}`;
export const sealRing = (ring, pub) => sealTo(pub, ring, ringAad(ring.vaultId, pub));

/** Opens a sealed keyring. `known` is what this device or backup already holds: the new one must extend it. */
export async function openRing(identity, vaultId, sealed, known) {
  const ring = await openSealed(identity, sealed, ringAad(vaultId, identity.pub));
  if (ring.vaultId !== vaultId || !Array.isArray(ring.keys) || !ring.keys.length || ring.keys.some((k) => unb64(k).length !== 32)) throw new PrivateError("The company key is damaged.", "BAD_KEYRING");
  if (!known) throw new PrivateError("Restore your backup file first.", "NO_KNOWN_KEY");
  if (known.vaultId !== ring.vaultId || known.keys.length > ring.keys.length || known.keys.some((k, i) => k !== ring.keys[i])) throw new PrivateError("The company key from the server doesn't match the one you already have. Stop and contact your admin.", "KEYRING_MISMATCH");
  return ring;
}

async function hmac(ring, epoch, text) {
  const k = await subtle.importKey("raw", await hkdf(keyAt(ring, epoch), "member-tag"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle.sign("HMAC", k, te.encode(text)));
}
/** Proof that whoever added this public key held the company key: "epoch.tag". */
export const tagPub = async (ring, who, pub) => `${epochOf(ring)}.${b64(await hmac(ring, epochOf(ring), `${ring.vaultId}|${who}|${pub}`))}`;
/** Only a tag made with the current key counts, so someone who left (and knows only older keys) can't vouch for anybody. */
export async function checkTag(ring, who, pub, tag) {
  if (typeof pub !== "string" || !String(tag || "").startsWith(`${epochOf(ring)}.`)) return false;
  const want = await tagPub(ring, who, pub); let bad = want.length ^ tag.length;
  for (let i = 0; i < want.length; i++) bad |= want.charCodeAt(i) ^ tag.charCodeAt(i % tag.length);
  return bad === 0;
}

/* ---------- signatures: every person also has a signing key ----------
   The company key proves "someone in the company"; a signature proves WHO. The signing key is made on the person's device and
   sealed to their own identity, so backup files made before this existed bring it back as well. Every signature carries a label
   (what kind of statement it is), so a signature for one purpose can't be used for another. Who has which key: trust.js. */
const DSA = { name: "ECDSA", namedCurve: "P-256" }; const DSA_SHA = { name: "ECDSA", hash: "SHA-256" };
const statement = (label, text) => te.encode(`${VERSION}/signed/${label}\n${text}`);
export async function newSigner() {
  const p = await subtle.generateKey(DSA, true, ["sign", "verify"]);
  return { pub: b64(new Uint8Array(await subtle.exportKey("raw", p.publicKey))), priv: b64(new Uint8Array(await subtle.exportKey("pkcs8", p.privateKey))) };
}
export async function signText(signer, label, text) {
  const k = await subtle.importKey("pkcs8", unb64(signer.priv), DSA, false, ["sign"]);
  return b64(new Uint8Array(await subtle.sign(DSA_SHA, k, statement(label, text))));
}
export async function checkText(pub, label, text, sig) {
  try { return /^[\w-]{86}$/.test(String(sig || "")) && (await subtle.verify(DSA_SHA, await subtle.importKey("raw", unb64(pub), DSA, false, ["verify"]), unb64(sig), statement(label, text))); }
  catch { return false; }
}
const signerAad = (vaultId, pub) => `signer|${vaultId}|${pub}`;
export const sealSigner = (identityPub, vaultId, signer) => sealTo(identityPub, signer, signerAad(vaultId, signer.pub));
export async function openSigner(identity, vaultId, { pub, box }) {
  const s = await openSealed(identity, box, signerAad(vaultId, pub)); const probe = toHex(random(16));
  if (s.pub !== pub || !(await checkText(pub, "probe", probe, await signText(s, "probe", probe)))) throw new PrivateError("Your signing key is damaged.", "BAD_SIGNER"); return s;
}

/* ---------- invites: the admin copies a code and passes it on; its secret half never goes to the server ---------- */
export async function sealInvite(ring, memberId, root) {
  const secret = random(32); // `root`: the first signing key of this company, so a new person knows it from their admin and not from us
  return { secret: b64(secret), sealed: b64(await sealBytes(await hkdf(secret, "invite"), te.encode(JSON.stringify(root ? { ...ring, root } : ring)), `invite|${memberId}`)) };
}
export async function openInvite(secret, sealed, memberId) {
  const raw = unb64(secret); if (raw.length !== 32) throw new PrivateError("This invite code is incomplete. Copy the whole code.", "BAD_LINK");
  const ring = JSON.parse(td.decode(await openBytes(await hkdf(raw, "invite"), unb64(sealed), `invite|${memberId}`)));
  if (!ring.vaultId || !Array.isArray(ring.keys)) throw new PrivateError("This invite code can't be used.", "BAD_LINK");
  return ring;
}

/** The join code of a build machine: 32 random bytes. One part (`proof`) shows our server that the code is known, the other opens
 *  the box with the project's key. Our server gets a hash of the first and nothing of the second. */
export const joinProof = async (secret) => b64(await hkdf(unb64(secret), "join-proof"));
export const sealJoin = async (secret, runnerId, obj) => b64(await sealBytes(await hkdf(unb64(secret), "join-box"), te.encode(JSON.stringify(obj)), `join|${runnerId}`));
export const openJoin = async (secret, runnerId, sealed) => JSON.parse(td.decode(await openBytes(await hkdf(unb64(secret), "join-box"), unb64(sealed), `join|${runnerId}`)));

/* ---------- small encrypted records: project details and the list of branches and packs ---------- */
export async function sealJson(ring, repoId, kind, seq, obj) {
  const e = epochOf(ring);
  return `${e}.${b64(await sealBytes(await hkdf(keyAt(ring, e), `${kind}/${ring.vaultId}/${repoId}`), te.encode(JSON.stringify(obj)), `${kind}|${repoId}|${seq}`))}`;
}
export async function openJson(ring, repoId, kind, seq, text) {
  const [e, box] = String(text || "").split("."); const epoch = Number(e);
  if (!/^\d{1,6}$/.test(e || "") || !box) throw new PrivateError("A project record is damaged.", "CANNOT_OPEN");
  return JSON.parse(td.decode(await openBytes(await hkdf(keyAt(ring, epoch), `${kind}/${ring.vaultId}/${repoId}`), unb64(box), `${kind}|${repoId}|${seq}`)));
}
/** The keys of one project: the company key mixed with that project's own random part, which only the server keeps (never next
 *  to the files). Neither half opens anything alone. When a project is deleted its part is destroyed, so a stored copy that
 *  survives somewhere can't be opened again, not even with the company key. */
export const newShare = () => b64(random(32));
export async function projectRing(ring, repoId, share) {
  if (!/^[\w-]{43}$/.test(String(share || ""))) throw new PrivateError("This project's key part is missing.", "CANNOT_OPEN");
  return { vaultId: ring.vaultId, keys: await Promise.all(ring.keys.map(async (k) => b64(await hkdf(unb64(k), `project/${ring.vaultId}/${repoId}`, unb64(share))))) };
}
/** A big file's real fingerprint could reveal a well-known file, so the server only sees this keyed version. */
export async function aliasFor(ring, repoId, oid) {
  const k = await subtle.importKey("raw", await hkdf(keyAt(ring, 0), `alias/${ring.vaultId}/${repoId}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(new Uint8Array(await subtle.sign("HMAC", k, te.encode(oid))));
}

/* ---------- data: packs and big files, cut into 8 MB parts ----------
   Each object has its own key (random salt). The part number and a "last part" mark are in the nonce, so a missing,
   repeated, reordered or cut-off part fails to open. Header on part 0: version(1) epoch(4) salt(32). */
const HEADER = 37;
const partNonce = (i, last) => { const n = new Uint8Array(12); new DataView(n.buffer).setUint32(0, i); n[11] = last ? 1 : 0; return n; };
export const partCount = (size) => Math.max(1, Math.ceil(size / PART_SIZE));
export const sealedSize = (size) => size + partCount(size) * 16 + HEADER;

/** `given` is the salt of an upload that was interrupted. It may only be used again for exactly the same bytes (putObject checks
 *  their fingerprint): every part then encrypts to the same result as before, so nothing is ever encrypted twice differently. */
export async function dataSealer(ring, repoId, objectId, size, given) {
  const e = epochOf(ring); const salt = given ? unb64(given) : random(32); if (salt.length !== 32) throw new PrivateError("This upload can't be continued.", "CANNOT_RESUME"); const count = partCount(size);
  const key = await aes(await hkdf(keyAt(ring, e), `data/${ring.vaultId}/${repoId}`, salt), "encrypt");
  const head = new Uint8Array(HEADER); head[0] = 1; new DataView(head.buffer).setUint32(1, e); head.set(salt, 5);
  return { count, salt: b64(salt), part: async (i, plain) => {
    const ct = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: partNonce(i, i === count - 1), additionalData: te.encode(`data|${repoId}|${objectId}`) }, key, plain));
    return i === 0 ? join(head, ct) : ct;
  } };
}
export async function dataOpener(ring, repoId, objectId, count, firstPart) {
  if (firstPart.length < HEADER || firstPart[0] !== 1) throw new PrivateError("Stored data is damaged.", "CANNOT_OPEN");
  const e = new DataView(firstPart.buffer, firstPart.byteOffset).getUint32(1);
  const key = await aes(await hkdf(keyAt(ring, e), `data/${ring.vaultId}/${repoId}`, firstPart.slice(5, HEADER)), "decrypt");
  return async (i, bytes) => {
    try { return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: partNonce(i, i === count - 1), additionalData: te.encode(`data|${repoId}|${objectId}`) }, key, i === 0 ? bytes.subarray(HEADER) : bytes)); }
    catch { throw new PrivateError("Stored data was changed or is incomplete, so it was not opened.", "CANNOT_OPEN"); }
  };
}

/* ---------- encrypted backup file: the same .inayakey format as the dApp's passkey backup (custody-sdk) ---------- */
const FILE_PREFIX = "INAYAKEY1:"; const MAGIC = "INAYA-PASSKEY-BACKUP"; const ITERATIONS = 600000;
const std64 = (b) => { const s = b64(b).replace(/-/g, "+").replace(/_/g, "/"); return s + "=".repeat((4 - (s.length % 4)) % 4); };
async function passwordKey(password, salt, iterations) {
  const k = await subtle.importKey("raw", te.encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, k, 256));
}
export async function makeBackup({ role, identity, ring, label, root }, password) {
  if (String(password || "").length < 10) throw new PrivateError("Use at least 10 characters for the backup password.", "WEAK_PASSWORD");
  const salt = random(16);
  const secret = JSON.stringify({ t: "inaya-code-key", v: 1, role, label, identity, ring, ...(root ? { root } : {}) });
  const box = await sealBytes2(await passwordKey(password, salt, ITERATIONS), te.encode(JSON.stringify({ magic: MAGIC, passkey: secret })));
  const env = { version: 1, createdAt: new Date().toISOString(), kdf: "PBKDF2-SHA256", iterations: ITERATIONS, salt: std64(salt), iv: std64(box.iv), cipher: "AES-256-GCM", ciphertext: std64(box.ct) };
  return FILE_PREFIX + std64(te.encode(JSON.stringify(env)));
}
async function sealBytes2(key, plain) { const iv = random(12); return { iv, ct: new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, await aes(key, "encrypt"), plain)) }; }
export async function openBackup(text, password) {
  const t = String(text || "").trim();
  if (!t.startsWith(FILE_PREFIX)) throw new PrivateError("This isn't an Inaya backup file.", "NOT_A_BACKUP");
  let env; try { env = JSON.parse(td.decode(unb64(t.slice(FILE_PREFIX.length)))); } catch { throw new PrivateError("This backup file is damaged.", "NOT_A_BACKUP"); }
  if (env.version !== 1 || !(env.iterations >= 100000 && env.iterations <= 5000000)) throw new PrivateError("This backup file is damaged.", "NOT_A_BACKUP");
  let inner;
  try {
    const plain = await subtle.decrypt({ name: "AES-GCM", iv: unb64(env.iv) }, await aes(await passwordKey(password, unb64(env.salt), env.iterations), "decrypt"), unb64(env.ciphertext));
    inner = JSON.parse(JSON.parse(td.decode(plain)).passkey);
  } catch { throw new PrivateError("The password is wrong, or the backup file is damaged.", "WRONG_PASSWORD"); }
  if (inner?.t !== "inaya-code-key" || !inner.identity?.priv || !inner.ring?.keys?.length) throw new PrivateError("This backup file is for another Inaya product, not for Inaya Code.", "NOT_A_BACKUP");
  return inner;
}
