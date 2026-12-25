// src/app/download/inaya-code/route.js
//
// GET /download/inaya-code?os=windows|mac|mac-intel|linux|deb
// Redirects to the newest Inaya Code desktop installer on the
// inaya-code-latest release (built and published by
// .github/workflows/build-inaya-code-desktop.yml). File names carry the
// version number, so the website links here instead of to a fixed file name.
// Without ?os, or if that installer isn't there, it opens the release page.

import { NextResponse } from "next/server";

const REPO = "Talhawaqas/codespaces-blank";
const TAG = "inaya-code-latest";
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
    // Older versions stay on the release, so take the installer added last.
    const asset = pick && rel.assets?.filter((a) => pick(a.name)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    return NextResponse.redirect(asset ? asset.browser_download_url : RELEASE_PAGE);
  } catch {
    return NextResponse.redirect(RELEASE_PAGE);
  }
}
