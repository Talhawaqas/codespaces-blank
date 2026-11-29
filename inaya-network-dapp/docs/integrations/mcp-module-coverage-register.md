# AI Gateway (MCP) module coverage register

Generated from `src/lib/navigation/navItems.js` and the live tool catalogue (`src/lib/mcp/catalog.js`) by `scripts/mcp/register.mjs`.

**Count:** the registry has **89** modules. The "77 business modules" claim was verified against this registry earlier; 12 modules have been added since (including Microsoft Power BI, Payroll, My payslips, AI Assistants and Payroll & Tax Providers). Every one has a decision below.

Package, role, department and branch limits are enforced inside each tool for the signed-in person on every call; the "Availability" column is who sees the module in Inaya's menu.
Tiers: **Read** (no side effects), **Draft** (nothing saved or sent), **Approval-submit** (creates an Inaya approval request a person approves; Enterprise only, off until the company admin enables it).

| # | Module | Area | Availability | MCP decision | Tools / reason |
|---|---|---|---|---|---|
| 1 | OS Home | Core | members | Read | `get_attention_items` |
| 2 | Insights | Core | members | Read | `business_get_business_insights` |
| 3 | Brief | Core | members | Read | `business_get_business_brief` |
| 4 | What Changed? | Core | members | Deferred | Deferred: change digest; covered today by Brief and Activity tools. |
| 5 | Secure Chat | Collaboration | members | No exposure | No exposure: end-to-end encrypted (MLS); the server cannot read messages, by design. |
| 6 | Inaya Meet | Collaboration | members | No exposure | No exposure: live calls, no stored business records. |
| 7 | Secure Notes | Collaboration | members | No exposure | No exposure: end-to-end encrypted notes. |
| 8 | Admin Dashboard | Trust & Security | admins | Deferred | Deferred: admin metrics; read tool planned after owner review. |
| 9 | Webhooks | Enterprise | admins | No exposure | No exposure: integration configuration with secrets. |
| 10 | Governance | Trust & Security | admins | Read | `governance_list_governance_policies`, `governance_dlp_summary`, `governance_explain_dlp_event`, `governance_classification_overview`, `governance_ransomware_status`, `governance_device_summary`, `governance_backup_health_summary` |
| 11 | Compliance Readiness | Trust & Security | admins | Covered by other tools | Covered by Regulated OS compliance tools (compliance_*). |
| 12 | Sovereign Gateway | Trust & Security | members | No exposure | No exposure: network infrastructure controls. |
| 13 | Device Protection | Trust & Security | members | Covered by other tools | Covered by governance device_summary. |
| 14 | Infrastructure | Trust & Security | members | No exposure | No exposure: bring-your-own-hardware compute control (high impact). |
| 15 | Ransomware Signals | Trust & Security | admins | Covered by other tools | Covered by governance ransomware_status. |
| 16 | Shares | Collaboration | members | Deferred | Deferred: share links (sensitive access data). |
| 17 | File Requests | Collaboration | members | Deferred | Deferred: external upload requests. |
| 18 | Microsoft 365 and Outlook | Collaboration | members | No exposure | No exposure: Microsoft 365 add-in surface. |
| 19 | Customer Requests | Collaboration | admins | Deferred | Deferred: customer support tickets (read tool next batch). |
| 20 | Departments | Operations | members | Read | `business_list_departments` |
| 21 | Projects | Operations | members | Read | `business_list_projects` |
| 22 | Documents | Operations | members | Read + Approval-submit (Enterprise, admin switch) | `business_list_documents`, `business_find_employee_document`, `business_get_document_access`, `business_propose_document_transition` |
| 23 | Tasks | Operations | members | Read + Approval-submit (Enterprise, admin switch) + Change (Enterprise, admin switch, managers; confirm + undo) | `business_list_tasks`, `business_propose_task_status_change`, `business_propose_task_creation`, `business_propose_task_reassignment`, `change_task_status`, `change_task_create`, `change_task_assign`, `change_contact_create`, `change_deal_stage`, `change_document_workflow` |
| 24 | CRM | Operations | members | Read + Approval-submit (Enterprise, admin switch) | `business_list_contacts`, `business_list_deals`, `business_propose_contact_creation`, `business_propose_deal_transition` |
| 25 | Appointments | Operations | members | Read | `business_get_appointments_and_campaigns` |
| 26 | Email Campaigns | Operations | members | Covered by other tools | Covered by business get_appointments_and_campaigns (read). |
| 27 | Manage Orders | Operations | members, Manage Orders users | Read + Change (Enterprise, admin switch, managers; confirm + undo) | `ops_work_orders`, `change_work_order`, `change_work_order_status` |
| 28 | Inaya Connect (WhatsApp) | Operations | members, Inaya Connect users | Deferred | Deferred: WhatsApp conversations hold customer personal data; draft-only design needs owner approval. |
| 29 | Procurement | Operations | members | Read + Approval-submit (Enterprise, admin switch) | `business_list_suppliers`, `business_list_purchase_orders`, `business_list_purchase_requests`, `business_propose_purchase_order_transition`, `business_propose_purchase_request_transition` |
| 30 | Inventory | Operations | members | Read + Change (Enterprise, admin switch, managers; confirm + undo) | `business_list_products`, `ops_stock_levels`, `change_stock_transfer_request`, `change_stock_count_start` |
| 31 | Point of Sale | Operations | members | Read | `ops_sales_summary` |
| 32 | Customer Growth | Operations | members | Deferred | Deferred: loyalty/promotions read tool. |
| 33 | Online Store | Operations | members | Deferred | Deferred: online-store orders read tool. |
| 34 | Finance | Operations | members | Read + Approval-submit (Enterprise, admin switch) + Change (Enterprise, admin switch, managers; confirm + undo) | `business_list_invoices`, `business_list_expenses`, `business_propose_expense_decision`, `business_propose_invoice_decision`, `decide_expense`, `decide_invoice`, `decide_purchase_request`, `decide_purchase_order` |
| 35 | AI Bookkeeper | Operations | members | Read | `business_get_bookkeeping_status` |
| 36 | Document Automation | Operations | members | Approval-submit (Enterprise, admin switch) | `business_propose_invoice_document` |
| 37 | HR | Operations | members | Read + Approval-submit (Enterprise, admin switch) + Change (Enterprise, admin switch, managers; confirm + undo) | `business_list_employees`, `business_list_leave_requests`, `business_propose_employee_transition`, `business_propose_leave_decision`, `decide_leave` |
| 38 | Time & Rota | Operations | members | Deferred | Deferred: timesheets (Power BI workforce_hours dataset exists; tool next batch). |
| 39 | Payroll | Operations | members | Read | `ops_payroll_summary` |
| 40 | My payslips | Operations | members | No exposure | No exposure: personal payslips stay in the app (download there). |
| 41 | Inaya Sign | Operations | members | Deferred | Deferred: e-signature status. |
| 42 | Milestone Escrow | Operations | members | Deferred | Deferred: milestone escrow (payments excluded). |
| 43 | DePIN Storage | Operations | members | No exposure | No exposure: DePIN wallet storage (token/wallet operations excluded by SOW). |
| 44 | Attestations | Operations | members | Deferred | Deferred: attestations. |
| 45 | Health OS | Industry | members, industry: healthcare | Read | `health_search_patients`, `health_get_patient_summary`, `health_summarize_clinical_records`, `health_list_upcoming_appointments`, `health_get_operational_kpis` |
| 46 | Legal OS | Industry | members, industry: legal | Read + Draft | `legal_search_matters`, `legal_get_matter_summary`, `legal_draft_client_communication`, `legal_get_matter_health` |
| 47 | Regulated OS | Industry | members, industry: regulated | Read + Draft + Approval-submit (Enterprise, admin switch) | `compliance_search_controls`, `compliance_get_control_detail`, `compliance_list_missing_evidence`, `compliance_list_expiring_policies`, `compliance_summarize_open_findings`, `compliance_get_compliance_health_summary`, `compliance_list_upcoming_reviews`, `audit_locate_evidence`, `audit_trace_control`, `audit_review_findings`, `audit_generate_evidence_package`, `audit_identify_gaps`, `audit_list_audit_plans`, `regulatory_get_enabled_frameworks_and_coverage`, `regulatory_check_applicability`, `regulatory_list_control_mapping_gaps`, `regulatory_list_evidence_gaps`, `regulatory_list_policies_needing_change`, `regulatory_propose_policy_amendment` |
| 48 | Financial OS | Industry | members, industry: financial/private_capital | Read | `investment_summarize_thesis`, `investment_compare_thesis_versions`, `investment_what_changed_since_last_ic`, `investment_list_supporting_documents`, `investment_check_exposure_limits`, `pc_list_open_diligence_gaps`, `pc_summarize_deal_scorecards`, `pc_compare_term_sheet_versions`, `pc_list_pipeline_deals`, `pc_get_portfolio_company_monitoring` |
| 49 | Government OS | Industry | members, industry: government | Read + Draft | `government_search_citizen_records`, `government_summarize_case`, `government_list_open_cases`, `government_search_policy_kb`, `government_get_dashboard_summary`, `government_draft_report` |
| 50 | Education OS | Industry | members, industry: education | Read | `education_school_overview`, `education_list_classes`, `education_search_students`, `education_list_fee_defaulters`, `education_fee_collection_summary`, `education_class_attendance` |
| 51 | Hospitality OS | Industry | members, industry: hospitality | Read | `hospitality_overview`, `hospitality_upcoming_reservations`, `hospitality_unassigned_reservations`, `hospitality_open_incidents`, `hospitality_low_stock`, `hospitality_delivery_discrepancies`, `hospitality_operations_report`, `hospitality_campaign_audience_estimate` |
| 52 | Account Security | Trust & Security | members | Read | `security_search_security_documentation`, `security_get_recent_security_events`, `security_explain_threat`, `security_get_threat_reputation_detail` |
| 53 | Security & Resilience Controls | Trust & Security | admins | Read | `resilience_get_resilience_status`, `resilience_get_last_test_result`, `resilience_list_failed_assets`, `resilience_explain_test_failure` |
| 54 | Resilience Testing | Trust & Security | admins | No exposure | No exposure: running recovery tests is an excluded action (read status via Security & Resilience tools). |
| 55 | Approvals | Trust & Security | admins | Covered by other tools | Covered by get_attention_items (what's waiting for the person). |
| 56 | AI Action Requests | Trust & Security | members | Covered by other tools | Covered by get_attention_items and the approval tools. |
| 57 | Automations | Operations | members | Deferred | Deferred: automations run status (read tool next batch); running them is excluded. |
| 58 | Customer Support | Operations | members | Deferred | Deferred: support desk read tool. |
| 59 | Help & Support | Trust & Security | members | No exposure | No exposure: help content; the assistant has its own docs. |
| 60 | Suggest an improvement | Trust & Security | members | No exposure | No exposure: product feedback form. |
| 61 | Document Intelligence | Operations | members | Deferred | Deferred: document understanding results. |
| 62 | Databases | Enterprise | admins | No exposure | No exposure: managed database admin (SOW: no SQL/database access). |
| 63 | AI/ML Studio | Enterprise | admins | No exposure | No exposure: code sandbox (SOW: no code execution). |
| 64 | Identity & Access | Enterprise | admins | No exposure | No exposure: identity and access administration (SOW: no access-policy changes). |
| 65 | Evidence | Trust & Security | members | Deferred | Deferred: Evidence Graph read tool. |
| 66 | What-If Studio | Trust & Security | members | Deferred | Deferred: What-If read-only simulation tool (safe by design; owner review). |
| 67 | Audit Trail | Trust & Security | admins | No exposure | No exposure: raw audit chain (admins use it in Inaya; AI Gateway calls are recorded in it). |
| 68 | Compliance Evidence | Trust & Security | admins | Covered by other tools | Covered by audit_* tools (Regulated OS). |
| 69 | Cross-Org Trust | Trust & Security | admins | No exposure | No exposure: cross-company trust (security-sensitive). |
| 70 | Activity | Trust & Security | members | Read | `business_get_activity` |
| 71 | Integrations | Enterprise | admins | Read + Draft + Approval-submit (Enterprise, admin switch) | `pt_connections`, `pt_provider_payroll_runs`, `pt_payroll_reconciliation`, `pt_integration_exceptions`, `pt_tax_periods`, `pt_tax_liabilities`, `pt_vat_return_status`, `pt_draft_vat_return`, `pt_propose_vat_filing` |
| 72 | API Keys | Enterprise | admins | No exposure | No exposure: credentials. |
| 73 | Microsoft Power BI | Enterprise | members | No exposure | No exposure: separate integration with its own OAuth. |
| 74 | AI Assistants (ChatGPT, Claude) | Enterprise | members | No exposure | No exposure: this gateway's own management screen. |
| 75 | Payroll & Tax Providers | Enterprise | admins | Covered by other tools | Covered by the pt_* payroll & tax provider tools (listed under Integrations). |
| 76 | Storage Control Plane | Enterprise | admins | No exposure | No exposure: storage volumes and policies (excluded). |
| 77 | Data Sources | Enterprise | admins | No exposure | No exposure: legacy SQL virtualisation (excluded: arbitrary queries). |
| 78 | Sovereign NAS | Enterprise | admins | No exposure | No exposure: NAS administration and recovery (excluded). |
| 79 | AI Security | Enterprise | members | Deferred | Deferred: AI security events read tool. |
| 80 | SQL Console | Enterprise | admins | No exposure | No exposure: SQL (explicitly excluded). |
| 81 | S3-Compatible Storage | Enterprise | admins | No exposure | No exposure: storage credentials and buckets. |
| 82 | Executive | Enterprise | admins | Deferred | Deferred: executive dashboard (covered by insights/brief). |
| 83 | Data Rooms | Enterprise | admins | No exposure | No exposure: NDA-gated investor rooms. |
| 84 | Cloud Backup | Enterprise | admins | No exposure | No exposure: backup jobs (backup/recovery changes excluded). |
| 85 | Export & Migration | Enterprise | admins | No exposure | No exposure: data export/migration (bulk export excluded). |
| 86 | AI Assistant | Settings | members | No exposure | No exposure: Inaya's native assistant. |
| 87 | Billing | Settings | admins | No exposure | No exposure: billing and payments (excluded). |
| 88 | Settings | Settings | admins | No exposure | No exposure: company settings. |
| 89 | Appearance | Settings | members | No exposure | No exposure: display preferences. |

Totals: 136 tools (102 read, 4 draft, 15 approval-submit, 15 change).
