// app/api/metadata/list-files/route.js
//
// GET /api/metadata/list-files?owner=0x...&folderId=...&includeDeleted=false
//
// Read-only, not signature-gated (see metadata.js's module comment on
// Now gated by a 24h wallet read pass (walletReadAuth.js, Security Review 8 Dec 2026).
// read trust tiers). The sole enumeration source for "which files does
// this wallet have" — InayaCustody has no reverse index/enumeration
// function on-chain (assets(bytes32) only supports single-fileHash
// lookups), so this off-chain collection is the only place a full list
// can come from at all. Analytics cross-checks each returned fileHash
// against assets(fileHash) individually rather than trusting this list
// blindly — see custody-sdk's src/analytics.js for that reconciliation.

import { NextResponse } from "next/server";
import { requireWalletPass } from "../../../../lib/walletReadAuth.js";
import { connectToDatabase } from "../../../../lib/mongodb";

export async function GET(req) {
  const owner = req.nextUrl.searchParams.get("owner");
  const folderId = req.nextUrl.searchParams.get("folderId");
  const includeDeleted = req.nextUrl.searchParams.get("includeDeleted") === "true";
  if (!owner) {
    return NextResponse.json({ error: "owner is required." }, { status: 400 });
  }
  // Security Review 8 Dec 2026 (F1): only the wallet itself may read its own list.
  const denied = requireWalletPass(req, owner);
  if (denied) return NextResponse.json({ error: denied.error, code: denied.code }, { status: denied.status });

  const query = { owner: owner.toLowerCase() };
  if (folderId !== null) query.folderId = folderId;
  if (!includeDeleted) query.deletedAt = null;

  const { db } = await connectToDatabase();
  const files = await db.collection("metadata_files").find(query).toArray();

  return NextResponse.json({ files });
}
