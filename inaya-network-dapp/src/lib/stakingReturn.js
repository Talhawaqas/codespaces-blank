// src/lib/stakingReturn.js
//
// Founder's decision, 27 Dec 2026: the founder's own staking reward goes back to the staking pool. Two on-chain steps from
// the deployer wallet (the faucet's key, which never leaves the server): claimReward(), then fundRewardPool() with exactly
// the amount the claim paid out. Nothing else can be sent from here: no amount or address is taken from the caller.
//
// Every transaction is signed and SAVED before it is broadcast. If the server stops half way, the next press goes on with
// the same transaction (which the chain can only accept once) and never claims or pays twice.

import { ethers } from "ethers";
import { connectToDatabase } from "./mongodb.js";

const ID = "staking:founder-return";
const LOCK_MS = 3 * 60_000;
const ABI = [
  "function owner() view returns (address)", "function rewardToken() view returns (address)",
  "function earned(address) view returns (uint256)", "function userStakedBalance(address) view returns (uint256)",
  "function rewardPoolBalance() view returns (uint256)", "function claimReward()", "function fundRewardPool(uint256)",
  "event RewardPaid(address indexed user, uint256 reward)",
];
const ERC20 = ["function allowance(address,address) view returns (uint256)", "function approve(address,uint256) returns (bool)"];
const fmt = (v) => ethers.formatEther(v);

export function liveChain() {
  const key = process.env.FAUCET_PRIVATE_KEY;
  if (!key) throw new Error("The wallet is not configured on this server.");
  const provider = new ethers.JsonRpcProvider(process.env.BNB_TESTNET_RPC || "https://data-seed-prebsc-1-s1.binance.org:8545/");
  return { wallet: new ethers.Wallet(key, provider), staking: process.env.NEXT_PUBLIC_STAKING_ADDRESS || "0xc465279444Cb0E10c69D0769CDae31E457eA660f", chainId: 97n };
}

async function open({ wallet, staking, chainId }) {
  const net = await wallet.provider.getNetwork();
  if (net.chainId !== chainId) throw new Error("Wrong network. Nothing was sent.");
  const c = new ethers.Contract(staking, ABI, wallet);
  // fundRewardPool is for the owner only: without this check a claim could go out that cannot be given back.
  if ((await c.owner()).toLowerCase() !== wallet.address.toLowerCase()) throw new Error("This server's wallet does not own the staking contract. Nothing was sent.");
  return c;
}

async function store(givenDb) { return (givenDb || (await connectToDatabase()).db).collection("calendar_records"); }

export async function returnStatus({ chain = liveChain(), db = null } = {}) {
  const c = await open(chain); const records = await store(db); const me = chain.wallet.address;
  const [reward, staked, pool, doc] = await Promise.all([c.earned(me), c.userStakedBalance(me), c.rewardPoolBalance(), records.findOne({ _id: ID })]);
  return { wallet: me, reward: fmt(reward), staked: fmt(staked), pool: fmt(pool), unfinished: Boolean(doc?.job), claimedNotReturned: doc?.job?.amount ? fmt(doc.job.amount) : null, history: (doc?.history || []).slice(-10).reverse() };
}

/** Sends one transaction exactly once. `step` is where it is saved inside the job. Returns its receipt. */
async function sendOnce({ records, job, step, chain, build }) {
  const { wallet } = chain; const p = wallet.provider;
  for (let round = 0; round < 3; round++) {
    let saved = job[step];
    if (!saved) {
      const tx = await wallet.populateTransaction(await build());
      tx.gasLimit = (BigInt(tx.gasLimit) * 3n) / 2n; // the reward changes every second, so the exact estimate can be a little too low
      const raw = await wallet.signTransaction(tx);
      saved = { hash: ethers.keccak256(raw), raw, nonce: tx.nonce };
      job[step] = saved;
      await records.updateOne({ _id: ID }, { $set: { [`job.${step}`]: saved } });
    }
    let receipt = await p.getTransactionReceipt(saved.hash);
    if (!receipt) {
      try { await p.broadcastTransaction(saved.raw); } catch { /* already known, or its number was taken: decided below */ }
      const taken = (await p.getTransactionCount(wallet.address, "latest")) > saved.nonce; // already decided: no need to wait
      receipt = taken ? await p.getTransactionReceipt(saved.hash) : await p.waitForTransaction(saved.hash, 1, 45_000).catch(() => null);
    }
    if (receipt?.status === 1) return receipt;
    if (receipt) { delete job[step]; await records.updateOne({ _id: ID }, { $unset: { [`job.${step}`]: "" } }); throw new Error("The testnet refused the transaction. Nothing moved in this step. Please press again."); }
    // No receipt. Only if its number has been used by another transaction (a faucet drip) can it never happen; then sign a new one.
    if ((await p.getTransactionCount(wallet.address, "latest")) <= saved.nonce) throw new Error("The testnet is slow. Nothing is lost: press the button again in a minute to continue.");
    if (await p.getTransactionReceipt(saved.hash)) continue;
    delete job[step];
    await records.updateOne({ _id: ID }, { $unset: { [`job.${step}`]: "" } });
  }
  throw new Error("The wallet is busy with other transactions. Please press again in a minute.");
}

export async function returnFounderReward({ chain = liveChain(), db = null, by = "admin" } = {}) {
  const c = await open(chain); const records = await store(db); const me = chain.wallet.address;
  await records.updateOne({ _id: ID }, { $setOnInsert: { kind: "staking_return", job: null, history: [], lockedUntil: new Date(0), createdAt: new Date() } }, { upsert: true });
  const doc = await records.findOneAndUpdate({ _id: ID, lockedUntil: { $lt: new Date() } }, { $set: { lockedUntil: new Date(Date.now() + LOCK_MS) } }, { returnDocument: "after" });
  if (!doc) throw new Error("This is already running. Please wait a minute.");
  try {
    let job = doc.job;
    if (!job) {
      if ((await c.earned(me)) === 0n) throw new Error("There is no reward to return.");
      job = { startedAt: new Date(), by };
      await records.updateOne({ _id: ID }, { $set: { job } });
    }
    const claim = await sendOnce({ records, job, step: "claim", chain, build: () => c.claimReward.populateTransaction() });
    if (!job.amount) {
      const paid = claim.logs.filter((l) => l.address.toLowerCase() === chain.staking.toLowerCase()).map((l) => c.interface.parseLog(l)).find((e) => e?.name === "RewardPaid" && e.args.user.toLowerCase() === me.toLowerCase());
      if (!paid) throw new Error("The claim shows no reward paid. Nothing was sent back.");
      job.amount = paid.args.reward.toString();
      await records.updateOne({ _id: ID }, { $set: { "job.amount": job.amount } });
    }
    const amount = BigInt(job.amount);
    const token = new ethers.Contract(await c.rewardToken(), ERC20, chain.wallet);
    if (!job.fund && (await token.allowance(me, chain.staking)) < amount) await sendOnce({ records, job, step: "approve", chain, build: () => token.approve.populateTransaction(chain.staking, amount) });
    const fund = await sendOnce({ records, job, step: "fund", chain, build: () => c.fundRewardPool.populateTransaction(amount) });
    const line = { amount: fmt(amount), claimTx: claim.hash, returnTx: fund.hash, at: new Date(), by: job.by };
    await records.updateOne({ _id: ID }, { $set: { job: null }, $push: { history: line } });
    return line;
  } finally {
    await records.updateOne({ _id: ID }, { $set: { lockedUntil: new Date(0) } });
  }
}
