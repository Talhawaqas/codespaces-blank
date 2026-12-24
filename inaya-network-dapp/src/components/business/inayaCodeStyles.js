// Shared classes and small helpers of the Inaya Code screens (theme tokens, so every theme reads correctly).
export const panel = "bg-[var(--inaya-surface)] text-[var(--inaya-text-primary)] border border-[var(--inaya-overlay-10)] rounded-xl p-4 space-y-3";
export const btn = "px-4 py-2 min-h-[40px] rounded-lg bg-slate-900 text-white border border-slate-700 text-sm font-medium disabled:opacity-50";
export const ghost = "px-3 py-2 min-h-[40px] rounded-lg border border-[var(--inaya-border)] text-[var(--inaya-text-primary)] text-sm disabled:opacity-50";
export const field = "bg-[var(--inaya-surface)] text-[var(--inaya-text-primary)] border border-[var(--inaya-border)] rounded-lg px-3 py-2 min-h-[40px] text-sm";
export const muted = "text-xs text-[var(--inaya-text-muted)]";
export const danger = "text-sm text-[var(--inaya-danger)]";
const short = (n) => String(Number(n.toFixed(1)));
export const sizeText = (n) => (!n ? "0 KB" : n >= 1024 ** 4 ? `${short(n / 1024 ** 4)} TB` : n >= 1024 ** 3 ? `${short(n / 1024 ** 3)} GB` : n >= 1024 ** 2 ? `${short(n / 1024 ** 2)} MB` : `${Math.max(1, Math.ceil(n / 1024))} KB`);
