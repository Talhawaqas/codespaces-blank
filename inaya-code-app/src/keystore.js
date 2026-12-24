// src/keystore.js -- one random key per computer that locks the secrets in ~/.inaya-code/config.json. The key itself is kept by
// the system: Keychain on a Mac, Windows data protection (tied to the Windows user), the desktop's keyring on Linux.
// On a server without any of these: set INAYA_CODE_KEY_PASSPHRASE, or the file stays readable by this user only, as before.
// No extra packages. The key is passed through standard input, never on a command line that other programs could read.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const NAME = "Inaya Code"; const cache = new Map();
const run = (cmd, args, input = "", timeout = 60_000) => { const r = spawnSync(cmd, args, { input, encoding: "utf8", timeout, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }); return { ok: !r.error && r.status === 0, out: String(r.stdout || "").trim() }; };
const PS = (body) => ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $i=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${body}($i,$null,'CurrentUser'))`];
const systems = (home) => {
  const account = createHash("sha256").update(path.resolve(home)).digest("hex").slice(0, 16); const file = path.join(home, "device.key");
  return {
    darwin: { get: () => run("/usr/bin/security", ["find-generic-password", "-a", account, "-s", NAME, "-w"]), set: (k) => run("/usr/bin/security", ["-i"], `add-generic-password -U -a ${account} -s "${NAME}" -w ${k}\n`) },
    win32: {
      get: () => { let b; try { b = readFileSync(file, "utf8"); } catch { return { ok: false, out: "" }; } const r = run("powershell.exe", PS("Unprotect"), b); return r.ok ? { ok: true, out: Buffer.from(r.out, "base64").toString("utf8") } : r; },
      set: (k) => { const r = run("powershell.exe", PS("Protect"), Buffer.from(k).toString("base64")); if (r.ok) { writeFileSync(`${file}.tmp`, r.out, { mode: 0o600 }); renameSync(`${file}.tmp`, file); } return r; },
    },
    linux: { get: () => run("secret-tool", ["lookup", "app", "inaya-code", "place", account]), set: (k) => run("secret-tool", ["store", `--label=${NAME}`, "app", "inaya-code", "place", account], k) },
  }[process.platform];
};
const KEY = /^[0-9a-f]{64}$/;
/** The key of this computer, or null when the system can't keep one. `make` creates it, and only trusts it after reading it back. */
function systemKey(home, make) {
  if (process.env.INAYA_CODE_KEYSTORE === "file") return null; if (cache.has(home)) return cache.get(home); const s = systems(home); if (!s) return null;
  let k = s.get();
  if (!k.ok || !KEY.test(k.out)) {
    if (!make) return null; const one = path.join(home, "device.lock"); // git starts several programs at once: only one may make the key, the others wait for a later time
    try { mkdirSync(home, { recursive: true, mode: 0o700 }); try { if (Date.now() - statSync(one).mtimeMs > 300_000) rmSync(one, { force: true }); } catch { /* not there */ } closeSync(openSync(one, "wx", 0o600)); } catch { return null; }
    try { k = s.get(); if (!k.ok || !KEY.test(k.out)) { const fresh = randomBytes(32).toString("hex"); if (!s.set(fresh).ok) return null; k = s.get(); if (k.out !== fresh) return null; } } finally { rmSync(one, { force: true }); }
  }
  const key = Buffer.from(k.out, "hex"); cache.set(home, key); return key;
}
const slow = new Map(); const fromPassphrase = (p, salt) => { const id = `${salt}:${p}`; if (!slow.has(id)) slow.set(id, scryptSync(p, Buffer.from(salt, "base64url"), 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 })); return slow.get(id); };

/** Can this computer keep a key? `make`: a new one may be made. Never while something else is still locked with the old one:
 *  a key store that is only closed for a moment must not lead to a new key that replaces it. */
export const canLock = (home, make) => !!process.env.INAYA_CODE_KEY_PASSPHRASE || !!systemKey(home, make);
/** secrets -> { kept, box, salt? }, or null when this computer has nowhere safe to keep a key. `about` ties the box to its company. */
export function lock(home, about, secrets, make = true) {
  const pass = process.env.INAYA_CODE_KEY_PASSPHRASE; const salt = pass ? randomBytes(16).toString("base64url") : undefined; const key = pass ? fromPassphrase(pass, salt) : systemKey(home, make); if (!key) return null;
  const iv = randomBytes(12); const c = createCipheriv("aes-256-gcm", key, iv); c.setAAD(Buffer.from(`inaya-code:${about}`)); const box = Buffer.concat([iv, c.update(JSON.stringify(secrets), "utf8"), c.final(), c.getAuthTag()]).toString("base64url");
  return { kept: pass ? "passphrase" : "system", box, ...(salt ? { salt } : {}) };
}
/** Throws an Error with a plain reason when the secrets can't be opened here. */
export function unlock(home, about, { kept, box, salt }) {
  const pass = process.env.INAYA_CODE_KEY_PASSPHRASE; if (kept === "passphrase" && !pass) throw new Error("The keys on this computer are locked with a passphrase. Set INAYA_CODE_KEY_PASSPHRASE and try again.");
  const key = kept === "passphrase" ? fromPassphrase(pass, salt) : systemKey(home, false); const lost = "Unlock it and try again, or connect again with your access code and backup file.";
  if (!key) throw new Error(`This computer's key store didn't answer. ${lost}`);
  try { const b = Buffer.from(box, "base64url"); const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12)); d.setAAD(Buffer.from(`inaya-code:${about}`)); d.setAuthTag(b.subarray(-16)); return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString("utf8")); }
  catch { throw new Error(kept === "passphrase" ? "INAYA_CODE_KEY_PASSPHRASE is wrong." : `The keys on this computer can't be opened with its key store. ${lost}`); }
}
