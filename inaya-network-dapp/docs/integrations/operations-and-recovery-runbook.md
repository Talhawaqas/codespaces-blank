# Operations and recovery runbook

- **Emergency off (all companies):** set env `AI_GATEWAY_DISABLED=1` on Vercel and redeploy; every MCP call and token refresh refuses.
- **One company:** Admin > Integrations > AI Assistants > untick "AI assistants may connect" (revokes every connection), or Inaya ops toggles FEATURE_AI_GATEWAY off.
- **Suspicious connection:** disconnect it (admin screen); review Recent activity and the Audit Trail (recordType AI_GATEWAY).
- **Bad AI change:** AI changes list > Undo (owners/admins/area managers); if the record changed since, change it manually.
- **Provider token expired (AUTH):** connection shows ERROR + "reconnect"; reconnect from Payroll & Tax Providers.
- **Provider outage / 429:** sync marks retryable; the daily cron retries; manual Sync now later.
- **Failed sync loops:** check integration_sync_runs for the provider; exceptions list for data issues.
- **VAT filing UNKNOWN:** do NOT re-file; click Check status with HMRC; if NOT_RECEIVED, request approval again.
- **Webhooks:** not used (polling only) in this release.
