// src/lib/daemonRelease.js -- the node daemon version approved for automatic updates (see api/nodes/daemon-release).
// Approving a new version = change APPROVED_DAEMON_VERSION (or set NODE_DAEMON_APPROVED_VERSION) after it is published and tested.
export const APPROVED_DAEMON_VERSION = "0.2.0";
export function approvedVersion(env = process.env) {
  const v = String(env.NODE_DAEMON_APPROVED_VERSION || APPROVED_DAEMON_VERSION).trim();
  return /^\d+\.\d+\.\d+$/.test(v) ? v : APPROVED_DAEMON_VERSION;
}
