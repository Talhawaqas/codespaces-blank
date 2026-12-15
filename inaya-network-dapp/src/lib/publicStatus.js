// lib/publicStatus.js -- the public /status page (Launch Readiness 4.3).
//
// Five customer-facing areas, each "operational", "degraded" or "outage". The founder sets an area by hand from
// /admin/status and posts incident / maintenance notes. One automatic signal: if the database does not answer a ping
// within 8 seconds, Business OS (ERP) and POS sync show "degraded" whatever the stored setting says.
// Stored as one document in the existing key-value collection _meta (_id "public_status"); no new collection.
// What the public sees: area name, state, and the note text the founder wrote. Never hosts, error text, counts or timings.

import { connectToDatabase } from "./mongodb.js";

export const AREAS = [
  { key: "erp", label: "Business OS (accounts, stock, sales, HR)" },
  { key: "storage", label: "Files and documents" },
  { key: "posSync", label: "POS and offline sync" },
  { key: "ai", label: "AI assistant and support AI" },
  { key: "integrations", label: "Integrations (WhatsApp, Shopify, WooCommerce, payments)" },
];
export const STATES = ["operational", "degraded", "outage"];
const RANK = { operational: 0, degraded: 1, outage: 2 };
const DOC_ID = "public_status";
const MAX_NOTES = 50;
const PUBLIC_NOTES = 10;
const KINDS = ["incident", "maintenance"];

const bad = (message) => Object.assign(new Error(message), { status: 400 });
const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

async function col() {
  const { db } = await connectToDatabase();
  return db.collection("_meta");
}

/** Database ping with a time limit. true = answered. */
async function databaseAnswers(ms = 8000) {
  try {
    const { db } = await connectToDatabase();
    await Promise.race([db.command({ ping: 1 }), new Promise((_, r) => setTimeout(() => r(new Error("timeout")), ms))]);
    return true;
  } catch { return false; }
}

async function readDoc() {
  return (await (await col()).findOne({ _id: DOC_ID })) || { areas: {}, notes: [] };
}

function publicNote(n) {
  return { id: n.id, kind: n.kind, title: n.title, body: n.body, areas: n.areas || [], startedAt: n.startedAt, resolvedAt: n.resolvedAt || null, updatedAt: n.updatedAt };
}

/** What /status and GET /api/status show. Safe to call when the database is down. */
export async function getPublicStatus({ probe = databaseAnswers } = {}) {
  const dbOk = await probe();
  let doc = { areas: {}, notes: [] };
  if (dbOk) { try { doc = await readDoc(); } catch { /* keep defaults */ } }
  const areas = AREAS.map(({ key, label }) => {
    let state = STATES.includes(doc.areas?.[key]?.state) ? doc.areas[key].state : "operational";
    if (!dbOk && (key === "erp" || key === "posSync") && RANK[state] < RANK.degraded) state = "degraded";
    return { key, label, state };
  });
  const worst = areas.reduce((w, a) => (RANK[a.state] > RANK[w] ? a.state : w), "operational");
  const notes = (doc.notes || []).slice().sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))).slice(0, PUBLIC_NOTES).map(publicNote);
  return { overall: worst, areas, notes, checkedAt: new Date().toISOString() };
}

/** Admin view: same as public plus who changed what and when. */
export async function getAdminStatus() {
  const doc = await readDoc();
  const pub = await getPublicStatus();
  return { ...pub, stored: doc.areas || {}, allNotes: (doc.notes || []).slice().sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))) };
}

export async function setAreaState({ area, state, actor }) {
  if (!AREAS.some((a) => a.key === area)) throw bad("Unknown area.");
  if (!STATES.includes(state)) throw bad("State must be operational, degraded or outage.");
  await (await col()).updateOne({ _id: DOC_ID }, { $set: { [`areas.${area}`]: { state, by: clean(actor, 80), at: new Date().toISOString() } } }, { upsert: true });
  return { ok: true };
}

export async function addNote({ kind, title, body, areas, actor }) {
  if (!KINDS.includes(kind)) throw bad("Kind must be incident or maintenance.");
  const t = clean(title, 120); const b = clean(body, 1500);
  if (!t) throw bad("Title is required.");
  const list = (Array.isArray(areas) ? areas : []).filter((a) => AREAS.some((x) => x.key === a));
  const now = new Date().toISOString();
  const note = { id: `n_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, kind, title: t, body: b, areas: [...new Set(list)], startedAt: now, updatedAt: now, resolvedAt: null, by: clean(actor, 80) };
  await (await col()).updateOne({ _id: DOC_ID }, { $push: { notes: { $each: [note], $sort: { startedAt: -1 }, $slice: MAX_NOTES } } }, { upsert: true });
  return { ok: true, note: publicNote(note) };
}

export async function updateNote({ id, body, resolve, actor }) {
  const c = await col();
  const doc = await c.findOne({ _id: DOC_ID, "notes.id": String(id || "") });
  if (!doc) throw Object.assign(new Error("Note not found."), { status: 404 });
  const now = new Date().toISOString();
  const set = { "notes.$.updatedAt": now, "notes.$.by": clean(actor, 80) };
  if (body !== undefined) set["notes.$.body"] = clean(body, 1500);
  if (resolve === true) set["notes.$.resolvedAt"] = now;
  if (resolve === false) set["notes.$.resolvedAt"] = null;
  await c.updateOne({ _id: DOC_ID, "notes.id": String(id) }, { $set: set });
  return { ok: true };
}

export async function deleteNote({ id }) {
  const r = await (await col()).updateOne({ _id: DOC_ID }, { $pull: { notes: { id: String(id || "") } } });
  if (!r.modifiedCount) throw Object.assign(new Error("Note not found."), { status: 404 });
  return { ok: true };
}
