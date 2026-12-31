// src/lib/daemonRelease.js -- the node daemon version approved for automatic updates (see api/nodes/daemon-release).
// Approving a new version = change APPROVED_DAEMON_VERSION (or set NODE_DAEMON_APPROVED_VERSION) after it is published and tested.
export const APPROVED_DAEMON_VERSION = "0.2.0";
export function approvedVersion(env = process.env) {
  const v = String(env.NODE_DAEMON_APPROVED_VERSION || APPROVED_DAEMON_VERSION).trim();
  return /^\d+\.\d+\.\d+$/.test(v) ? v : APPROVED_DAEMON_VERSION;
}
// Is this node older than the approved version? Reads the first three numbers ("0.1.3-desktop.0.1.0" -> 0.1.3).
// A node that sent no version, or runs its own client with another naming, is never called outdated.
export function isOutdatedDaemon(version, approved = approvedVersion()) {
  const parse = (v) => /^(\d+)\.(\d+)\.(\d+)(?![\d.])/.exec(String(v || ""))?.slice(1).map(Number);
  const a = parse(version), b = parse(approved);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}
