"use client";

// src/components/support/ScreenshotComposer.js
//
// Visual Support VS-01: the screenshot part of a support message, shared by the Help panel and the Help & Support form.
//   - pick (file picker / phone photo picker), paste or drag and drop PNG, JPEG or WebP;
//   - optional "cover private details" step (black boxes drawn on the image before it leaves the device);
//   - the image is shrunk and re-encoded in the browser (this also drops photo metadata), then uploaded with progress,
//     retry and cancel; the server checks and re-encodes it again;
//   - a separate, unticked-by-default choice to let the AI read the screenshots (provider, purpose and retention shown).
// If anything here fails, the text part of the message still works.

import { useCallback, useEffect, useRef, useState } from "react";

const MAX_SIDE = 2560;
const UPLOAD_LIMIT = 4 * 1024 * 1024; // one request on the hosting platform

/**
 * `api` is the base path of the Visual Support routes: Inaya Help ("/api/help/visual") or a company's customer
 * portal ("/api/portal/<slug>/visual", which also needs `headers: { "X-Portal-Request": "1" }`).
 */
export function useScreenshots({ limits, api = HELP_API, headers = NO_HEADERS }) {
  const [items, setItems] = useState([]); // { key, file, url, status: preparing|uploading|ready|failed, progress, id, error, xhr }
  const itemsRef = useRef(items); itemsRef.current = items;
  const update = (key, patch) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  const upload = useCallback((key, blob, filename, extra) => {
    const fd = new FormData(); fd.append("file", blob, filename); for (const [k, v] of Object.entries(extra || {})) if (v) fd.append(k, v);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", api);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) update(key, { progress: Math.round((e.loaded / e.total) * 100) }); };
    xhr.onload = () => { let j = {}; try { j = JSON.parse(xhr.responseText || "{}"); } catch { /* keep {} */ } if (xhr.status >= 200 && xhr.status < 300 && j.attachment) update(key, { status: "ready", id: j.attachment.id, progress: 100, xhr: null }); else update(key, { status: "failed", error: j.error || "Upload failed.", xhr: null }); };
    xhr.onerror = () => update(key, { status: "failed", error: "Upload failed. Check your connection.", xhr: null });
    xhr.onabort = () => update(key, { status: "failed", error: "Cancelled.", xhr: null });
    update(key, { status: "uploading", progress: 0, xhr, blob, filename, extra, error: null });
    xhr.send(fd);
  }, [api, headers]);

  const add = useCallback((files, extra) => {
    const max = limits?.maxImagesPerMessage || 5;
    const room = max - itemsRef.current.length;
    const list = [...(files || [])].slice(0, Math.max(0, room));
    const rejected = [];
    const accepted = [];
    for (const f of list) {
      if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { rejected.push(`${f.name || "That file"}: only PNG, JPEG or WebP screenshots can be sent.`); continue; }
      if (limits?.maxImageBytes && f.size > limits.maxImageBytes) { rejected.push(`${f.name || "That image"} is larger than ${Math.round(limits.maxImageBytes / 1048576)} MB.`); continue; }
      accepted.push({ key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, file: f, url: URL.createObjectURL(f), status: "editing", progress: 0, extra });
    }
    if ((files || []).length > list.length) rejected.push(`You can send up to ${max} screenshots in one message.`);
    if (accepted.length) setItems((xs) => [...xs, ...accepted]);
    return { rejected };
  }, [limits]);

  /** Videos (Visual Support phase 2): no cover-up step; checked for type, size and length, then sent in pieces. */
  const uploadVideo = useCallback(async (key, given = null) => {
    // `given` is the new item itself: right after it is added, React may not have re-rendered yet, so itemsRef
    // would not contain it (found in the 13 Dec end-to-end test: the upload never started).
    const it = given || itemsRef.current.find((x) => x.key === key); if (!it) return;
    const ctl = { cancelled: false }; update(key, { status: "uploading", progress: 0, error: null, ctl });
    const fail = (error) => update(key, { status: "failed", error, ctl: null });
    try {
      const start = await fetch(`${api}/video`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ filename: it.file.name, sizeBytes: it.file.size, ...(it.extra || {}) }) });
      const sj = await start.json().catch(() => ({})); if (!start.ok) return fail(sj.error || "Upload failed.");
      for (let i = 0; i < sj.parts; i++) {
        if (ctl.cancelled) return fail("Cancelled.");
        const piece = it.file.slice(i * sj.chunkBytes, Math.min(it.file.size, (i + 1) * sj.chunkBytes));
        let ok = false;
        for (let attempt = 0; attempt < 3 && !ok; attempt++) {
          const r = await fetch(`${api}/video/${sj.uploadId}?part=${i}`, { method: "PUT", headers: { ...headers, "Content-Type": "application/octet-stream" }, body: piece }).catch(() => null);
          if (r?.ok) ok = true; else if (r && r.status < 500) { const j = await r.json().catch(() => ({})); return fail(j.error || "Upload failed."); }
        }
        if (!ok) return fail("Upload failed. Check your connection.");
        update(key, { progress: Math.round(((i + 1) / sj.parts) * 95) });
      }
      update(key, { status: "preparing" });
      const fin = await fetch(`${api}/video/${sj.uploadId}`, { method: "POST", headers });
      const fj = await fin.json().catch(() => ({}));
      if (!fin.ok || !fj.attachment) return fail(fj.error || "The video could not be checked.");
      update(key, { status: "ready", id: fj.attachment.id, progress: 100, ctl: null });
    } catch { fail("Upload failed. Check your connection."); }
  }, [api, headers]);

  const addVideo = useCallback(async (file, extra) => {
    const v = limits?.video; if (!v || !file) return { rejected: [] };
    if (itemsRef.current.length >= (limits.maxImagesPerMessage || 5)) return { rejected: [`You can send up to ${limits.maxImagesPerMessage || 5} files in one message.`] };
    if (itemsRef.current.filter((x) => x.kind === "video").length >= (v.maxPerMessage || 1)) return { rejected: [`You can send ${v.maxPerMessage || 1} video per message.`] };
    if (!/^video\/(mp4|quicktime|webm)$/.test(file.type)) return { rejected: [`${file.name || "That file"}: only MP4, MOV or WebM videos can be sent.`] };
    if (file.size > v.maxBytes) return { rejected: [`${file.name || "That video"} is larger than ${Math.round(v.maxBytes / 1048576)} MB.`] };
    const url = URL.createObjectURL(file);
    const secs = await videoSeconds(url);
    if (secs !== null && secs > v.maxSeconds + 1) { URL.revokeObjectURL(url); return { rejected: [`That video is ${Math.round(secs)} seconds long. Please send one of ${v.maxSeconds} seconds or less.`] }; }
    const key = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const item = { key, kind: "video", file, url, seconds: secs, status: "uploading", progress: 0, extra };
    setItems((xs) => [...xs, item]);
    setTimeout(() => uploadVideo(key, item), 0);
    return { rejected: [] };
  }, [limits, uploadVideo]);

  /** Called after the optional cover-up step with the final rectangles (image pixels). */
  const finalize = useCallback(async (key, rects) => {
    const it = itemsRef.current.find((x) => x.key === key); if (!it) return;
    update(key, { status: "preparing" });
    try {
      const { blob, filename, url } = await prepareImage(it.file, rects);
      URL.revokeObjectURL(it.url);
      update(key, { url, covered: rects.length > 0 });
      upload(key, blob, filename, it.extra);
    } catch { update(key, { status: "failed", error: "That image could not be read." }); }
  }, [upload]);

  const retry = (key) => { const it = itemsRef.current.find((x) => x.key === key); if (it?.kind === "video") uploadVideo(key); else if (it?.blob) upload(key, it.blob, it.filename, it.extra); else if (it) finalize(key, []); };
  const remove = async (key) => {
    const it = itemsRef.current.find((x) => x.key === key); if (!it) return;
    if (it.xhr) it.xhr.abort();
    if (it.ctl) it.ctl.cancelled = true;
    setItems((xs) => xs.filter((x) => x.key !== key));
    if (it.id) fetch(`${api}/${it.id}`, { method: "DELETE", headers }).catch(() => {});
    setTimeout(() => URL.revokeObjectURL(it.url), 1000);
  };
  const clear = () => setItems([]); // after sending: the records now belong to the message
  useEffect(() => () => itemsRef.current.forEach((x) => URL.revokeObjectURL(x.url)), []);

  const busy = items.some((x) => ["editing", "preparing", "uploading"].includes(x.status));
  const readyIds = items.filter((x) => x.status === "ready").map((x) => x.id);
  return { items, add, addVideo, finalize, retry, remove, clear, busy, readyIds, editing: items.find((x) => x.status === "editing") || null };
}

