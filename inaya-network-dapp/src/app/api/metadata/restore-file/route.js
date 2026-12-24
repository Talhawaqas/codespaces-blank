// app/api/metadata/restore-file/route.js
//
// POST /api/metadata/restore-file
// Body: { fileHash, address, message, signature, timestamp }
//
// Undoes a prior delete-file call -- clears deletedAt, matching
// custody-sdk's metadata.js restoreFile() comment exactly.

import { NextResponse } from "next/server";
import { connectToDatabase } from "../../../../lib/mongodb";
import { verifyMetadataAuth, verifyOnChainFileOwner } from "../../../../lib/metadata-auth";
import { badInput } from "../../../../lib/badInput.js";

export async function POST(req) {
  try {
    const { fileHash, address, message, signature, timestamp } = ((await req.json()) ?? {});
    if (!fileHash) {
      return NextResponse.json({ error: "fileHash is required." }, { status: 400 });
    }

    verifyMetadataAuth({ action: "restoreFile", resourceId: fileHash, address, message, signature, timestamp });
    await verifyOnChainFileOwner(fileHash, address);

    const { db } = await connectToDatabase();
    const result = await db.collection("metadata_files").findOneAndUpdate(
      { fileHash, owner: address.toLowerCase() },
      { $set: { deletedAt: null } },
      { returnDocument: "after" }
    );
    if (!result) {
      return NextResponse.json({ error: `No registered metadata found for fileHash "${fileHash}" — call registerFileMetadata() first.` }, { status: 404 });
    }

    return NextResponse.json(result);
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("metadata/restore-file failed:", err);
    return NextResponse.json({ error: err.message }, { status: 403 });
  }
}
