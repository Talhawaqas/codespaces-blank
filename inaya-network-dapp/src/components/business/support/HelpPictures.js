"use client";

// Pictures on a knowledge-base article (Visual Support VS-03/VS-05, staff screen added 13 Dec 2026). Upload a draft
// picture with alt text, edit it, send it for review, approve (a different reviewer unless owner/admin), archive, or
// upload a replacement. Only PUBLISHED pictures on published articles are ever shown to customers or the AI.

import { useState } from "react";
import { useLoad, useAction, Card, Note, Err, Btn, Input, Select, Pill } from "../nas/ui";
import { q } from "./helpers";

const PLATFORMS = [{ value: "any", label: "Any screen" }, { value: "web", label: "Web" }, { value: "mobile", label: "Phone" }, { value: "tablet", label: "Tablet" }, { value: "desktop", label: "Desktop app" }];
const STATE_PILL = { PUBLISHED: "OK", IN_REVIEW: "PENDING", DRAFT: "NORMAL", ARCHIVED: "NORMAL" };
const blank = { alt: "", caption: "", module: "", uiVersion: "", platform: "any" };

async function send(url, method, body, isForm = false) {
  const res = await fetch(url, isForm ? { method, body } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

function MetaFields({ idp, meta, set }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div className="sm:col-span-2"><Input id={`${idp}-alt`} label="Describe the picture (for screen readers, required)" value={meta.alt} onChange={(v) => set({ ...meta, alt: v })} /></div>
      <div className="sm:col-span-2"><Input id={`${idp}-cap`} label="Caption (optional)" value={meta.caption} onChange={(v) => set({ ...meta, caption: v })} /></div>
      <Input id={`${idp}-mod`} label="Module (optional, e.g. Invoices)" value={meta.module || ""} onChange={(v) => set({ ...meta, module: v })} />
      <Input id={`${idp}-ui`} label="App version shown (needed to publish)" value={meta.uiVersion || ""} onChange={(v) => set({ ...meta, uiVersion: v })} />
      <Select id={`${idp}-plat`} label="Screen" value={meta.platform || "any"} onChange={(v) => set({ ...meta, platform: v })} options={PLATFORMS} />
    </div>
  );
}

export default function HelpPictures({ orgId, articleId }) {
  const list = useLoad(`/api/orgs/support/help-media?${q(orgId, `&articleId=${articleId}`)}`);
  const act = useAction(() => list.reload());
  const [file, setFile] = useState(null); const [meta, setMeta] = useState(blank); const [replaces, setReplaces] = useState(null);
  const [editing, setEditing] = useState(null); const [note, setNote] = useState("");
  const base = `/api/orgs/support/help-media?${q(orgId)}`;

  const upload = () => act.run(async () => {
    const fd = new FormData(); fd.append("file", file); fd.append("articleId", articleId); fd.append("meta", JSON.stringify(meta));
    if (replaces) fd.append("replacesId", replaces.id);
    const r = await send(base, "POST", fd, true); setFile(null); setMeta(blank); setReplaces(null);
    const input = document.getElementById("hp-file"); if (input) input.value = "";
    return r;
  });
  const move = (m, action) => act.run(() => send(base, "PUT", { id: m.id, action, note }));
  const saveEdit = () => act.run(async () => { const r = await send(base, "PATCH", { id: editing.id, meta: editing.meta }); setEditing(null); return r; });
  const media = list.data?.media || [];

  return (
    <Card title="Pictures in this article">
      <Note>Pictures help customers follow the steps. Use a test company, never real customer data. A picture is shown to customers and the AI only after it is approved and the article is published.</Note>
      <Err error={list.error || act.error} />
      {media.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2">
          {media.map((m) => (
            <li key={m.id} className="rounded-lg border border-white/10 p-2 space-y-2 text-xs">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/orgs/support/visual/${m.id}?${q(orgId)}`} alt={m.meta?.alt || ""} className="w-full max-h-56 object-contain rounded bg-black/20" loading="lazy" />
              <div className="flex flex-wrap items-center gap-2"><Pill value={STATE_PILL[m.state]} label={m.state === "IN_REVIEW" ? "IN REVIEW" : m.state} /><span>v{m.version}</span><span className="text-[var(--inaya-text-muted)]">{m.author}{m.reviewer ? ` · reviewed by ${m.reviewer}` : ""}</span></div>
              {editing?.id === m.id ? (
                <div className="space-y-2"><MetaFields idp={`hp-e-${m.id}`} meta={editing.meta} set={(v) => setEditing({ ...editing, meta: v })} /><div className="flex gap-2"><Btn small busy={act.busy} onClick={saveEdit}>Save</Btn><Btn small onClick={() => setEditing(null)}>Cancel</Btn></div></div>
              ) : (
                <p>{m.meta?.alt}{m.meta?.caption ? ` · ${m.meta.caption}` : ""}{m.meta?.uiVersion ? ` · app ${m.meta.uiVersion}` : " · app version not set"}</p>
              )}
              <div className="flex flex-wrap gap-2">
                {m.state === "DRAFT" && <><Btn small onClick={() => setEditing({ id: m.id, meta: { ...blank, ...m.meta } })}>Edit</Btn><Btn small busy={act.busy} onClick={() => move(m, "submit")}>Send for review</Btn></>}
                {m.state === "IN_REVIEW" && <><Btn small busy={act.busy} onClick={() => move(m, "approve")}>Approve and publish</Btn><Btn small busy={act.busy} onClick={() => move(m, "reject")}>Send back</Btn></>}
                {m.state === "PUBLISHED" && <Btn small onClick={() => { setReplaces(m); setMeta({ ...blank, ...m.meta }); }}>Replace</Btn>}
                {m.state !== "ARCHIVED" && <Btn small danger busy={act.busy} onClick={() => act.run(() => send(base, "PUT", { id: m.id, action: "archive" }), "Archive this picture? Customers will no longer see it.")}>Archive</Btn>}
              </div>
              {m.reviewNote && m.state === "DRAFT" && <p className="text-amber-300">Sent back: {m.reviewNote}</p>}
            </li>
          ))}
        </ul>
      )}
      {media.some((m) => m.state === "IN_REVIEW") && <Input id="hp-note" label="Note (used if you send a picture back)" value={note} onChange={setNote} />}
      <div className="space-y-2 border-t border-white/10 pt-3">
        <p className="text-sm font-medium">{replaces ? `Replace picture v${replaces.version}` : "Add a picture"}</p>
        <label className="block text-xs"><span className="text-[var(--inaya-text-muted)]">PNG, JPEG or WebP, up to 10 MB. Location and camera details are removed.</span>
          <input id="hp-file" type="file" accept="image/png,image/jpeg,image/webp" className="mt-1 block text-xs" onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>
        <MetaFields idp="hp-new" meta={meta} set={setMeta} />
        <div className="flex gap-2"><Btn busy={act.busy} onClick={upload} disabled={!file || meta.alt.trim().length < 5}>Upload as draft</Btn>{replaces && <Btn onClick={() => { setReplaces(null); setMeta(blank); }}>Cancel replace</Btn>}</div>
        <Note>You cannot approve a picture you uploaded unless you are an organization owner or admin.</Note>
      </div>
    </Card>
  );
}
