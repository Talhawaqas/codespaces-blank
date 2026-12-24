// app/api/mcp/_lib.js -- shared plumbing for the Inaya AI Gateway (MCP server + its OAuth endpoints). No stack traces, tokens or
// request bodies in responses or logs.
import { NextResponse } from "next/server";
import { badInputMessage } from "../../../lib/badInput.js";
import { OAuthError, siteOrigin } from "../../../lib/mcp/oauth.js";

export const json = (d, s = 200, extra = {}) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store", Pragma: "no-cache", ...extra } });
export function handle(err, where) {
  if (err instanceof OAuthError) return json({ error: err.error, error_description: err.message }, err.status);
  const bad = badInputMessage(err); if (bad) return json({ error: "invalid_request", error_description: bad }, 400);
  console.error(`mcp ${where} failed:`, err?.name, err?.message?.slice(0, 120));
  return json({ error: "server_error", error_description: "Something went wrong. Please try again." }, 500);
}
export async function readForm(req) {
  const type = req.headers.get("content-type") || "";
  if (type.includes("application/json")) { try { return ((await req.json()) ?? {}); } catch { return {}; } }
  try { return Object.fromEntries((await req.formData()).entries()); } catch { return {}; }
}
export const resourceMetadataUrl = () => `${siteOrigin()}/.well-known/oauth-protected-resource/api/mcp`;
