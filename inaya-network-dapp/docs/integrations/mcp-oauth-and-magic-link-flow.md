# MCP OAuth and magic-link flow

Magic link is a **sign-in method**; OAuth is the **authorisation protocol**. They work together:

1. The AI client calls `/api/mcp` without a token -> **401** with `WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/api/mcp"`.
2. Client reads protected-resource metadata (RFC 9728) -> authorisation server `https://www.inayanetwork.com`, then `/.well-known/oauth-authorization-server` (RFC 8414; also served at `/.well-known/openid-configuration`).
3. Client identifies itself: CIMD URL (fetched SSRF-safely, must self-reference, cached 24 h), or registers via `/api/mcp/oauth/register` (RFC 7591, public client, https or loopback redirect URIs only).
4. Browser opens `/business/ai-authorize?response_type=code&client_id&redirect_uri&code_challenge&code_challenge_method=S256&state&scope&resource`.
5. Person signs in: passkey / company SSO / **email magic link** (link carries a `returnTo` restricted to `/business/ai-authorize?` or `/business/powerbi-authorize?`; consumed once; sets the session and returns to the consent page) / emailed 6-digit code.
6. Consent page shows the assistant's name and redirect host, the signed-in person, the company and the scopes (`inaya.read` always; `inaya.draft`; `inaya.approve` and `inaya.change` only if the company enabled them). Allow -> single-use code (2 min) bound to client, redirect URI, PKCE challenge, company and scopes. Cancel -> `error=access_denied`.
7. Redirect to the client's exact registered URI with `code`, `state`, `iss`.
8. Client calls `/api/mcp/oauth/token` with the code + PKCE verifier (+ `resource`) -> access token (60 min, HMAC-signed, audience = MCP URL) + refresh token (rotates every use; replaying an old one revokes the connection; 90 days idle expiry).
9. Every MCP call re-checks the connection, membership, package, switch, licence and policy.
10. Revocation: the assistant (`/api/mcp/oauth/revoke`), the person or an admin (Admin > Integrations > AI Assistants), or switching the company off -> next call 401.

Security notes: no tokens in URLs or logs; exact redirect matching; state echoed; `iss` returned (RFC 9207); no shared global credential; the magic-link fallback that returned the link in the API response is disabled in production (fixed 28 Nov 2026).
