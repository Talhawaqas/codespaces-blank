// app/api/public/workspace-manifest/route.js -- /business.webmanifest on a company's custom domain (src/middleware.js
// rewrites it here). Public, like the company's sign-in page. See src/lib/branding/manifest.js.
import { workspaceForHost } from "../../../../lib/branding/branding.js";
import { manifestFor } from "../../../../lib/branding/manifest.js";

export const dynamic = "force-dynamic";

export async function GET(req) {
  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(",")[0].trim();
  let ws = null;
  try { ws = await workspaceForHost(host); } catch (err) { console.error("workspace-manifest failed:", err?.name); }
  return new Response(JSON.stringify(manifestFor(ws)), { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=300" } });
}
