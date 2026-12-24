import { NextResponse } from 'next/server';
import clientPromise from '../../../../lib/mongodb.js';
import { verifyMetadataAuth } from '../../../../lib/metadata-auth.js';
import { checkRateLimit } from '../../../../lib/rateLimit.js';
import { badInput } from "../../../../lib/badInput.js";

export async function POST(request) {
  try {
    const { shardId, sizeGB, address, message, signature, timestamp } = ((await request.json()) ?? {});
    if (!shardId || typeof shardId !== 'string' || shardId.length > 200 || typeof sizeGB !== 'number' || !Number.isFinite(sizeGB) || sizeGB <= 0 || sizeGB > 1000) {
      return NextResponse.json(
        { success: false, error: 'shardId and sizeGB (number) are required.' },
        { status: 400 }
      );
    }
    // SQA (S2): anyone could fill the shard queue. The caller must prove control of a wallet and is rate limited.
    try {
      verifyMetadataAuth({ action: 'queueShard', resourceId: shardId, extra: { sizeGB }, address, message, signature, timestamp });
    } catch (err) {
      return NextResponse.json({ success: false, error: err.message }, { status: 401 });
    }
    try {
      await checkRateLimit({ action: 'nodes:queue-shard', key: String(address).toLowerCase(), max: 300, windowMs: 60 * 60 * 1000 });
    } catch (err) {
      return NextResponse.json({ success: false, error: err.message }, { status: 429 });
    }
    const client = await clientPromise;
    const db = client.db('inaya_network');
    // Stored in the existing _meta collection (kind 'shard_queue'): no new collections.
    const shardQueue = client.db('inaya_network_corporate').collection('_meta'); // _meta exists only in the main database (the node database has none, and the cluster can't create one)
    const existing = await shardQueue.findOne({ kind: 'shard_queue', shardId });
    if (existing) {
      return NextResponse.json({ success: true, message: 'Shard already queued or assigned.', shard: existing });
    }
    const shard = { _id: `shard_queue:${shardId}`, kind: 'shard_queue', shardId, sizeGB, status: 'queued', queuedAt: new Date(), assignedTo: null };
    await shardQueue.insertOne(shard);
    return NextResponse.json({ success: true, shard });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error('Queue shard error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