const HELP_API = "/api/help/visual";
const NO_HEADERS = Object.freeze({});

/** Shrinks, paints the cover-up boxes and re-encodes in the browser. Returns { blob, filename, url }. */
export async function prepareImage(file, rects = []) {
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale)); const h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d"); ctx.drawImage(img, 0, 0, w, h);
  ctx.fillStyle = "#000"; for (const r of rects) ctx.fillRect(r.x * scale, r.y * scale, r.w * scale, r.h * scale);
  const type = file.type === "image/png" ? "image/png" : file.type === "image/webp" ? "image/webp" : "image/jpeg";
  let blob = await toBlob(canvas, type, 0.9);
  for (const q of [0.85, 0.75, 0.6]) { if (blob && blob.size <= UPLOAD_LIMIT) break; blob = await toBlob(canvas, type === "image/png" ? "image/jpeg" : type, q); }
  if (!blob || blob.size > UPLOAD_LIMIT) throw new Error("too large");
  const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
  return { blob, filename: `screenshot.${ext}`, url: URL.createObjectURL(blob) };
}
/** Length of a video in seconds from its metadata, or null if the browser cannot tell. */
function videoSeconds(url) {
  return new Promise((res) => {
    if (typeof document === "undefined") return res(null);
    const v = document.createElement("video"); v.preload = "metadata"; v.muted = true;
    const t = setTimeout(() => res(null), 8000);
    v.onloadedmetadata = () => { clearTimeout(t); res(Number.isFinite(v.duration) ? v.duration : null); };
    v.onerror = () => { clearTimeout(t); res(null); };
    v.src = url;
  });
}
const toBlob = (c, type, q) => new Promise((res) => c.toBlob(res, type, q));
function loadImage(file) {
  return new Promise((res, rej) => { const u = URL.createObjectURL(file); const i = new Image(); i.onload = () => { URL.revokeObjectURL(u); res(i); }; i.onerror = () => { URL.revokeObjectURL(u); rej(new Error("bad image")); }; i.src = u; });
}

