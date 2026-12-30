// src/lib/nodePublicStatus.js
//
// Bug report 6b3384af: anyone could send one signed heartbeat from a wallet that was never registered on-chain and be listed publicly at
// 100% uptime. Two causes, both answered here:
//   - registration was never checked: withChainStatus() reads InayaNodeRegistry (the source of truth) and keeps the answer on the node's
//     own document, so a public page does not cost one chain read per node per visit;
//   - the stored score is only recomputed when a heartbeat arrives: see liveUptimeScoreBps() in nodeReputation.js.

import { ethers } from "ethers";
import { getOnChainNodeInfo, NODE_REGISTRY_ADDRESS } from "./nodeChainReads.js";

const REGISTERED_TTL_MS = 24 * 60 * 60 * 1000;
const UNREGISTERED_TTL_MS = 10 * 60 * 1000; // short, so an operator who has just registered appears soon
const MAX_CHAIN_READS = 60; // per call; the rest are read on the next ones
const CHAIN_TIMEOUT_MS = 4000;

const walletOf = (node) => [node.operatorWallet, node.nodeId].find((w) => typeof w === "string" && ethers.isAddress(w)) || null;

async function readChain(wallet) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), CHAIN_TIMEOUT_MS); });
  try {
    const info = await Promise.race([getOnChainNodeInfo(wallet), timeout]);
    return !info || info.error ? null : info.isRegistered === true;
  } finally { clearTimeout(timer); }
}

/** Adds `registeredOnChain` to each node: true, false, or null when the chain could not be read (an outage is never taken as "not registered").
 *  The rows must carry _id, nodeId, operatorWallet and chainCheck. */
export async function withChainStatus(collection, rows, now = Date.now()) {
  let reads = 0;
  return Promise.all(rows.map(async (node) => {
    const wallet = walletOf(node);
    if (!wallet) return { ...node, registeredOnChain: false };
    const known = node.chainCheck?.wallet === wallet && node.chainCheck.registry === NODE_REGISTRY_ADDRESS ? node.chainCheck : null; // an answer about another wallet, or from another contract, is no answer
    const age = known?.at ? now - new Date(known.at).getTime() : Infinity;
    if (known && age < (known.registered ? REGISTERED_TTL_MS : UNREGISTERED_TTL_MS)) return { ...node, registeredOnChain: known.registered };
    const registered = reads++ < MAX_CHAIN_READS ? await readChain(wallet) : null;
    if (registered === null) return { ...node, registeredOnChain: known ? known.registered : null };
    await collection.updateOne({ _id: node._id }, { $set: { chainCheck: { wallet, registry: NODE_REGISTRY_ADDRESS, registered, at: new Date(now) } } }).catch(() => {});
    return { ...node, registeredOnChain: registered };
  }));
}
