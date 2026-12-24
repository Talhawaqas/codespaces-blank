// src/lib/support/visualHandlers.js
//
// Visual Support HTTP handlers shared by two callers:
//   - Inaya Help (/api/help/visual/...): a signed-in Inaya user writing to Inaya's own support desk.
//   - A company's customer portal (/api/portal/[slug]/visual/...): a signed-in portal customer writing to that company.
// `who(req, ctx)` proves the caller and returns { email, desk: { orgId, settings }, scope({ orgId, surface }) } or { res }.
import { NextResponse } from "next/server";
import { out, json, readUpload } from "./visualRoutes.js";
import { stageVisual, visualEnabled, visualAiEnabled, readOwnVisual, removeVisual, setVisualConsent, IMAGE_HEADERS, VIDEO_CHUNK_BYTES } from "./visual.js";
import { startVideo, putVideoPart, finishVideo } from "./visualVideo.js";

const oops = (tag, msg = "Something went wrong. Please try again.") => (err) => { console.error(`${tag} failed:`, err?.message); return json({ error: msg }, 500); };

export function visualHandlers(who, tag = "visual") {
  return {
    /** POST multipart: file, orgId?, surface? */
    async upload(req, ctx) {
      try {
        const c = await who(req, ctx); if (c.res) return c.res;
        if (!visualEnabled(c.desk.settings)) return json({ error: "Sending screenshots is not available right now. You can still describe the problem in words.", reasonCode: "VISUAL_DISABLED" }, 403);
        const u = await readUpload(req, c.desk.settings.visual.maxImageBytes);
        if (u.error) return out(u);
        const s = await c.scope({ orgId: u.form.get("orgId"), surface: u.form.get("surface") });
        return out(await stageVisual({ deskOrgId: c.desk.orgId, settings: c.desk.settings, uploader: { email: c.email, ...s }, filename: u.filename, buffer: u.buffer }), 201);
      } catch (err) { return oops(`${tag} upload`, "Something went wrong. Please try again, or describe the problem in words.")(err); }
    },
    /** GET: the uploader's own screenshot (preview). Anyone else gets 404. */
    async read(req, ctx) {
      try {
        const c = await who(req, ctx); if (c.res) return c.res;
        const { id } = await ctx.params;
        const f = await readOwnVisual({ deskOrgId: c.desk.orgId, id, email: c.email });
        if (!f) return json({ error: "Screenshot not found." }, 404);
        return new NextResponse(f.buffer, { status: 200, headers: IMAGE_HEADERS(f.contentType) });
      } catch (err) { return oops(`${tag} read`)(err); }
    },
    /** DELETE: the uploader removes it before sending. */
    async remove(req, ctx) {
      try {
        const c = await who(req, ctx); if (c.res) return c.res;
        const { id } = await ctx.params;
        return out(await removeVisual({ deskOrgId: c.desk.orgId, id, email: c.email }));
      } catch (err) { return oops(`${tag} remove`)(err); }
    },
    /** POST { grant, policyVersion }: the uploader allows (or stops) the AI reading this one file. */
    async consent(req, ctx) {
      try {
        const c = await who(req, ctx); if (c.res) return c.res;
        const { id } = await ctx.params;
        const body = ((await req.json().catch(() => ({}))) ?? {});
        if (body.grant === true && !visualAiEnabled(c.desk.settings)) return json({ error: "The AI cannot look at screenshots right now. The support team can still see it.", reasonCode: "VISUAL_AI_DISABLED" }, 403);
        return out(await setVisualConsent({ deskOrgId: c.desk.orgId, id, email: c.email, grant: body.grant === true, policyVersion: String(body.policyVersion || "") }));
      } catch (err) { return oops(`${tag} consent`)(err); }
    },
    /** POST { filename, sizeBytes, orgId?, surface? }: starts a video upload. */
    async videoStart(req, ctx) {
      try {
        const c = await who(req, ctx); if (c.res) return c.res;
        let body; try { body = (await req.json()) ?? {}; } catch { return json({ error: "Send JSON." }, 400); }
        const s = await c.scope({ orgId: body?.orgId, surface: body?.surface });
        return out(await startVideo({ deskOrgId: c.desk.orgId, settings: c.desk.settings, uploader: { email: c.email, ...s }, filename: body?.filename, sizeBytes: body?.sizeBytes }), 201);
      } catch (err) { return oops(`${tag} video start`)(err); }
    },
    /** PUT ?part=N (raw bytes, at most 3 MB): one piece of a video. */
    async videoPart(req, ctx) {
      try {
        const c = await who(req, ctx); if (c.res) return c.res;
        const { id } = await ctx.params;
        const len = Number(req.headers.get("content-length") || 0);
        if (len > VIDEO_CHUNK_BYTES + 1024) return json({ error: "That piece is too large." }, 413);
        const buffer = Buffer.from(await req.arrayBuffer());
        if (buffer.length > VIDEO_CHUNK_BYTES) return json({ error: "That piece is too large." }, 413);
        const part = new URL(req.url).searchParams.get("part");
        return out(await putVideoPart({ deskOrgId: c.desk.orgId, settings: c.desk.settings, id, email: c.email, index: part === null ? NaN : Number(part), buffer }));
      } catch (err) { return oops(`${tag} video part`)(err); }
    },
    /** POST: joins, checks, cleans, scans and stores the video. */
    async videoFinish(req, ctx) {
      try {
        const c = await who(req, ctx); if (c.res) return c.res;
        const { id } = await ctx.params;
        return out(await finishVideo({ deskOrgId: c.desk.orgId, settings: c.desk.settings, id, email: c.email }), 201);
      } catch (err) { return oops(`${tag} video finish`)(err); }
    },
  };
}