/** Lets the person draw black boxes over private details before the image is uploaded. */
export function CoverUpDialog({ item, onDone }) {
  const [rects, setRects] = useState([]);
  const [drag, setDrag] = useState(null);
  const imgRef = useRef(null);
  if (!item) return null;
  const toImg = (e) => { const el = imgRef.current; const b = el.getBoundingClientRect(); const sx = el.naturalWidth / b.width; const sy = el.naturalHeight / b.height; const p = e.touches?.[0] || e; return { x: (p.clientX - b.left) * sx, y: (p.clientY - b.top) * sy }; };
  const start = (e) => { e.preventDefault(); setDrag({ a: toImg(e), b: toImg(e) }); };
  const move = (e) => { if (drag) setDrag({ ...drag, b: toImg(e) }); };
  const end = () => { if (drag) { const r = { x: Math.min(drag.a.x, drag.b.x), y: Math.min(drag.a.y, drag.b.y), w: Math.abs(drag.a.x - drag.b.x), h: Math.abs(drag.a.y - drag.b.y) }; if (r.w > 4 && r.h > 4) setRects((xs) => [...xs, r]); setDrag(null); } };
  const all = drag ? [...rects, { x: Math.min(drag.a.x, drag.b.x), y: Math.min(drag.a.y, drag.b.y), w: Math.abs(drag.a.x - drag.b.x), h: Math.abs(drag.a.y - drag.b.y) }] : rects;
  const nat = imgRef.current ? { w: imgRef.current.naturalWidth || 1, h: imgRef.current.naturalHeight || 1 } : { w: 1, h: 1 };
  return (
    <div className="fixed inset-0 z-[10000] bg-black/70 flex items-center justify-center p-3" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Check your screenshot before sending">
      <div className="bg-[var(--inaya-surface)] rounded-2xl max-w-3xl w-full max-h-full overflow-auto p-4 space-y-3">
        <p className="text-[var(--inaya-text-primary)] font-bold">Check your screenshot</p>
        <p className="text-[var(--inaya-text-muted)] text-xs">Drag over anything private (passwords, codes, card or bank numbers, other people&apos;s details) to cover it with a black box. The box is painted into the image on your device, before it is sent.</p>
        <div className="relative select-none touch-none inline-block max-w-full" onMouseDown={start} onMouseMove={move} onMouseUp={end} onMouseLeave={end} onTouchStart={start} onTouchMove={move} onTouchEnd={end}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img ref={imgRef} src={item.url} alt="Your screenshot" className="max-w-full max-h-[60vh] block" draggable={false} onLoad={() => setRects((r) => [...r])} />
          {all.map((r, i) => <div key={i} className="absolute bg-black" style={{ left: `${(r.x / nat.w) * 100}%`, top: `${(r.y / nat.h) * 100}%`, width: `${(r.w / nat.w) * 100}%`, height: `${(r.h / nat.h) * 100}%` }} />)}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="px-3 py-2 rounded-xl text-sm font-bold bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)]" onClick={() => onDone(item.key, rects)}>{rects.length ? `Use with ${rects.length} part${rects.length > 1 ? "s" : ""} covered` : "Looks fine, use it"}</button>
          <button type="button" className="px-3 py-2 rounded-xl text-sm border border-[var(--inaya-border)] text-[var(--inaya-text-primary)]" disabled={!rects.length} onClick={() => setRects((xs) => xs.slice(0, -1))}>Undo last box</button>
          <button type="button" className="px-3 py-2 rounded-xl text-sm border border-[var(--inaya-border)] text-[var(--inaya-text-primary)]" onClick={() => onDone(item.key, null)}>Don&apos;t send this image</button>
        </div>
      </div>
    </div>
  );
}

