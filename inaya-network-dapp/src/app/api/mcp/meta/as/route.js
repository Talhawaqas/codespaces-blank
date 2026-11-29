// RFC 8414 authorisation-server metadata (served at /.well-known/oauth-authorization-server and /.well-known/openid-configuration).
import { json } from "../../_lib.js";
import { siteOrigin, SCOPES } from "../../../../../lib/mcp/oauth.js";
export const dynamic = "force-dynamic";
export async function GET() {
  const o = siteOrigin();
  return json({ issuer: o, authorization_endpoint: `${o}/business/ai-authorize`, token_endpoint: `${o}/api/mcp/oauth/token`, registration_endpoint: `${o}/api/mcp/oauth/register`, revocation_endpoint: `${o}/api/mcp/oauth/revoke`,
    response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"], scopes_supported: Object.keys(SCOPES), client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
    service_documentation: `${o}/docs/products/ai-gateway` }, 200, { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" });
}
