// src/app/download/migration-agent/route.js
//
// GET /download/migration-agent?os=windows|mac|mac-intel|linux|deb
// Redirects to the newest Inaya Migration Agent desktop installer on the
// migration-agent-latest release (built and published by
// .github/workflows/build-migration-agent-desktop.yml). File names carry the
// version number, so the website links here instead of to a fixed file name.
// Without ?os, or if that installer isn't there, it opens the release page.

import { NextResponse } from "next/server";

const REPO = "Talhawaqas/codespaces-blank";
const TAG = "migration-agent-latest";
const RELEASE_PAGE = `https://github.com/${REPO}/releases/tag/${TAG}`;
const PICK = {
  windows: (n) => n.endsWith(".exe"),
  mac: (n) => n.endsWith(".dmg") && n.includes("arm64"),
  "mac-intel": (n) => n.endsWith(".dmg") && n.includes("x64"),
  linux: (n) => n.endsWith(".AppImage"),
  deb: (n) => n.endsWith(".deb"),
};

export async function GET(req) {
  const pick = PICK[new URL(req.url).searchParams.get("os")];
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${TAG}`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "inaya-network-site" },
      next: { revalidate: 600 },
    });
    if (!res.ok) return NextResponse.redirect(RELEASE_PAGE);
    const rel = await res.json();
    const asset = pick && rel.assets?.find((a) => pick(a.name));
    return NextResponse.redirect(asset ? asset.browser_download_url : RELEASE_PAGE);
  } catch {
    return NextResponse.redirect(RELEASE_PAGE);
  }
}
