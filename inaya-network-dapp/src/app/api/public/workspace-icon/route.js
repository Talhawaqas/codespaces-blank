// app/api/public/workspace-icon/route.js -- the company's published Studio icon, for the installed app on its custom domain.
import { workspaceForHost } from "../../../../lib/branding/branding.js";
import { decodeIcon } from "../../../../lib/branding/manifest.js";

export const dynamic = "force-dynamic";

export async function GET(req) {
  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(",")[0].trim();
  let icon = null;
  try { icon = decodeIcon((await workspaceForHost(host))?.icon); } catch { icon = null; }
  if (!icon) return new Response("Not found.", { status: 404 });
  return new Response(icon.bytes, { headers: { "Content-Type": icon.mime, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" } });
}
