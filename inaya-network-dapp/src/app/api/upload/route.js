import { requireWalletPass } from "../../../lib/walletReadAuth.js";
import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { replicateShard } from '@/lib/backupEngine';
import { getRawSessionToken, getSession } from '@/lib/orgs';
import { randomBytes } from 'node:crypto';
import { getProvider, listAvailableProviders, workspaceProviderOrder } from '@/lib/pinningProviders/index.js';
import { realStorageAllowed } from '@/lib/pinningProviders/testGuard.js';
import { badInput } from "../../../lib/badInput.js";
import { findBlock, admitWallet, hasHumanPass, BLOCKED_MESSAGE, BUSY_MESSAGE, HUMAN_PASS_MESSAGE, TESTNET_STORAGE_BYTES, TESTNET_TIER } from "../../../lib/walletAbuse.js";
import { getClientIp } from "../../../lib/rateLimit.js";
import { cardCustomerEmail } from "../../../lib/cardCustomer.js";

// Backup & Recovery Mechanism (docs/backup-redundancy-architecture.md) — best-effort fan-out to a
// second pinning provider after THIS route's own primary Pinata pin succeeds, bounded by a soft
// timeout so a slow/unreachable secondary provider adds at most REPLICATE_SOFT_TIMEOUT_MS to the
// upload response, never longer. Deliberately AWAITED (not left truly detached after the
// response is sent) -- Vercel serverless functions don't guarantee unawaited work continues
// running once a response has gone out, so "best-effort" here means "bounded-latency, not
// blocking indefinitely," not "run after we've already responded." Any failure or timeout is
// swallowed (never fails the upload itself) -- the check-pins cron is the real safety net for
// anything that doesn't complete here (see backupEngine.js's own module comment).
const REPLICATE_SOFT_TIMEOUT_MS = 8000;

// walletAddress used to be optional -- the per-wallet subscription/rate-limit check below only
// ran when it was present, so simply omitting it from the request body bypassed every limit and
// turned this route into an unauthenticated, unmetered proxy to Inaya's own billed Pinata
// account. A caller now needs EITHER a real walletAddress OR an active Business Workspace
// session (see the POST handler) -- something this app can actually hold accountable for usage.
// MAX_ENCODED_SHARD_LENGTH bounds the other half of that gap -- an unbounded payload size, even
// from an identified caller, is still a cost/DoS vector against Pinata. ~6MB raw per shard
// (base64 adds ~33%) comfortably covers this app's client-side sharding while staying well under
// what a single pin request should reasonably need.
const MAX_ENCODED_SHARD_LENGTH = 8 * 1024 * 1024;

// Pins one shard: Pinata first (the established primary), then every other configured provider (Filebase in
// production; the local store during test runs, see pinningProviders/testGuard.js). SQA 17 Nov 2026: Pinata's
// plan filled up and, with no fallback, every Workspace upload failed; its error text (which can echo
// credentials) was also passed straight back to the browser. Now a refusal falls through to the next provider,
// and provider responses are only ever logged by status.
// Business Workspace callers (session, no wallet) go Filebase first and fall back to Pinata (owner decision, 17 Nov
// 2026); the wallet dApp flow keeps Pinata first. The shard body is the same JSON either way, and the returned CID is a
// real IPFS CID, so every reader resolves it through the same gateways.
async function pinShardWorkspace(content, name) {
  const unique = `${name}_${Date.now()}_${randomBytes(4).toString("hex")}`;
  for (const providerName of workspaceProviderOrder()) {
    if (providerName === "pinata") {
      const r = await pinToPinata(content, name);
      if (r) return r;
      continue;
    }
    try {
      const r = await getProvider(providerName).pin(JSON.stringify(content), { name: unique });
      return { provider: r.provider, cid: r.cid, providerRef: r.providerRef };
    } catch (err) {
      console.error(`upload: provider ${providerName} refused the pin -`, String(err?.message || "").slice(0, 80));
    }
  }
  return null;
}

