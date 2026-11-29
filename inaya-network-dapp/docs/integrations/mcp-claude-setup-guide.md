# Claude setup guide (verified against Claude help centre, 28 Nov 2026)

- Surfaces: claude.ai and Claude Desktop (custom connectors, every plan; Free = one custom connector). Connectors added on web/desktop are available in the Claude iPhone/Android app at next sign-in; adding custom connectors on mobile is beta.
- Team/Enterprise: an Owner adds the connector once (Organization settings > Connectors); members then click Connect.
- Steps: Customize > Connectors > Add custom connector > Name "Inaya", URL `https://www.inayanetwork.com/api/mcp` > keep "Use Claude's published identity (Recommended)" > Add > Connect > Inaya sign-in and consent > Allow.
- OAuth: Claude's published identity uses a Client ID Metadata Document (supported). "Register automatically" uses DCR (supported). "Use your own OAuth client" needs redirect `https://claude.ai/api/mcp/auth_callback`.
- Claude Code (terminal): `claude mcp add --transport http inaya https://www.inayanetwork.com/api/mcp`, then run `/mcp` in Claude Code and choose Authenticate (same Inaya sign-in and consent).
- Network: requests come from Anthropic's cloud over HTTPS 443 (no allow-listing needed for inayanetwork.com).
- Write tools: allowed; Claude asks before running tools marked as not read-only.
- Status: implemented and automated-tested; live verification on the founder company is listed in mcp-live-interaction-acceptance-tests.md.
