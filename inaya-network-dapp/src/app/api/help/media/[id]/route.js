// GET /api/help/media/:id -- an official help image. Only PUBLISHED images are served (they contain no customer data
// by policy and were deliberately published by a reviewer); drafts, archived images and screenshots are 404.
import { NextResponse } from "next/server";
import { readPublishedHelpMedia, IMAGE_HEADERS } from "../../../../../lib/support/visual.js";

export const dynamic = "force-dynamic";

export async function GET(req, ctx) {
  try {
    const { id } = await ctx.params;
    const f = await readPublishedHelpMedia({ id });
    if (!f) return NextResponse.json({ error: "Image not found." }, { status: 404 });
    return new NextResponse(f.buffer, { status: 200, headers: IMAGE_HEADERS(f.contentType, "public, max-age=300") });
  } catch (err) { console.error("help/media failed:", err?.message); return NextResponse.json({ error: "Something went wrong." }, { status: 500 }); }
}
