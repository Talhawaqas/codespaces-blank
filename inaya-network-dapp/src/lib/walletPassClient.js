"use client";

// src/lib/walletPassClient.js
//
// Browser side of the wallet read pass (src/lib/walletReadAuth.js). page.js registers its signMessage() once;
// withWalletPass() then signs ONE message per wallet per day, keeps it in localStorage, and attaches it to the
// per-wallet routes. If the person cancels the signature, no new prompt appears for 10 minutes (the
// notifications bell polls every minute and must not keep opening the wallet).

const HEADER = "x-inaya-wallet-auth";
const TTL_MS = 24 * 60 * 60 * 1000;
const REUSE_MARGIN_MS = 30 * 60 * 1000; // re-sign a little early so a pass never expires mid-session
const DECLINE_PAUSE_MS = 10 * 60 * 1000;
export const GATED = /^\/api\/(metadata\/list-(files|folders|shared-with-me)|wallet\/(search|notifications|activity-center|trust-health)|upload|faucet|dapp\/human-pass)(\?|$)/;

let signer = null;
const inflight = new Map();
const declinedAt = new Map();

// Must match buildWalletPassMessage() in walletReadAuth.js exactly.
export function buildWalletPassMessage(address, issuedAt) {
  return [
    "Inaya Wallet Read Access",
    `address: ${String(address).toLowerCase()}`,
    `issuedAt: ${issuedAt}`,
    "",
    "Signing proves you own this wallet so Inaya can show you your own files. It moves no funds and expires after 24 hours.",
  ].join("\n");
}

export function registerWalletSigner(signMessage) { signer = signMessage; }

function encode(obj) {
  return btoa(unescape(encodeURIComponent(JSON.stringify(obj)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const storeKey = (a) => `inaya.walletPass.${a}`;

export async function getWalletPass(address) {
  const addr = String(address || "").toLowerCase();
  if (!addr) throw new Error("Connect a wallet first.");
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey(addr)) || "null");
    if (saved && Date.now() - saved.issuedAt < TTL_MS - REUSE_MARGIN_MS) return saved.header;
  } catch { /* ignore a bad cache entry */ }
  if (inflight.has(addr)) return inflight.get(addr);
  if (Date.now() - (declinedAt.get(addr) || 0) < DECLINE_PAUSE_MS) throw new Error("Sign the Inaya read-access message in your wallet to see this.");
  if (!signer) throw new Error("Wallet is not ready to sign yet.");
  const p = (async () => {
    const issuedAt = Date.now();
    try {
      const signature = await signer(buildWalletPassMessage(addr, issuedAt));
      const header = encode({ address: addr, issuedAt, signature });
      try { localStorage.setItem(storeKey(addr), JSON.stringify({ issuedAt, header })); } catch { /* private mode */ }
      return header;
    } catch {
      declinedAt.set(addr, Date.now());
      throw new Error("Sign the Inaya read-access message in your wallet to see this. It moves no funds.");
    } finally { inflight.delete(addr); }
  })();
  inflight.set(addr, p);
  return p;
}

export function clearWalletPass(address) {
  try { localStorage.removeItem(storeKey(String(address || "").toLowerCase())); } catch { /* ignore */ }
}

function addressFor(path, body) {
  const q = new URL(path, "http://x").searchParams;
  if (q.get("address") || q.get("owner")) return q.get("address") || q.get("owner");
  try { return JSON.parse(body || "{}").walletAddress || null; } catch { return null; }
}

/** fetch() that adds the wallet pass to the gated per-wallet routes; other paths pass straight through.
 *  A 401 with WALLET_SIGNATURE_REQUIRED (stale pass) clears the cache and retries once. */
export async function walletFetch(path, opts = {}) {
  const addr = GATED.test(path) ? addressFor(path, opts.body) : null;
  if (!addr) return fetch(path, opts);
  const go = async () => {
    const headers = new Headers(opts.headers || {});
    headers.set(HEADER, await getWalletPass(addr));
    return fetch(path, { ...opts, headers });
  };
  const res = await go();
  if (res.status === 401) {
    const data = await res.clone().json().catch(() => ({}));
    if (data.code === "WALLET_SIGNATURE_REQUIRED") { clearWalletPass(addr); return go(); }
  }
  return res;
}
