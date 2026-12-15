// src/lib/support/visualRoutes.js
//
// Shared HTTP helpers for Visual Support routes: who is asking (a signed-in Inaya user, for Inaya's own desk),
// uniform JSON answers, and reading an uploaded image from multipart form data without trusting its declared type.
import { NextResponse } from "next/server";
import { ensureOrgIndexes, getSession, getRawSessionToken, getMembership } from "../orgs.js";
import { getSupportDesk } from "../help.js";

export const H = { "Cache-Control": "no-store" };
export const json = (body, status = 200) => NextResponse.json(body, { status, headers: H });
export const out = (r, okStatus = 200) => (r?.error ? json({ error: r.error, ...(r.reasonCode ? { reasonCode: r.reasonCode } : {}) }, r.status || 400) : json(r, okStatus));

/** { session, desk } or { res } with the error response. */
export async function helpCaller(req) {
  await ensureOrgIndexes();
  const session = await getSession(getRawSessionToken(req));
  if (!session) return { res: json({ error: "Please sign in." }, 401) };
  const desk = await getSupportDesk();
  if (!desk) return { res: json({ error: "Inaya support is not available right now.", reasonCode: "NOT_CONFIGURED" }, 503) };
  return { session, desk };
}

const SURFACES = ["help", "form", "portal"];

/** Caller for /api/help/visual/...: a signed-in Inaya user writing to Inaya's own desk. */
export async function helpWho(req) {
  const c = await helpCaller(req); if (c.res) return c;
  const email = c.session.email;
  return {
    email, desk: c.desk,
    async scope({ orgId, surface }) {
      const id = String(orgId || "");
      const customerOrgId = /^[0-9a-f]{24}$/i.test(id) && (await getMembership(id, email)) ? id : null;
      return { customerOrgId, surface: SURFACES.includes(String(surface)) ? String(surface) : "help" };
    },
  };
}

/** One file from a multipart body. Size is checked before the bytes are read into memory where possible. */
export async function readUpload(req, maxBytes) {
  const len = Number(req.headers.get("content-length") || 0);
  if (len && len > maxBytes + 64 * 1024) return { error: `The image is larger than ${Math.round(maxBytes / 1048576)} MB.`, status: 413, reasonCode: "TOO_LARGE" };
  let form;
  try { form = await req.formData(); } catch { return { error: "Send the image as form data.", status: 400 }; }
  const file = form.get("file");
  if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") return { error: "No image was sent.", status: 400 };
  if (file.size > maxBytes) return { error: `The image is larger than ${Math.round(maxBytes / 1048576)} MB.`, status: 413, reasonCode: "TOO_LARGE" };
  return { form, filename: String(file.name || "screenshot"), buffer: Buffer.from(await file.arrayBuffer()) };
}
