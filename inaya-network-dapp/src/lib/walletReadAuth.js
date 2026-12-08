// src/lib/walletReadAuth.js
//
// Wallet "read pass" (Security Review 8 Dec 2026, F1/F2/F3). A wallet signs ONE plain-text message, cached by
// the client for up to 24 hours, and sends it on every per-wallet read (file lists, search, notifications,
// activity, trust health), on upload and on the faucet. The server only checks the signature: no database
// record, no new collection, no env var. Signing it moves no funds.
//
// Header: x-inaya-wallet-auth = base64url(JSON {address, issuedAt, signature}).
// Keep buildWalletPassMessage() identical in the web dApp, the mobile app and custody-sdk.

import { ethers } from "ethers";

export const WALLET_PASS_HEADER = "x-inaya-wallet-auth";
export const WALLET_PASS_TTL_MS = 24 * 60 * 60 * 1000;
const FUTURE_SKEW_MS = 60 * 60 * 1000; // tolerate phones and PCs whose clock runs up to an hour fast

export function buildWalletPassMessage(address, issuedAt) {
  return [
    "Inaya Wallet Read Access",
    `address: ${String(address).toLowerCase()}`,
    `issuedAt: ${issuedAt}`,
    "",
    "Signing proves you own this wallet so Inaya can show you your own files. It moves no funds and expires after 24 hours.",
  ].join("\n");
}

export function encodeWalletPass({ address, issuedAt, signature }) {
  return Buffer.from(JSON.stringify({ address, issuedAt, signature })).toString("base64url");
}

/** Returns the verified lowercase address, or throws with a user-readable message. */
export function verifyWalletPass(headerValue, claimedAddress, now = Date.now()) {
  if (!headerValue) throw new Error("Wallet signature required. Please sign the Inaya read-access message.");
  let pass;
  try { pass = JSON.parse(Buffer.from(String(headerValue), "base64url").toString("utf8")); }
  catch { throw new Error("Malformed wallet signature."); }
  const { address, issuedAt, signature } = pass || {};
  if (typeof address !== "string" || !ethers.isAddress(address) || typeof issuedAt !== "number" || typeof signature !== "string") {
    throw new Error("Malformed wallet signature.");
  }
  if (claimedAddress && address.toLowerCase() !== String(claimedAddress).toLowerCase()) {
    throw new Error("Wallet signature is for a different wallet.");
  }
  if (issuedAt > now + FUTURE_SKEW_MS || now - issuedAt > WALLET_PASS_TTL_MS) {
    throw new Error("Wallet signature expired. Please sign again.");
  }
  let recovered;
  try { recovered = ethers.verifyMessage(buildWalletPassMessage(address, issuedAt), signature); }
  catch { throw new Error("Invalid wallet signature."); }
  if (recovered.toLowerCase() !== address.toLowerCase()) throw new Error("Invalid wallet signature.");
  return address.toLowerCase();
}

/** Route helper: returns null when the request carries a valid pass for `claimedAddress`, else {error, status}. */
export function requireWalletPass(req, claimedAddress) {
  try {
    verifyWalletPass(req.headers.get(WALLET_PASS_HEADER), claimedAddress);
    return null;
  } catch (err) {
    return { error: err.message, status: 401, code: "WALLET_SIGNATURE_REQUIRED" };
  }
}
