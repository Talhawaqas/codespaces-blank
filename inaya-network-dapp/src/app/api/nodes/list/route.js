import { NextResponse } from 'next/server';
import clientPromise from '@/lib/mongodb';
import { withChainStatus } from '@/lib/nodePublicStatus.js';
import { liveUptimeScoreBps } from '@/lib/nodeReputation.js';

// Yeh line Next.js ko build time par static generation karne se rokegi
export const dynamic = 'force-dynamic';

const PUBLIC_NODE_FIELDS = { nodeId: 1, operatorWallet: 1, tier: 1, totalCapacityGB: 1, usedCapacityGB: 1, shardsStored: 1, uptimeScoreBps: 1, acceptingNewShards: 1, registeredAt: 1, lastHeartbeatAt: 1 };

export async function GET() {
  try {
    const client = await clientPromise;
    if (!client) {
      throw new Error('Database client undefined during execution');
    }
    const db = client.db('inaya_network');
    // SQA-013 (S3): this public route returned every stored field of every node (heartbeat logs, daemon error messages, restart counts...), while
    // its sibling /api/nodes/operator/network promises never to expose another operator's private telemetry. Only the public listing fields remain.
    const collection = db.collection('nodes');
    // heartbeatLog and chainCheck are read for the two checks below and never returned.
    const rows = await collection.find({}, { projection: { ...PUBLIC_NODE_FIELDS, heartbeatLog: 1, chainCheck: 1 } }).sort({ registeredAt: -1 }).limit(1000).toArray();
    const nodes = (await withChainStatus(collection, rows))
      .filter((n) => n.registeredOnChain !== false)
      .map(({ _id, heartbeatLog, chainCheck, ...n }) => ({ ...n, uptimeScoreBps: liveUptimeScoreBps({ ...n, heartbeatLog }) }));
    return NextResponse.json({ success: true, count: nodes.length, nodes });
  } catch (err) {
    console.error('List nodes error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
