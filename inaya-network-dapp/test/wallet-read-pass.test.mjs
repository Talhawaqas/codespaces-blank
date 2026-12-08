// test/wallet-read-pass.test.mjs -- Security Review 8 Dec 2026 F1-F3: the 24h wallet read pass.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ethers } from "ethers";
import { buildWalletPassMessage, encodeWalletPass, verifyWalletPass, requireWalletPass, WALLET_PASS_HEADER } from "../src/lib/walletReadAuth.js";

const wallet = ethers.Wallet.createRandom();
const other = ethers.Wallet.createRandom();
async function pass(w = wallet, issuedAt = Date.now(), addr = w.address) {
  const signature = await w.signMessage(buildWalletPassMessage(addr, issuedAt));
  return encodeWalletPass({ address: addr, issuedAt, signature });
}
const req = (h) => ({ headers: new Headers(h ? { [WALLET_PASS_HEADER]: h } : {}) });

test("valid pass is accepted for the same wallet, any case", async () => {
  const h = await pass();
  assert.equal(verifyWalletPass(h, wallet.address.toLowerCase()), wallet.address.toLowerCase());
  assert.equal(requireWalletPass(req(h), wallet.address), null);
});
test("missing, malformed, other-wallet and forged passes are refused", async () => {
  assert.equal(requireWalletPass(req(null), wallet.address).status, 401);
  assert.throws(() => verifyWalletPass("not-json", wallet.address), /Malformed/);
  const mine = await pass(), forged = await pass(other, Date.now(), wallet.address); // forged: signed by `other`, claims `wallet`
  assert.throws(() => verifyWalletPass(mine, other.address), /different wallet/);
  assert.throws(() => verifyWalletPass(forged, wallet.address), /Invalid wallet signature/);
});
test("expired and far-future passes are refused", async () => {
  const old = await pass(wallet, Date.now() - 25 * 3600e3), future = await pass(wallet, Date.now() + 2 * 3600e3);
  assert.throws(() => verifyWalletPass(old, wallet.address), /expired/);
  assert.throws(() => verifyWalletPass(future, wallet.address), /expired/);
  assert.equal(verifyWalletPass(await pass(wallet, Date.now() - 23 * 3600e3), wallet.address), wallet.address.toLowerCase());
});
test("routes refuse unsigned reads", async () => {
  for (const r of ["metadata/list-files?owner=", "metadata/list-folders?owner=", "metadata/list-shared-with-me?owner=", "wallet/search?q=x&address=", "wallet/notifications?address=", "wallet/activity-center?address=", "wallet/trust-health?address="]) {
    const { GET } = await import(`../src/app/api/${r.split("?")[0]}/route.js`);
    const url = `http://x/api/${r}${wallet.address}`;
    const u = new URL(url);
    const res = await GET(Object.assign(new Request(url), { nextUrl: u }));
    assert.equal(res.status, 401, r);
  }
});
test("upload and faucet refuse a bare walletAddress", async () => {
  const body = JSON.stringify({ walletAddress: wallet.address, encryptedShard: "x", filename: "f", elementTag: "Alpha" });
  const up = await (await import("../src/app/api/upload/route.js")).POST(new Request("http://x/api/upload", { method: "POST", body }));
  assert.equal(up.status, 401);
  process.env.FAUCET_PRIVATE_KEY ||= ethers.Wallet.createRandom().privateKey;
  const fa = await (await import("../src/app/api/faucet/route.js")).POST(new Request("http://x/api/faucet", { method: "POST", body }));
  assert.equal(fa.status, 401);
});
