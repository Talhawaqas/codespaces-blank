# AI Gateway (MCP) and Payroll & Tax Integration Gateway: architecture decision record

Date: 28 Nov 2026. Covers SOW INAYA-AI-GATEWAY-MCP-SOW-2026-V1 (SOW 2) and "Third-Party Payroll & Tax Integrations with AI/MCP Access" (SOW 1), built as one programme.

## Request path
```
ChatGPT / Claude (remote MCP client)
  -> POST https://www.inayanetwork.com/api/mcp  (Streamable HTTP, JSON responses, stateless)
  -> resolveBearer(): token signature + audience (RFC 8707) -> live connection (api_keys kind mcp_grant)
     -> gatewayEligibility(): package (Enterprise | Business + AI Gateway add-on), FEATURE_AI_GATEWAY switch, licence,
        company policy, active membership  [re-checked on EVERY request]
  -> server.js: JSON-RPC (initialize / tools / resources / prompts), strict argument validation, rate limits
  -> catalog.js: tool = one of Inaya's own permission-aware Business AI tools (src/lib/ai-os-router.js)
       read/draft/approval tiers, plus changes.js (change tier) and ai-payroll-tax-tools.js (pt_*)
  -> existing Inaya services (role, department, branch filters inside each tool)
  -> Payroll & Tax gateway (src/lib/payrollTax/*) -> provider adapters -> Employment Hero / HMRC / Deel / Avalara
  -> audit (org_activity, recordType AI_GATEWAY; tamper-evident chain), no payloads stored
```

## Decisions
| Decision | Choice | Why |
|---|---|---|
| Transport | Streamable HTTP, POST only, JSON responses, stateless; GET/DELETE 405 | Spec 2026-07-28 removed sessions/GET streams; serverless-friendly; still answers `initialize` for 2025-xx clients |
| Protocol versions | 2026-07-28, 2025-11-25, 2025-06-18, 2025-03-26 | Claude and ChatGPT differ; negotiate on `initialize`, accept `MCP-Protocol-Version` |
| SDK | Hand-written JSON-RPC (~150 lines) instead of @modelcontextprotocol/sdk 1.32.2 | The SDK's transports target long-lived servers; this keeps one Vercel route, no new dependency; methods covered by tests |
| Authorisation server | Inaya itself (src/lib/mcp/oauth.js), OAuth 2.1 code + PKCE S256 | Inaya owns identity; reuses the Power BI OAuth pattern (signed tokens, rotating refresh, reuse = revoke) |
| Client identification | CIMD (Claude's published identity), DCR (ChatGPT), pre-registered | All three MCP mechanisms; no client secrets |
| Sign-in | Passkey, company SSO, email magic link, emailed code | Inaya's existing methods; OAuth is only the authorisation layer |
| Tools | Reuse native Business AI tools | One implementation, one permission model; no duplicated business rules |
| Storage | api_keys (grants, clients), mfa_pending (codes), calendar_records (changes, payroll/tax records), integration_connections + integration_sync_runs (existing) | Atlas collection cap: no new collections |
| Provider gateway | Extends src/lib/integrations.js | recordSyncRun() stays the only path to ACTIVE |

## Source of truth
| Data | Authority |
|---|---|
| Employees, departments, roles, Inaya payroll, ledger | Inaya |
| A provider's pay runs and totals | The provider (synced read-only copy with provenance) |
| VAT obligations, liabilities, payments, filing acknowledgement | HMRC |
| A VAT return draft | Inaya (until filed); HMRC's receipt after |
Conflicts are exceptions (pt_exc), never silent overwrites.
