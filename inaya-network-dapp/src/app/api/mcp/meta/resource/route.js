// RFC 9728 protected-resource metadata for the Inaya AI Gateway (served at /.well-known/oauth-protected-resource[/api/mcp]).
import { json } from "../../_lib.js";
import { mcpResource, siteOrigin, SCOPES } from "../../../../../lib/mcp/oauth.js";
export const dynamic = "force-dynamic";
export async function GET() {
  return json({ resource: mcpResource(), authorization_servers: [siteOrigin()], scopes_supported: Object.keys(SCOPES), bearer_methods_supported: ["header"], resource_name: "Inaya Business OS", resource_documentation: `${siteOrigin()}/docs/products/ai-gateway` }, 200, { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" });
}
