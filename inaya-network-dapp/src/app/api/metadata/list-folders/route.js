// app/api/metadata/list-folders/route.js
//
// GET /api/metadata/list-folders?owner=0x...&parentFolderId=...
//
// Read-only, not signature-gated -- same trust tier as list-files.
// Now gated by a 24h wallet read pass (walletReadAuth.js, Security Review 8 Dec 2026).
// parentFolderId omitted or absent means root-level folders (matching
// custody-sdk's metadata.js listFolders({parentFolderId: null}) default).

import { NextResponse } from "next/server";
import { requireWalletPass } from "../../../../lib/walletReadAuth.js";
import { connectToDatabase } from "../../../../lib/mongodb";

export async function GET(req) {
  const owner = req.nextUrl.searchParams.get("owner");
  const hasParent = req.nextUrl.searchParams.has("parentFolderId");
  const parentFolderId = hasParent ? req.nextUrl.searchParams.get("parentFolderId") : null;
  if (!owner) {
    return NextResponse.json({ error: "owner is required." }, { status: 400 });
  }
  // Security Review 8 Dec 2026 (F1): only the wallet itself may read its own list.
  const denied = requireWalletPass(req, owner);
  if (denied) return NextResponse.json({ error: denied.error, code: denied.code }, { status: denied.status });

  const query = { owner: owner.toLowerCase(), parentFolderId, deletedAt: null };

  const { db } = await connectToDatabase();
  const folders = await db.collection("metadata_folders").find(query).toArray();

  return NextResponse.json({ folders });
}
