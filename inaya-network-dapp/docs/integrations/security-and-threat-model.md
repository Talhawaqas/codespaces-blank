# Security and threat model (AI Gateway + Payroll & Tax)

| Threat | Control | Test |
|---|---|---|
| Cross-tenant access | Company derived from the grant, never from arguments; every tool filters by orgId | mcp-gateway "isolation" |
| Branch/department escalation | Native tools apply memberLocations/department filters | branch-limited member sees one branch |
| Stale authorisation | Membership, plan, licence, switch, policy re-checked per call | downgrade/removal tests |
| Token theft/replay | 60-min signed audience-bound tokens; rotating refresh; reuse revokes | lifecycle test |
| OAuth redirect manipulation | Exact redirect match; PKCE S256; state; iss | authorise test |
| Malicious client metadata (CIMD) | SSRF-safe fetch (public https only), 64 KB cap, must self-reference | clients test |
| Prompt injection in data | Results labelled data-not-instructions; authorisation independent of the model; no tool can widen access | design + approval tests |
| Tool poisoning / guessed tools | Server-side tool lookup by scope/policy/role; unknown -> error | forged tool test |
| Malicious arguments | Strict schemas, unknown fields rejected, sizes bounded | validateArgs test |
| Duplicate execution | Change tier confirm code; payroll ledger source key; VAT status claim + HMRC duplicate guard | change, post-once, file-once tests |
| AI self-approval | Approval tier only creates requests; filing needs a different human | SAME_PERSON tests |
| Approval/payload race | VAT payload hash checked at approval | CHANGED test |
| Unknown provider outcome | Recorded UNKNOWN; status check; no resend | unknown-outcome test |
| Provider SSRF | Provider hosts allow-listed per adapter | host allow-list test |
| Secrets leakage | Credentials encrypted; never returned; audit stores fingerprints only | key-encrypted + audit tests |
| Abuse | 30-60 calls/min, 500-2000/day per person; 100 AI changes/day; DCR/token rate limits | rate-limit test |
| Emergency | AI_GATEWAY_DISABLED=1 (global), company switch (revokes all), per-connection revoke | eligibility test |
