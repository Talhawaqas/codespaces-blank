// src/format.js -- shared formatting for the CLI progress line and the
// desktop app (bytes, durations, a text progress bar).

export function formatBytes(n) {
  if (n == null || !Number.isFinite(n)) return "?";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function formatDuration(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return "--";
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m) return `${m}m ${String(sec).padStart(2, "0")}s`;
  return `${sec}s`;
}

export function progressLine(p, width = 24) {
  const pct = p.percent;
  const filled = pct == null ? 0 : Math.round((pct / 100) * width);
  const bar = pct == null ? "" : `[${"#".repeat(filled)}${"-".repeat(width - filled)}] ${pct.toFixed(1).padStart(5)}%  `;
  const objs = p.totalObjects != null ? `${p.objectsDone}/${p.totalObjects} objects` : `${p.objectsDone} objects`;
  const bytes = p.totalBytes != null ? `${formatBytes(p.bytesDone)} / ${formatBytes(p.totalBytes)}` : formatBytes(p.bytesDone);
  const rate = `${formatBytes(p.rateBytesPerSec)}/s`;
  const eta = p.etaSeconds != null ? `  ETA ${formatDuration(p.etaSeconds)}` : "";
  return `${bar}${objs}  ${bytes}  ${rate}${eta}`;
}
