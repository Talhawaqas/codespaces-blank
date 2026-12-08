// src/app/download/node/route.js
//
// GET /download/node?os=windows|mac|mac-intel|linux|deb
// Redirects to the newest "Inaya Node" desktop installer on GitHub (releases tagged node-desktop-v<version>,
// built by custody-sdk's release-node-desktop workflow), so website links never need updating after a
// release. Without ?os, or if that installer isn't there yet, it opens the release page instead.

import { NextResponse } from "next/server";

const REPO = "Talhawaqas/custody-sdk";
const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
const PICK = {
  windows: (n) => n.endsWith(".exe"),
  mac: (n) => n.endsWith(".dmg") && n.includes("arm64"),
  "mac-intel": (n) => n.endsWith(".dmg") && n.includes("x64"),
  linux: (n) => n.endsWith(".AppImage"),
  deb: (n) => n.endsWith(".deb"),
};

async function latestNodeDesktopRelease() {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "inaya-network-site" },
    next: { revalidate: 600 }, // at most one GitHub call per 10 minutes
  });
  if (!res.ok) return null;
  const list = await res.json();
  return list.find((r) => !r.draft && String(r.tag_name).startsWith("node-desktop-v")) || null;
}

export async function GET(req) {
  const os = new URL(req.url).searchParams.get("os");
  try {
    const rel = await latestNodeDesktopRelease();
    if (!rel) return NextResponse.redirect(RELEASES_PAGE);
    const pick = PICK[os];
    const asset = pick && rel.assets?.find((a) => pick(a.name));
    return NextResponse.redirect(asset ? asset.browser_download_url : rel.html_url);
  } catch {
    return NextResponse.redirect(RELEASES_PAGE);
  }
}
