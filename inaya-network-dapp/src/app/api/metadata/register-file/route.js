// app/api/metadata/register-file/route.js
//
// POST /api/metadata/register-file
// Body: { fileHash, filename, folderId, fileSizeBytes, address, message, signature, timestamp }
//
// Call right after anchorToLedger() succeeds. fileSizeBytes is stored as
// client-reported — the deployed InayaCustody contract's assets() getter
// doesn't expose the size it was written with (see src/lib/analytics.js
// in custody-sdk for the full explanation), so this route is the only
// place that number is ever recoverable from. It's covered by the same
// signature as filename/folderId (see metadata.js's registerFileMetadata()),
// so it can't be tampered with in transit, but it is NOT independently
// verified against on-chain state the way ownership is — Analytics
// documents this honestly rather than implying it's chain-verified.

import { NextResponse } from "next/server";
import { connectToDatabase } from "../../../../lib/mongodb";
import { verifyMetadataAuth, verifyOnChainFileOwner } from "../../../../lib/metadata-auth";
import { badInput } from "../../../../lib/badInput.js";
import { findBlock, noteFileSave, blockTarget, admitWallet, hasHumanPass, isBotFilePattern, BLOCKED_MESSAGE, BUSY_MESSAGE, HUMAN_PASS_MESSAGE, IP_BLOCK_MS } from "../../../../lib/walletAbuse.js";
import { getClientIp } from "../../../../lib/rateLimit.js";

export async function POST(req) {
  try {
    const { fileHash, filename, folderId = null, fileSizeBytes, address, message, signature, timestamp } = ((await req.json()) ?? {});
    if (!fileHash || !filename) {
      return NextResponse.json({ error: "fileHash and filename are required." }, { status: 400 });
    }

    verifyMetadataAuth({ action: "registerFileMetadata", resourceId: fileHash, extra: { filename, folderId, fileSizeBytes }, address, message, signature, timestamp });
    await verifyOnChainFileOwner(fileHash, address);

    // Bot protection (28 Dec 2026): blocked wallets and IPs save nothing, and a wallet saving files faster than a person
    // does is blocked automatically (with its IP for a day). Checked after the signature, so nobody can block someone else's wallet.
    const ip = getClientIp(req);
    if (await findBlock({ wallet: address, ip })) return NextResponse.json({ error: BLOCKED_MESSAGE }, { status: 403 });
    // Stronger bot block (29 Dec 2026, see walletAbuse.js): the bots' own file pattern is refused and the wallet blocked;
    // a wallet needs today's human check; only a few never-seen wallets may start each hour; new wallets get a lower limit.
    if (isBotFilePattern(filename, fileSizeBytes)) {
      await blockTarget({ wallet: address, ip, reason: "automatic: bot file pattern (sample-N.txt)", until: new Date(Date.now() + IP_BLOCK_MS) });
      return NextResponse.json({ error: BLOCKED_MESSAGE }, { status: 403 });
    }
    if (!(await hasHumanPass(address))) return NextResponse.json({ error: HUMAN_PASS_MESSAGE, code: "HUMAN_CHECK" }, { status: 403 });
    const admitted = await admitWallet(address);
    if (!admitted.ok) return NextResponse.json({ error: BUSY_MESSAGE, code: "BUSY" }, { status: 429 });
    if (await noteFileSave({ wallet: address, ip, isNew: admitted.isNew })) return NextResponse.json({ error: BLOCKED_MESSAGE }, { status: 403 });

    const { db } = await connectToDatabase();
    const now = new Date().toISOString();
    await db.collection("metadata_files").updateOne(
      { fileHash },
      {
        $set: {
          fileHash,
          owner: address.toLowerCase(),
          filename,
          folderId,
          fileSizeBytes: fileSizeBytes !== undefined ? Number(fileSizeBytes) : null,
          updatedAt: now,
          deletedAt: null,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true }
    );

    const record = await db.collection("metadata_files").findOne({ fileHash });
    return NextResponse.json(record);
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("metadata/register-file failed:", err);
    return NextResponse.json({ error: err.message }, { status: 403 });
  }
}
