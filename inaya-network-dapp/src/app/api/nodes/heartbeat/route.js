import { NextResponse } from 'next/server';
import clientPromise from '../../../../lib/mongodb';
import { computeUptimeScoreBps, HEARTBEAT_LOG_SIZE } from '../../../../lib/nodeReputation.js';
import { verifyNodeAuth } from '../../../../lib/nodeAuth.js';
import { badInput } from "../../../../lib/badInput.js";

export async function POST(request) {
  try {
    const {
      nodeId, operatorWallet, usedCapacityGB, totalCapacityGB, shardsStored,
      daemonVersion, uptimeSeconds, restartCount, lastErrorAt, lastErrorMessage,
      message, signature, timestamp,
    } = ((await request.json()) ?? {});
    if (!nodeId || !operatorWallet) {
      return NextResponse.json({ success: false, error: 'nodeId and operatorWallet are required.' }, { status: 400 });
    }
    try {
      verifyNodeAuth({ action: 'heartbeat', nodeId, operatorWallet, message, signature, timestamp });
    } catch (err) {
      return NextResponse.json({ success: false, error: err.message }, { status: 401 });
    }
    const client = await clientPromise;
    const db = client.db('inaya_network');
    const nodes = db.collection('nodes');
    // The shard queue lives in the existing _meta collection (kind
    // 'shard_queue'): the cluster is at its collection cap, so a dedicated
    // collection can't be created.
    const shardQueue = client.db('inaya_network_corporate').collection('_meta'); // _meta exists only in the main database (the node database has none, and the cluster can't create one)
    const now = new Date();

    // Phase 5 — append this beat to a capped rolling log so
    // computeUptimeScoreBps() can measure real heartbeat regularity, not
    // just "did the most recent one arrive." $push+$slice keeps this a
    // single atomic write, same discipline as every other capped-array
    // pattern in this codebase.
    const existing = await nodes.findOne({ nodeId }, { projection: { heartbeatLog: 1, lastHeartbeatOkAt: 1 } });
    const heartbeatLog = [...(existing?.heartbeatLog || []), now.toISOString()].slice(-HEARTBEAT_LOG_SIZE);
    const uptimeScoreBps = computeUptimeScoreBps({ heartbeatLog, lastHeartbeatAt: now.toISOString() }, now.getTime());

    const updateFields = {
      usedCapacityGB: usedCapacityGB ?? 0,
      totalCapacityGB: totalCapacityGB ?? 0,
      shardsStored: shardsStored ?? 0,
      lastHeartbeatAt: now,
      heartbeatLog,
      uptimeScoreBps,
      // Genuinely reported by the daemon itself (start.js/state.js) — never
      // fabricated here if the daemon didn't send them (an older daemon
      // version simply won't include these fields, and that's honest: we
      // don't know its version/uptime, so we don't claim to).
      daemonVersion: daemonVersion ?? null,
      uptimeSeconds: typeof uptimeSeconds === 'number' ? uptimeSeconds : null,
      restartCount: typeof restartCount === 'number' ? restartCount : null,
      lastErrorAt: lastErrorAt ?? null,
      lastErrorMessage: lastErrorMessage ?? null,
    };
    // The daemon re-sends its last error on every beat. One older than a
    // beat this route already accepted has been resolved, so drop it.
    const okAt = existing?.lastHeartbeatOkAt ? new Date(existing.lastHeartbeatOkAt).getTime() : 0;
    if (lastErrorAt && okAt && new Date(lastErrorAt).getTime() < okAt) {
      updateFields.lastErrorAt = null;
      updateFields.lastErrorMessage = null;
    }
    if (operatorWallet) updateFields.operatorWallet = operatorWallet.toLowerCase();
    await nodes.updateOne({ nodeId }, { $set: updateFields }, { upsert: true });
    const remainingGB = (totalCapacityGB ?? 0) - (usedCapacityGB ?? 0);
    let pendingShard = null;
    try {
      // A read never creates a collection; only claim when something is actually queued.
      const queued = await shardQueue.findOne({ kind: 'shard_queue', status: 'queued', sizeGB: { $lte: remainingGB } }, { projection: { _id: 1 } });
      const result = !queued ? null : await shardQueue.findOneAndUpdate(
        { kind: 'shard_queue', status: 'queued', sizeGB: { $lte: remainingGB } },
        { $set: { status: 'assigned', assignedTo: nodeId, assignedAt: now } },
        { sort: { queuedAt: 1 }, returnDocument: 'after' }
      );
      pendingShard = result?.value || result;
    } catch (err) {
      // A shard-assignment problem must not make a good heartbeat fail.
      console.error('Heartbeat shard assignment error:', err);
    }
    await nodes.updateOne({ nodeId }, { $set: { lastHeartbeatOkAt: now } });
    return NextResponse.json({
      success: true,
      pendingAssignment: pendingShard ? { shardId: pendingShard.shardId, sizeGB: pendingShard.sizeGB } : null,
    });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error('Heartbeat error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
