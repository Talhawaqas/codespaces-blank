# ChatGPT setup guide (verified against OpenAI docs, 28 Nov 2026)

- Surface: ChatGPT **web** only ("Can I connect custom MCP servers on mobile? No - web only"). No confirmation found for the desktop app.
- Plans: full MCP (read and write) on Business and Enterprise/Edu; Pro can connect custom MCP servers with read/fetch permissions; Free/Plus not stated.
- Who: Business - admins and owners create the connector; Enterprise/Edu - admins/owners, or members granted by RBAC.
- Steps: chatgpt.com/plugins > + > Add custom MCP server > URL `https://www.inayanetwork.com/api/mcp` > OAuth > Connect > Inaya sign-in and consent > Allow. Developer Mode does not need to be turned on first.
- OAuth: ChatGPT uses CIMD when the server advertises it (we do: `client_id_metadata_document_supported`) or DCR (supported). Redirect URI is registered by the client itself.
- Write tools: allowed; confirmation by default; tools without `readOnlyHint` are treated as writes.
- Status: LIVE 29 Nov 2026 on a ChatGPT **Free** account: client identified by CIMD (`https://chatgpt.com/oauth/client.json`, redirect `https://chatgpt.com/connector_platform_oauth_redirect`), owner magic-link sign-in, grant inaya.read, 12+ read calls ok and audited. Evidence 11-16 in the AI Gateway evidence folder. Write/approval tiers on ChatGPT are not yet tested live (Enterprise-only in Inaya; OpenAI plan limits apply).