// Pinata pin through the same pinJSONToIPFS call the dApp has always used; null when refused or unreachable.
async function pinToPinata(content, name) {
  const jwt = (process.env.PINATA_JWT || "").trim();
  if (!jwt || !realStorageAllowed()) return null;
  try {
    const response = await fetch("https://api.pinata.cloud/pinning/pinJSONToIPFS", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ pinataContent: content, pinataMetadata: { name } }),
    });
    if (response.ok) {
      const data = await response.json();
      return { provider: "pinata", cid: data.IpfsHash, providerRef: data.IpfsHash };
    }
    console.error("upload: Pinata refused the pin, status", response.status, "- trying the next provider");
  } catch (err) {
    console.error("upload: Pinata unreachable -", err?.name || "error", "- trying the next provider");
  }
  return null;
}

async function pinShardWithFallback(content, name) {
  const jwt = (process.env.PINATA_JWT || "").trim();
  if (jwt && realStorageAllowed()) {
    try {
      const response = await fetch("https://api.pinata.cloud/pinning/pinJSONToIPFS", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt}` },
        body: JSON.stringify({ pinataContent: content, pinataMetadata: { name } }),
      });
      if (response.ok) {
        const data = await response.json();
        return { provider: "pinata", cid: data.IpfsHash, providerRef: data.IpfsHash };
      }
      console.error("upload: Pinata refused the pin, status", response.status, "- trying the next provider");
    } catch (err) {
      console.error("upload: Pinata unreachable -", err?.name || "error", "- trying the next provider");
    }
  }
  // Same JSON body Pinata stores, so every reader's `.shard` lookup works unchanged. Unique object names: two
  // uploads of files with the same name must never overwrite each other at an S3-style provider.
  const unique = `${name}_${Date.now()}_${randomBytes(4).toString("hex")}`;
  for (const providerName of listAvailableProviders().filter((p) => p !== "pinata")) {
    try {
      const r = await getProvider(providerName).pin(JSON.stringify(content), { name: unique });
      return { provider: r.provider, cid: r.cid, providerRef: r.providerRef };
    } catch (err) {
      console.error(`upload: provider ${providerName} refused the pin -`, String(err?.message || "").slice(0, 80));
    }
  }
  return null;
}

async function replicateShardBestEffort({ fileHash, shardId, content, primaryProvider, primaryCid, primaryProviderRef = primaryCid }) {
  if (!fileHash || !shardId) return; // caller (below) only has a real fileHash/shardId once the client sends them — see the request body change
  const timeout = new Promise((resolve) => setTimeout(resolve, REPLICATE_SOFT_TIMEOUT_MS));
  try {
    await Promise.race([replicateShard({ fileHash, shardId, content, primaryProvider, primaryCid, primaryProviderRef }), timeout]);
  } catch (err) {
    console.error('backup replicateShard (best-effort) failed:', err.message);
  }
}

export async function POST(request) {
  try {
    const body = ((await request.json()) ?? {});
    const { encryptedShard, filename, elementTag, walletAddress, fileHash, shardId } = body;

    // Two legitimate, unrelated callers share this one route: the wallet-connected PAYG/B2B
    // upload flow (page.js, sends walletAddress, metered below by the subscription check) and
    // the session-authenticated Business Workspace flow (clientCrypto.js, no wallet at all --
    // org membership is the identity there). Either is an acceptable caller; NEITHER is what let
    // this route be hit anonymously before -- a request with no session AND no walletAddress has
    // nothing this app can hold accountable for usage, so it's rejected outright.
    const hasWalletAddress = typeof walletAddress === 'string' && /^0x[a-fA-F0-9]{40}$/.test(walletAddress);
    const session = hasWalletAddress ? null : await getSession(getRawSessionToken(request));
    // Third caller (30 Dec 2026): a card customer, who has neither. Refused since the anonymous upload hole was closed; the
    // signed cookie (cardCustomer.js) is only ever given after a paid checkout, so it names someone accountable.
    const cardEmail = hasWalletAddress || session ? null : cardCustomerEmail(request);
    if (!hasWalletAddress && !session && !cardEmail) {
      return NextResponse.json({ error: "A valid walletAddress or an active session is required." }, { status: 401 });
    }
    // Security Review 8 Dec 2026 (F2): a walletAddress alone no longer identifies the caller; the wallet must prove it signed.
    if (hasWalletAddress) {
      const denied = requireWalletPass(request, walletAddress);
      if (denied) return NextResponse.json({ error: denied.error, code: denied.code }, { status: denied.status });
    }
    if (typeof encryptedShard !== 'string' || encryptedShard.length === 0 || encryptedShard.length > MAX_ENCODED_SHARD_LENGTH) {
      return NextResponse.json({ error: "encryptedShard is missing or exceeds the size limit." }, { status: 413 });
    }


    // 🔒 MONGO-BACKED B2B SUBSCRIPTION CHECK SYSTEM -- only applies to the wallet and card callers; a session-authenticated
    // Business Workspace caller has neither to key this on.
    if (hasWalletAddress || cardEmail) {
      // Bot protection (28 Dec 2026): a blocked wallet or IP stores nothing.
      if (await findBlock({ wallet: hasWalletAddress ? walletAddress : null, ip: getClientIp(request) })) {
        return NextResponse.json({ error: BLOCKED_MESSAGE }, { status: 403 });
      }
      // Human check (founder decision, 30 Dec 2026): 511 old wallets came back on 29 Dec and stored files without one. The
      // phone app cannot show the check, but it connects the person's own wallet and shows this message, so they verify the
      // same wallet on the website. No exception for the app: a script could claim to be it.
      if (hasWalletAddress && !(await hasHumanPass(walletAddress))) return NextResponse.json({ error: HUMAN_PASS_MESSAGE, code: "HUMAN_CHECK" }, { status: 403 });
      if (hasWalletAddress && !(await admitWallet(walletAddress)).ok) return NextResponse.json({ error: BUSY_MESSAGE, code: "BUSY" }, { status: 429 });
      // Stronger bot block (29 Dec 2026): only a few never-seen wallets may start uploading each hour, site-wide.
      const { db } = await connectToDatabase();
      const subscriptionsCollection = db.collection("user_subscriptions");
      const cleanWallet = cardEmail ? `card:${cardEmail}` : walletAddress.toLowerCase();

      // Testnet storage is 100 MB per wallet (founder decision, 28 Dec 2026). The tier is no longer taken from the
      // request: any wallet used to be able to name itself "250 TB / Year". One atomic update counts the request and
      // the stored bytes, and refuses once either limit would be passed.
      const size = encryptedShard.length;
      await subscriptionsCollection.updateOne(
        { walletAddress: cleanWallet },
        { $setOnInsert: { walletAddress: cleanWallet, apiRequestsCount: 0, maxApiLimit: 15000000, bytesUsed: 0, lastReset: new Date() } },
        { upsert: true }
      ).catch((err) => { if (err?.code !== 11000) throw err; });
      const admitted = await subscriptionsCollection.findOneAndUpdate(
        {
          walletAddress: cleanWallet,
          $expr: {
            $and: [
              { $lt: [{ $ifNull: ["$apiRequestsCount", 0] }, { $ifNull: ["$maxApiLimit", 15000000] }] },
              { $lte: [{ $add: [{ $ifNull: ["$bytesUsed", 0] }, size] }, TESTNET_STORAGE_BYTES] },
            ],
          },
        },
        { $inc: { apiRequestsCount: 1, bytesUsed: size }, $set: { tier: TESTNET_TIER, storageLimitBytes: TESTNET_STORAGE_BYTES } }
      );
      if (!admitted) {
        return NextResponse.json({ error: cardEmail ? "You have used your 100 MB of testnet storage (or your request limit)." : "This wallet has used its 100 MB of testnet storage (or its request limit)." }, { status: 429 });
      }
    }

    const pinContent = { shard: encryptedShard, element: elementTag };
    const pinName = `inaya_next_${elementTag}_${filename}`;
    const pinned = hasWalletAddress || cardEmail ? await pinShardWithFallback(pinContent, pinName) : await pinShardWorkspace(pinContent, pinName);
    if (!pinned) {
      return NextResponse.json({ error: "Storage is temporarily unavailable. Please try again in a few minutes." }, { status: 503 });
    }

    await replicateShardBestEffort({ fileHash, shardId, content: encryptedShard, primaryProvider: pinned.provider, primaryCid: pinned.cid, primaryProviderRef: pinned.providerRef });

    return NextResponse.json({ IpfsHash: pinned.cid });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}