/** Thumbnails with status, retry and remove. */
export function ScreenshotTray({ shots }) {
  if (!shots.items.length) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Screenshots to send">
      {shots.items.map((x) => (
        <li key={x.key} className="relative w-20">
          {x.kind === "video"
            ? <div className="relative"><video src={x.url} muted playsInline preload="metadata" aria-label="Video to send" className="w-20 h-16 object-cover rounded-lg border border-[var(--inaya-border)] bg-black" /><span aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-white text-lg drop-shadow">▶</span></div>
            : /* eslint-disable-next-line @next/next/no-img-element */ <img src={x.url} alt="Screenshot to send" className="w-20 h-16 object-cover rounded-lg border border-[var(--inaya-border)]" />}
          <p className="text-[10px] text-[var(--inaya-text-muted)] mt-0.5" role="status">
            {x.status === "uploading" ? `Uploading ${x.progress}%` : x.status === "preparing" ? (x.kind === "video" ? "Checking…" : "Preparing…") : x.status === "ready" ? (x.covered ? "Ready · covered" : "Ready") : x.status === "failed" ? <span className="text-red-400">{x.error}</span> : "Checking…"}
          </p>
          <div className="flex gap-1">
            {x.status === "failed" && x.error !== "Cancelled." && <button type="button" className="text-[10px] underline text-[var(--inaya-text-primary)]" onClick={() => shots.retry(x.key)}>Retry</button>}
            <button type="button" className="text-[10px] underline text-[var(--inaya-text-primary)]" onClick={() => shots.remove(x.key)} aria-label={x.kind === "video" ? "Remove video" : "Remove screenshot"}>{x.status === "uploading" ? "Cancel" : "Remove"}</button>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The AI choice. Unticked by default: screenshots then go to the support team only. */
export function AiConsentChoice({ limits, value, onChange, team = "the Inaya support team" }) {
  if (!limits?.aiEnabled) return <p className="text-[11px] text-[var(--inaya-text-muted)]">Screenshots go to {team}. The assistant cannot look at them.</p>;
  return (
    <div className="text-[11px] text-[var(--inaya-text-muted)] space-y-1">
      <label className="flex items-start gap-2 text-[var(--inaya-text-primary)]"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} className="mt-0.5" /> <span>{limits.video ? "Let the AI assistant read my screenshots and videos" : "Let the AI assistant read my screenshots"}</span></label>
      <details><summary className="cursor-pointer">What this means</summary><p className="mt-1">{limits.provider.purpose} Provider: {limits.provider.name}. {limits.provider.retention} If you leave this unticked, only {team} sees what you send.</p></details>
    </div>
  );
}

export const PRIVACY_WARNING = "Don't share passwords, one-time codes, card or bank numbers, or passkeys. Cover them in screenshots before sending; videos can't be covered, so don't record them.";

/** The "+" button: Image (and Video when the desk allows it). Opens the device's picker for the chosen kind. */
export function AttachMenu({ limits, onImages, onVideo, compact = true, label = "Add" }) {
  const [open, setOpen] = useState(false);
  const imgRef = useRef(null); const vidRef = useRef(null);
  const pick = (ref) => { setOpen(false); ref.current?.click(); };
  if (!limits) return null;
  const item = "w-full text-left px-3 py-2 text-sm text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-5)]";
  return (
    <div className="relative shrink-0">
      <input ref={imgRef} type="file" accept="image/png,image/jpeg,image/webp" multiple className="hidden" onChange={(e) => { onImages(e.target.files); e.target.value = ""; }} />
      {limits.video && <input ref={vidRef} type="file" accept="video/mp4,video/quicktime,video/webm" className="hidden" onChange={(e) => { onVideo(e.target.files?.[0]); e.target.value = ""; }} />}
      {compact
        ? <button type="button" onClick={() => (limits.video ? setOpen((o) => !o) : pick(imgRef))} aria-label={limits.video ? "Add a screenshot or video" : "Add a screenshot"} aria-haspopup={limits.video ? "menu" : undefined} aria-expanded={limits.video ? open : undefined} title={limits.video ? "Add a screenshot or video" : "Add a screenshot (or paste / drop one)"} className="w-10 h-10 flex items-center justify-center rounded-xl text-2xl leading-none font-light border border-[var(--inaya-overlay-15)] text-[var(--inaya-text-primary)]"><span aria-hidden="true">+</span></button>
        : <button type="button" onClick={() => (limits.video ? setOpen((o) => !o) : pick(imgRef))} aria-haspopup={limits.video ? "menu" : undefined} aria-expanded={limits.video ? open : undefined} className="rounded border border-white/10 px-3 py-1.5 text-xs"><span aria-hidden="true" className="mr-1 text-sm font-semibold">+</span>{label}</button>}
      {open && (
        <div role="menu" className={`absolute z-10 ${compact ? "bottom-12" : "top-9"} left-0 w-44 rounded-xl border border-[var(--inaya-border)] bg-[var(--inaya-surface)] shadow-xl overflow-hidden`}>
          <button type="button" role="menuitem" className={item} onClick={() => pick(imgRef)}>🖼️ Image or screenshot</button>
          <button type="button" role="menuitem" className={item} onClick={() => pick(vidRef)}>🎬 Video (up to {limits.video.maxSeconds} s)</button>
        </div>
      )}
    </div>
  );
}

/** Records consent for each uploaded screenshot (policy version comes from the server's notice). */
export async function grantConsent(ids, policyVersion, { api = HELP_API, headers = NO_HEADERS } = {}) {
  const out = [];
  for (const id of ids) { const r = await fetch(`${api}/${id}/consent`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ grant: true, policyVersion }) }).catch(() => null); out.push(!!r?.ok); }
  return out;
}
