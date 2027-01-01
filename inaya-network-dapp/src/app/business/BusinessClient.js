"use client";

// app/business/page.js
//
// Business Records Management — Company -> Department -> Project ->
// Document, backed by /api/orgs/*. Deliberately a SEPARATE page from the
// main wallet-connected dApp (page.js): this feature's identity model is
// email + session cookie, not a wallet address, and mixing the two auth
// paradigms into one nav would be confusing for what's really a different
// product surface (a business/SaaS document system) that happens to reuse
// the same encrypt/shard/pin/on-chain-hash storage pipeline underneath.
//
// Document upload's encrypt/shard/pin pipeline lives in
// ../../lib/clientCrypto.js — shared with FinanceView/HRView, which do the
// exact same thing for receipts/employee documents. decryptData and
// fetchShardFromIPFS (below) stay local: they're this file's own, not
// duplicated anywhere else.
//
// LAYOUT: a fixed left sidebar (Dashboard/Departments/Projects/Documents/
// Approvals/Activity/Settings) + a scrollable content area, replacing the
// original single-column/tab layout. The Dashboard, Approvals, and
// Activity views are backed by two new aggregate routes
// (/api/orgs/dashboard, /api/orgs/activity) that resolve "everything this
// member can see across the whole org" in one call via
// getAccessibleScope() (document-permissions.js) — every number and list
// shown is real data through the same permission resolution the rest of
// the app already uses, nothing here is placeholder content.

import SecuritySection from "../../components/business/SecuritySection";
import TurnstileBox, { turnstileEnabled } from "../../components/TurnstileBox";
import AffiliateSection from "../../components/business/AffiliateSection";
import InstallAppHint from "../../components/business/InstallAppHint";
import AppUpdateNotice from "../../components/business/AppUpdateNotice";
import { COMMERCE_PRICING } from "../../lib/commercePricing";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import dynamic from "next/dynamic";

// Module screens load on demand: bundling all of them made the page ~820 kB
// of JavaScript to download and run before anything appeared (2026-10-26).
function ScreenLoading() {
  return <p className="text-[var(--inaya-text-muted)] text-sm p-4">Loading…</p>;
}
import { PricingCard } from "./PricingCard";
import { useBuyLinks } from "./useBuyLinks";
import ActivationRequestModal from "./ActivationRequestModal";
const SupportAgentPanel = dynamic(() => import("../../components/business/SupportAgentPanel"), { ssr: false, loading: () => null });
import EmptyState from "../../components/EmptyState";
import { Icon, ICONS } from "../../components/business/ui/icons";
import WorkflowVisualization from "../../components/business/WorkflowVisualization";
const AIWidget = dynamic(() => import("../../components/business/AIWidget"), { ssr: false, loading: () => null });
import VoiceAssistantControl from "../../components/business/VoiceAssistantControl";
import { assistantMayOpen } from "../../components/business/ui/assistantAutoOpen";
const SetupChecklist = dynamic(() => import("../../components/business/SetupChecklist"), { ssr: false, loading: () => null });
const DataImportView = dynamic(() => import("../../components/business/DataImportView"), { ssr: false, loading: ScreenLoading });
const SwitchToInayaView = dynamic(() => import("../../components/business/SwitchToInayaView"), { ssr: false, loading: ScreenLoading });
const TasksView = dynamic(() => import("../../components/business/TasksView"), { ssr: false, loading: ScreenLoading });
const CRMView = dynamic(() => import("../../components/business/CRMView"), { ssr: false, loading: ScreenLoading });
const ProcurementView = dynamic(() => import("../../components/business/ProcurementView"), { ssr: false, loading: ScreenLoading });
const GrowthView = dynamic(() => import("../../components/business/GrowthView"), { ssr: false, loading: ScreenLoading });
const IdeasView = dynamic(() => import("../../components/business/IdeasView"), { ssr: false, loading: ScreenLoading });
const WorkforceView = dynamic(() => import("../../components/business/WorkforceView"), { ssr: false, loading: ScreenLoading });
const ERP_SCREENS = new Set(["finPlan", "sourcing", "logistics", "manufacturing", "qualitySafety", "projectControl", "serviceContracts", "fleet", "talent", "reportBuilder", "privacyDesk"]);
const SuiteView = dynamic(() => import("../../components/business/suite/SuiteView"), { ssr: false, loading: ScreenLoading });
const ManageOrdersView = dynamic(() => import("../../components/business/ManageOrdersView"), { ssr: false, loading: ScreenLoading });
const ConnectView = dynamic(() => import("../../components/business/ConnectView"), { ssr: false, loading: ScreenLoading });
const OnlineStoreView = dynamic(() => import("../../components/business/OnlineStoreView"), { ssr: false, loading: ScreenLoading });
const PosView = dynamic(() => import("../../components/business/commerce/PosView"), { ssr: false, loading: ScreenLoading });
const InventoryView = dynamic(() => import("../../components/business/InventoryView"), { ssr: false, loading: ScreenLoading });
const FinanceView = dynamic(() => import("../../components/business/FinanceView"), { ssr: false, loading: ScreenLoading });
const HRView = dynamic(() => import("../../components/business/HRView"), { ssr: false, loading: ScreenLoading });
const HealthView = dynamic(() => import("../../components/business/HealthView"), { ssr: false, loading: ScreenLoading });
const LegalView = dynamic(() => import("../../components/business/LegalView"), { ssr: false, loading: ScreenLoading });
const RegulatedView = dynamic(() => import("../../components/business/RegulatedView"), { ssr: false, loading: ScreenLoading });
const FinancialView = dynamic(() => import("../../components/business/FinancialView"), { ssr: false, loading: ScreenLoading });
const GovernmentView = dynamic(() => import("../../components/business/GovernmentView"), { ssr: false, loading: ScreenLoading });
const EducationView = dynamic(() => import("../../components/business/EducationView"), { ssr: false, loading: ScreenLoading });
const HospitalityView = dynamic(() => import("../../components/business/HospitalityView"), { ssr: false, loading: ScreenLoading });
const AppointmentsView = dynamic(() => import("../../components/business/AppointmentsView"), { ssr: false, loading: ScreenLoading });
const CampaignsView = dynamic(() => import("../../components/business/CampaignsView"), { ssr: false, loading: ScreenLoading });
import GlobeBackground from "../../components/GlobeBackground";
const SecurityResilienceView = dynamic(() => import("../../components/business/SecurityResilienceView"), { ssr: false, loading: ScreenLoading });
const ActionInboxView = dynamic(() => import("../../components/business/ActionInboxView"), { ssr: false, loading: ScreenLoading });
const ModuleActions = dynamic(() => import("../../components/business/ActionInboxView").then((m) => m.ModuleActions), { ssr: false });
const IntegrationsView = dynamic(() => import("../../components/business/IntegrationsView"), { ssr: false, loading: ScreenLoading });
const ExecutiveDashboardView = dynamic(() => import("../../components/business/ExecutiveDashboardView"), { ssr: false, loading: ScreenLoading });
const DataRoomsView = dynamic(() => import("../../components/business/DataRoomsView"), { ssr: false, loading: ScreenLoading });
const EnterpriseHardeningView = dynamic(() => import("../../components/business/EnterpriseHardeningView"), { ssr: false, loading: ScreenLoading });
const InsightsView = dynamic(() => import("../../components/business/InsightsView"), { ssr: false, loading: ScreenLoading });
const AIActionRequestsView = dynamic(() => import("../../components/business/AIActionRequestsView"), { ssr: false, loading: ScreenLoading });
const AuditTrailView = dynamic(() => import("../../components/business/AuditTrailView"), { ssr: false, loading: ScreenLoading });
const ComplianceEvidenceView = dynamic(() => import("../../components/business/ComplianceEvidenceView"), { ssr: false, loading: ScreenLoading });
const BriefView = dynamic(() => import("../../components/business/BriefView"), { ssr: false, loading: ScreenLoading });
const ActivityCenterView = dynamic(() => import("../../components/ActivityCenterView"), { ssr: false, loading: ScreenLoading });
import OsHomeView from "../../components/business/OsHomeView";
import SimpleHomeView from "../../components/business/SimpleHomeView";
import MfaVerifyScreen from "../../components/business/MfaVerifyScreen";
const MicrosoftSignIn = dynamic(() => import("../../components/business/MicrosoftSignIn"), { ssr: false, loading: () => null });
const SecurityReview = dynamic(() => import("../../components/business/SecurityReview"), { ssr: false, loading: () => null });
const PlaceBlockedScreen = dynamic(() => import("../../components/business/SecurityReview").then((m) => m.PlaceBlockedScreen), { ssr: false, loading: () => null });
const SignIns = dynamic(() => import("../../components/business/SignIns"), { ssr: false, loading: () => null });
const CompanyMfa = dynamic(() => import("../../components/business/CompanyMfa"), { ssr: false, loading: () => null });
const MfaDutyScreen = dynamic(() => import("../../components/business/CompanyMfa").then((m) => m.MfaDutyScreen), { ssr: false, loading: () => null });
const MfaDutyBanner = dynamic(() => import("../../components/business/CompanyMfa").then((m) => m.MfaDutyBanner), { ssr: false, loading: () => null });
const MfaSettings = dynamic(() => import("../../components/business/MfaSettings"), { ssr: false, loading: () => null });
import ThemeSwitcher from "../../components/ThemeSwitcher";
import { useTheme } from "../../components/ThemeProvider";
import { uploadDocumentFile, abandonChunkedUpload, decryptToFile, saveDocument } from "../../components/viewer/documentFiles";
import { fetchShardFromIPFS } from "../../lib/ipfsGateways";
import VersionsPanel from "../../components/business/documents/VersionsPanel";
import ConfirmButton from "../../components/business/ConfirmButton";
import { OrgProvider } from "../../contexts/OrgContext";
import NotificationsBell from "../../components/NotificationsBell";
import CommandPalette from "../../components/CommandPalette";
import GuideHintBubble from "../../components/business/ui/GuideHintBubble";
import { useStuckNavDetector } from "../../hooks/useStuckNavDetector";
const GuidedTaskPanel = dynamic(() => import("../../components/business/GuidedTaskPanel"), { ssr: false, loading: () => null });
const TrustRelationshipsView = dynamic(() => import("../../components/business/TrustRelationshipsView"), { ssr: false, loading: ScreenLoading });
const ApiKeysView = dynamic(() => import("../../components/business/ApiKeysView"), { ssr: false, loading: ScreenLoading });
const S3CompatView = dynamic(() => import("../../components/business/S3CompatView"), { ssr: false, loading: ScreenLoading });
const BusinessEventsView = dynamic(() => import("../../components/business/BusinessEventsView"), { ssr: false, loading: ScreenLoading });
const WhatIfStudioView = dynamic(() => import("../../components/business/WhatIfStudioView"), { ssr: false, loading: ScreenLoading });
const CloudBackupSchedulerView = dynamic(() => import("../../components/business/CloudBackupSchedulerView"), { ssr: false, loading: ScreenLoading });
const ChatView = dynamic(() => import("../../components/business/chat/ChatView"), { ssr: false, loading: ScreenLoading });
const MeetView = dynamic(() => import("../../components/business/meet/MeetView"), { ssr: false, loading: ScreenLoading });
import OfflineBanner from "../../components/business/OfflineBanner";
import WorkWaiting from "../../components/business/WorkWaiting";
import StepUpPrompt, { fetchWithStepUp } from "../../components/StepUpPrompt";
import { applyChatSignOutPolicy, searchLiveChat } from "../../components/business/chat/signOut";
const SharesView = dynamic(() => import("../../components/business/shares/SharesView"), { ssr: false, loading: ScreenLoading });
const NotesView = dynamic(() => import("../../components/business/notes/NotesView"), { ssr: false, loading: ScreenLoading });
const AdminRolesPanel = dynamic(() => import("../../components/business/AdminRolesPanel"), { ssr: false, loading: () => null });
import { hasAdminRole } from "../../lib/orgGates";
import { NAV_ITEMS, GROUP_LABELS, isNavItemVisible, isOutsider, OUTSIDE_VIEWS } from "../../lib/navigation/navItems";
import { useWorkspaceBrand, brandCss, brandNavItems, clearBrandCache, BrandContext } from "../../lib/customization/client";
import { viewUrl, breadcrumbs } from "../../lib/business-nav.js";
import { sidebarSections, labelFor, readNavPrefs, writeNavPrefs, defaultPins, EXTRA_DESCRIPTIONS } from "../../lib/navigation/launcher.js";
import AppLauncherView from "../../components/business/AppLauncherView";
import ErpShell from "../../components/business/erp/ErpShell";
import ErpSplash from "../../components/business/erp/ErpSplash";
import ErpHomeView from "../../components/business/erp/ErpHomeView";
import ErpModuleOverview from "../../components/business/erp/ErpModuleOverview";
const AppearancePanel = dynamic(() => import("../../components/business/erp/AppearancePanel"), { ssr: false, loading: () => null });
import { useErpLayout } from "../../components/business/erp/useErpPrefs";
import { ErpNavContext, RecordSpotlight } from "../../components/business/erp/ErpNavContext";
import { erpLayout } from "../../lib/navigation/erpModules";
import WelcomeView from "../../components/business/WelcomeView";
import DocumentList, { touchDocument } from "../../components/business/DocUx";
const AdminDashboardView = dynamic(() => import("../../components/business/admin/AdminDashboardView"), { ssr: false, loading: ScreenLoading });
const WebhooksView = dynamic(() => import("../../components/business/admin/WebhooksView"), { ssr: false, loading: ScreenLoading });
const GatewayView = dynamic(() => import("../../components/business/gateway/GatewayView"), { ssr: false, loading: ScreenLoading });
const ReplicationPanel = dynamic(() => import("../../components/business/admin/ReplicationPanel"), { ssr: false, loading: () => null });
const PortalRequestsView = dynamic(() => import("../../components/business/support/PortalRequestsView"), { ssr: false, loading: ScreenLoading });
const OfficeIntegrationView = dynamic(() => import("../../components/business/admin/OfficeIntegrationView"), { ssr: false, loading: ScreenLoading });
const ComplianceReadinessView = dynamic(() => import("../../components/business/admin/ComplianceReadinessView"), { ssr: false, loading: ScreenLoading });
const CustomizationStudio = dynamic(() => import("../../components/business/admin/CustomizationStudio"), { ssr: false, loading: () => null });
const BrandingPanel = dynamic(() => import("../../components/business/admin/BrandingPanel"), { ssr: false, loading: () => null });
const PowerBiView = dynamic(() => import("../../components/business/PowerBiView"), { ssr: false, loading: () => null });
const InayaCodeView = dynamic(() => import("../../components/business/InayaCodeView"), { ssr: false, loading: () => null });
const PayrollTaxView = dynamic(() => import("../../components/business/PayrollTaxView"), { ssr: false, loading: () => null });
const AiAssistantsView = dynamic(() => import("../../components/business/AiAssistantsView"), { ssr: false, loading: () => null });
const PayrollView = dynamic(() => import("../../components/business/PayrollView"), { ssr: false, loading: () => null });
const MyPayslipsView = dynamic(() => import("../../components/business/PayrollView").then((m) => m.MyPayslips), { ssr: false, loading: () => null });
const SsoPanel = dynamic(() => import("../../components/business/admin/SsoPanel"), { ssr: false, loading: () => null });
const PasskeySettings = dynamic(() => import("../../components/business/PasskeySettings"), { ssr: false, loading: () => null });
const NotificationPrefsPanel = dynamic(() => import("../../components/business/admin/NotificationPrefsPanel"), { ssr: false, loading: () => null });
const GovernanceView = dynamic(() => import("../../components/business/governance/GovernanceView"), { ssr: false, loading: ScreenLoading });
import { DeviceCheckIn } from "../../components/business/endpoint/DevicesView";
const DeviceProtectionView = dynamic(() => import("../../components/business/DeviceProtectionView"), { ssr: false, loading: ScreenLoading });
const InfrastructureView = dynamic(() => import("../../components/business/InfrastructureView"), { ssr: false, loading: ScreenLoading });
const RansomwareView = dynamic(() => import("../../components/business/endpoint/RansomwareView"), { ssr: false, loading: ScreenLoading });
const DocGovernancePanel = dynamic(() => import("../../components/business/governance/DocGovernancePanel"), { ssr: false, loading: () => null });
const SecureViewer = dynamic(() => import("../../components/viewer/SecureViewer"), { ssr: false, loading: () => null });
const FileRequestsView = dynamic(() => import("../../components/business/shares/FileRequestsView"), { ssr: false, loading: ScreenLoading });
import LockControl from "../../components/business/shares/LockControl";
const AdvancedShareForm = dynamic(() => import("../../components/business/shares/AdvancedShareForm"), { ssr: false, loading: () => null });
import { useOrgFeatureFlags } from "../../components/business/BetaFeaturesPanel";
const BetaFeaturesPanel = dynamic(() => import("../../components/business/BetaFeaturesPanel"), { ssr: false, loading: () => null });
const StorageControlPlaneView = dynamic(() => import("../../components/business/StorageControlPlaneView"), { ssr: false, loading: ScreenLoading });
const DataSourcesView = dynamic(() => import("../../components/business/DataSourcesView"), { ssr: false, loading: ScreenLoading });
const NasManagementView = dynamic(() => import("../../components/business/NasManagementView"), { ssr: false, loading: ScreenLoading });
const WorkflowsView = dynamic(() => import("../../components/business/WorkflowsView"), { ssr: false, loading: ScreenLoading });
const SupportView = dynamic(() => import("../../components/business/SupportView"), { ssr: false, loading: ScreenLoading });
const HelpSupportView = dynamic(() => import("../../components/business/HelpSupportView"), { ssr: false, loading: ScreenLoading });
// Company license (License Manager SOW 7, 8.1): banner, Billing card and the restricted screen.
import { LicenseBanner, LicenseCard, RestrictedWorkspace, useLicenseStatus } from "../../components/business/LicenseBilling";
import { ELITE, formatMoney, currencyOfRegion, priceIn, INTL_PRICES, USD_EXTRA_USER_MONTHLY } from "../../lib/regionalPricing";
import SupportPhone from "../../components/business/support/SupportPhone.js";
const DocIntelligenceView = dynamic(() => import("../../components/business/DocIntelligenceView"), { ssr: false, loading: ScreenLoading });
const DatabasesView = dynamic(() => import("../../components/business/DatabasesView"), { ssr: false, loading: ScreenLoading });
const MlStudioView = dynamic(() => import("../../components/business/MlStudioView"), { ssr: false, loading: ScreenLoading });
const IdentityView = dynamic(() => import("../../components/business/IdentityView"), { ssr: false, loading: ScreenLoading });
const BookkeeperView = dynamic(() => import("../../components/business/BookkeeperView"), { ssr: false, loading: ScreenLoading });
const AiSecurityView = dynamic(() => import("../../components/business/AiSecurityView"), { ssr: false, loading: ScreenLoading });
const DocumentAutomationView = dynamic(() => import("../../components/business/DocumentAutomationView"), { ssr: false, loading: ScreenLoading });
const SqlConsoleView = dynamic(() => import("../../components/business/SqlConsoleView"), { ssr: false, loading: ScreenLoading });
const ResilienceView = dynamic(() => import("../../components/business/ResilienceView"), { ssr: false, loading: ScreenLoading });
const SignView = dynamic(() => import("../../components/business/SignView"), { ssr: false, loading: ScreenLoading });
const StorageManagerView = dynamic(() => import("../../components/business/StorageManagerView"), { ssr: false, loading: ScreenLoading });
const EscrowView = dynamic(() => import("../../components/business/EscrowView"), { ssr: false, loading: ScreenLoading });
const AttestationsView = dynamic(() => import("../../components/business/AttestationsView"), { ssr: false, loading: ScreenLoading });

// Set by the public pricing page (business/pricing/page.js) before it
// redirects a not-yet-signed-in visitor here — see that file's header
// comment for why this is localStorage and not a query param.
const PENDING_PLAN_KEY = "inaya_pending_plan";

// A package picked on the public pricing page or the landing page before signing in: returns its
// planId once (and clears it), so the screen showing plans can open the activation form for it.
/** The remembered choice without clearing it: { planId, planName, commerce } or null. */
function readPendingChoice() {
  try { const v = JSON.parse(localStorage.getItem(PENDING_PLAN_KEY) || "null"); return v?.planId ? v : null; } catch { return null; }
}
/** Commerce option picked with the package (cleared together with the package by takePendingPlanId). */
let pendingCommerceNote = null;
/** The whole selection made in the pricing calculator (users, add-ons, Commerce, interval, quote reference), or null. */
let pendingConfig = null;
/** Calculator selection -> what the activation request form starts with. */
const configToRequest = (cfg, plan) => (cfg ? { extraUsers: Math.max(0, (Number(cfg.users) || 0) - (plan?.maxUsers || 0)), addOns: cfg.addOns || {}, commerce: cfg.commerce || null, interval: cfg.interval === "year" ? "year" : "month", quoteRef: cfg.quoteRef || null } : {});
function takePendingPlanId() {
  try { pendingCommerceNote = readPendingChoice()?.commerce || null; } catch { pendingCommerceNote = null; }
  try { pendingConfig = readPendingChoice()?.config || null; } catch { pendingConfig = null; }
  try {
    const raw = localStorage.getItem(PENDING_PLAN_KEY);
    if (!raw) return null;
    localStorage.removeItem(PENDING_PLAN_KEY);
    return JSON.parse(raw)?.planId || null;
  } catch {
    return null;
  }
}

const ROLE_LABELS = { owner: "Owner", admin: "Admin", member: "Member" };

// ============================================================
// Client-side crypto + pinning — see module comment above.
// ============================================================
// Decryption of both storage formats lives in components/viewer/documentFiles.js.
// Shards are read through the shared gateway list (src/lib/ipfsGateways.js).

// ============================================================
async function api(path, options) {
  const res = await fetchWithStepUp(path, { ...options, headers: { "Content-Type": "application/json", ...options?.headers } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

export default function BusinessPage({ initialSignedOut = false }) {
  const erpLayout = useErpLayout();
  // The page is server-rendered: the ERP start screen only replaces "Loading…"
  // after mount, so the first client render matches the server's HTML.
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  // Business OS redesign: light-first for people who never picked a
  // theme. Not saved, so the rest of the site keeps its own default.
  const { preferDefaultTheme } = useTheme();
  useEffect(() => { preferDefaultTheme("white"); }, [preferDefaultTheme]);
  // SEO: the server passes initialSignedOut when the request carries no session cookie, so a
  // signed-out visitor (and every search crawler) gets the full landing page in the server HTML
  // instead of "Loading…". The session check below still runs and switches views if needed.
  const [sessionLoading, setSessionLoading] = useState(!initialSignedOut);
  const [session, setSession] = useState(null); // { email, orgs: [{orgId, orgName, role, departmentIds}] }
  const [selectedOrgId, setSelectedOrgId] = useState(null);
  const [notice, setNotice] = useState("");
  const [mfaPendingToken, setMfaPendingToken] = useState(null);

  const refreshSession = useCallback(async () => {
    try {
      const res = await fetch("/api/orgs/session");
      if (res.status === 401) {
        setSession(null);
        return;
      }
      const data = await res.json();
      // A member whose only company access is a restricted workspace (Inaya's Finance & Sales Operations) works in /ops.
      if (data.orgs?.length && data.orgs.every((o) => o.accessScope === "finance_sales_ops")) { window.location.replace("/ops"); return; }
      setSession(data);
      setSelectedOrgId((prev) => prev || (data.orgs?.find((o) => !(o.requiresPlanSelection && !o.plan)) || data.orgs?.[0])?.orgId || null);
    } catch {
      setSession(null);
    } finally {
      setSessionLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("orgLoggedIn")) setNotice("Signed in.");
    if (params.get("orgLoginError") === "team_full") setNotice("This company's package has no free place for another user. Ask the owner to add a user, then open the same link again.");
    else if (params.get("orgLoginError")) setNotice("That sign-in link is invalid or has expired — request a new one below.");
    const mfaPending = params.get("mfaPending");
    if (mfaPending) setMfaPendingToken(mfaPending);
    if (params.get("orgLoggedIn") || params.get("orgLoginError") || mfaPending) {
      window.history.replaceState({}, "", window.location.pathname);
    }
    refreshSession();
  }, [refreshSession]);

  // DAU/WAU activity ping — fire-and-forget, once per confirmed session.
  // Identity is the session email (always authenticated here, no
  // anonymous case for Business OS).
  useEffect(() => {
    if (!session?.email) return;
    fetch('/api/activity/ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ surface: 'business', identityId: session.email }),
    }).catch(() => {});
  }, [session?.email]);

  // A visitor who picked a plan on the public pricing page while signed
  // out lands back here post-auth with the choice stashed in localStorage
  // (see PricingPage's header comment) — fire that checkout automatically
  // instead of making them find and re-click "Change plan" themselves.
  useEffect(() => {
    // No card checkout any more (15 Nov 2026): the stashed choice stays in localStorage and the
    // plan-selection screen / Billing page open the activation request form for it (usePendingPlan).
    if (!session?.authenticated) return;
    const membership = session.orgs.find((o) => o.orgId === selectedOrgId) || session.orgs[0];
    if (!membership || !localStorage.getItem(PENDING_PLAN_KEY)) return;
    if (membership.role !== "owner" && membership.role !== "admin") {
      localStorage.removeItem(PENDING_PLAN_KEY);
      setNotice("Ask your company's owner or admin to request a package.");
    }
  }, [session, selectedOrgId]);

  async function handleLogout() {
    // Tablet/PWA SOW, Phase E: try to send offline till sales first; never sign out silently over sales that have not reached the server.
    // Unsent sales are NOT deleted: they stay encrypted on this device and send the next time this company's till is opened here.
    try {
      const { sendOfflineSalesBeforeWipe } = await import("../../components/business/endpoint/DevicesView");
      let unsent = 0; for (const o of session?.orgs || []) unsent += (await sendOfflineSalesBeforeWipe(o.orgId)) || 0;
      if (unsent > 0 && !window.confirm(`${unsent} offline sale${unsent === 1 ? " has" : "s have"} not reached Inaya yet (no connection).\n\nThey stay saved on this device and send automatically the next time someone from your company opens the till here. Sign out anyway?`)) return;
    } catch { /* never block sign-out on this check */ }
    // Secure Chat: apply the organization's sign-out policy to this device's local chat data while the session still exists.
    await Promise.all((session?.orgs || []).map((o) => applyChatSignOutPolicy({ orgId: o.orgId, email: session.email })));
    await api("/api/orgs/logout", { method: "POST" });
    clearBrandCache();
    setSession(null);
    setSelectedOrgId(null);
  }

  if (sessionLoading) {
    // ERP mode opens like a desktop application, not a web page.
    if (mounted && erpLayout.active) return <ErpSplash theme={erpLayout.prefs.theme} />;
    return (
      <CenteredShell>
        <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p>
      </CenteredShell>
    );
  }

  if (mfaPendingToken) {
    return (
      <CenteredShell>
        <MfaVerifyScreen
          mfaPendingToken={mfaPendingToken}
          onVerified={() => { setMfaPendingToken(null); refreshSession(); }}
          onCancel={() => setMfaPendingToken(null)}
        />
      </CenteredShell>
    );
  }

  if (!session?.authenticated) {
    return (
      <CenteredShell>
        <AuthScreen notice={notice} onAuthed={refreshSession} onMfaRequired={setMfaPendingToken} />
      </CenteredShell>
    );
  }

  // Only reachable via Google sign-in — magic-link logins always come from
  // an existing member or an invite, so they can never land here with zero
  // memberships. A brand-new Google identity can, though.
  if (session.orgs.length === 0) {
    return (
      <CenteredShell>
        <CreateCompanyPrompt email={session.email} onCreated={refreshSession} onLogout={handleLogout} />
      </CenteredShell>
    );
  }

  const currentMembership = session.orgs.find((o) => o.orgId === selectedOrgId) || session.orgs.find((o) => !(o.requiresPlanSelection && !o.plan)) || session.orgs[0];

  if (currentMembership?.placeBlocked) {
    return (
      <div className="bw min-h-screen bg-[#060913] text-[#e2e8f0] font-sans">
        <PlaceBlockedScreen orgName={currentMembership.orgName} orgs={session.orgs} orgId={currentMembership.orgId} onSwitchOrg={setSelectedOrgId} onLogout={handleLogout} />
      </div>
    );
  }
  // The company asks for an authenticator app and the day has come: nothing else opens until it is set up (the server refuses too).
  if (currentMembership?.mfaDuty?.now) {
    return (
      <div className="bw min-h-screen bg-[#060913] text-[#e2e8f0] font-sans">
        <MfaDutyScreen orgName={currentMembership.orgName} orgs={session.orgs} orgId={currentMembership.orgId} onSwitchOrg={setSelectedOrgId} onReady={refreshSession} onLogout={handleLogout} />
      </div>
    );
  }

  const needsPlanSelection = currentMembership?.requiresPlanSelection && !currentMembership?.plan;

  return (
    <div className="bw min-h-screen bg-[#060913] text-[#e2e8f0] font-sans">
      {currentMembership && needsPlanSelection && (
        <PlanSelectionGate email={session.email} membership={currentMembership} orgs={session.orgs} onSwitchOrg={setSelectedOrgId} onLogout={handleLogout} />
      )}
      {currentMembership && !needsPlanSelection && currentMembership.demoPresenter ? <DemoResetBar orgId={currentMembership.orgId} /> : null}
      {currentMembership && !needsPlanSelection && (
        <OrgProvider
          key={currentMembership.orgId}
          email={session.email}
          membership={currentMembership}
          orgs={session.orgs}
          selectedOrgId={currentMembership.orgId}
          onSwitchOrg={setSelectedOrgId}
          onLogout={handleLogout}
          refreshSession={refreshSession}
        >
          <Workspace
            email={session.email}
            membership={currentMembership}
            orgs={session.orgs}
            selectedOrgId={currentMembership.orgId}
            onSwitchOrg={setSelectedOrgId}
            onLogout={handleLogout}
            onSessionChanged={refreshSession}
          />
        </OrgProvider>
      )}
    </div>
  );
}

// ============================================================
// PLAN SELECTION GATE — shown instead of the Dashboard for a newly
// S5: a presenter's own demo copy. One button puts it back to the starting data; other presenters' copies are untouched.
function DemoResetBar({ orgId }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const reset = async () => {
    if (!window.confirm("Reset your demo company? Everything done in it since the last reset is removed and the starting data is loaded again.")) return;
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/orgs/demo-reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Reset failed (${r.status}).`);
      if (d.missing?.length) window.alert(`Your demo company is reset. Not available right now: ${d.missing.join(" and ")}.`);
      window.location.reload();
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <div className="flex flex-wrap items-center justify-center gap-3 px-4 py-1.5 bg-amber-400/10 border-b border-amber-400/20 text-[12px] text-amber-300" role="region" aria-label="Demo company">
      <span>Demo company: only you use this copy. Nothing here reaches a real person or takes a payment.</span>
      <button type="button" onClick={reset} disabled={busy} className="px-2.5 py-1 rounded bg-amber-300 text-black font-bold disabled:opacity-50">{busy ? "Resetting…" : "Reset demo"}</button>
      {err ? <span className="text-red-300" role="alert">{err}</span> : null}
    </div>
  );
}

// created company (orgs/create/route.js sets requiresPlanSelection:true
// going forward) until its owner picks a plan or starts its free trial.
// Pre-existing orgs never have this field set, so they're unaffected —
// see that route's comment for why new vs. legacy orgs are treated
// differently here.
// ============================================================
function PlanSelectionGate({ email, membership, orgs = [], onSwitchOrg, onLogout }) {
  const buyLinks = useBuyLinks();
  const [plans, setPlans] = useState(null);
  const [error, setError] = useState("");
  const [switchingPlanId, setSwitchingPlanId] = useState(null);
  const [checkingActivation, setCheckingActivation] = useState(false);
  const [continuingWithoutPlan, setContinuingWithoutPlan] = useState(false);
  // PKR packages (companies in Pakistan) are requested and paid by bank transfer, not card.
  const [region, setRegion] = useState(null);
  const [pkRequested, setPkRequested] = useState(null);

  async function handleContinueWithoutPlan() {
    setContinuingWithoutPlan(true);
    setError("");
    try {
      await api("/api/orgs/billing/continue-without-plan", { method: "POST", body: JSON.stringify({ orgId: membership.orgId }) });
      window.location.reload(); // simplest way for BusinessPage to re-derive membership and drop the gate
    } catch (err) {
      setError(err.message);
      setContinuingWithoutPlan(false);
    }
  }

  useEffect(() => {
    fetch(`/api/orgs/billing/plans?orgId=${membership.orgId}`)
      .then((res) => res.json())
      .then((data) => {
        setPlans(data.plans);
        setRegion(data.region || "INTL");
        if (data.pendingRequest) setPkRequested(data.plans?.find((p) => p.id === data.pendingRequest.planId) || { name: data.pendingRequest.planId });
      })
      .catch(() => setError("Could not load plans."));
  }, [membership.orgId]);

  // Stripe's redirect back here can beat the webhook that actually writes
  // the plan — poll briefly instead of just re-showing this same gate as
  // if the checkout the user just completed did nothing.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("billing") !== "success") return;
    window.history.replaceState({}, "", window.location.pathname);
    setCheckingActivation(true);

    let attempts = 0;
    const interval = setInterval(async () => {
      attempts += 1;
      try {
        const res = await fetch("/api/orgs/session");
        const data = await res.json();
        const org = data.orgs?.find((o) => o.orgId === membership.orgId);
        if (org?.plan) {
          window.location.reload(); // simplest way for BusinessPage to re-derive membership and drop the gate
          return;
        }
      } catch {
        // keep polling — a transient failure here shouldn't stop retrying
      }
      if (attempts >= 8) {
        clearInterval(interval);
        setCheckingActivation(false);
      }
    }, 2000);
    return () => clearInterval(interval);
  }, [membership.orgId]);

  // Every package (USD or PKR, Enterprise included) is requested through the activation form.
  const [requestPlan, setRequestPlan] = useState(null); const [requestCommerce, setRequestCommerce] = useState(null); const [requestConfig, setRequestConfig] = useState({});
  function handleSelect(plan) {
    setError("");
    setRequestConfig({}); setRequestPlan(plan);
  }
  useEffect(() => {
    if (!plans) return;
    const pendingId = takePendingPlanId();
    const p = pendingId && plans.find((x) => x.id === pendingId);
    if (p) { setRequestCommerce(pendingConfig ? null : pendingCommerceNote); setRequestConfig(configToRequest(pendingConfig, p)); setRequestPlan(p); }
  }, [plans]);

  return (
    <div className="bw min-h-screen bg-[#060913] text-[#e2e8f0] font-sans px-4 py-10 md:px-10">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-start justify-between gap-4 mb-8 flex-wrap">
          <div>
            <p className="text-[var(--inaya-text-muted)] text-xs font-mono">{email} · {membership.orgName}</p>
            <h1 className="text-2xl font-extrabold text-[var(--inaya-text-primary)] mt-1">Activate your workspace</h1>
            {region === "PK" ? (
              <p className="text-[var(--inaya-text-muted)] text-sm mt-1 max-w-xl">
                Choose the package for your company and send a short request. {plans?.some((p) => p.pilotYearly) ? "The first 5 yearly customers get 30% off the first year and free setup. " : ""}Our team contacts you to arrange payment by NayaPay or bank transfer, and your workspace opens as soon as the payment arrives.
              </p>
            ) : (
              <p className="text-[var(--inaya-text-muted)] text-sm mt-1 max-w-xl">
                Choose the package for your company and send a short request. Our team contacts you within one working day to arrange payment by {region === "EU" || region === "GB" ? `bank transfer in ${region === "EU" ? "EUR" : "GBP"}` : "NayaPay or bank transfer"}, and your workspace opens as soon as the payment arrives.
              </p>
            )}
          </div>
          {orgs.length > 1 && onSwitchOrg && (
            <label className="text-[12px] text-[var(--inaya-text-muted)] flex items-center gap-2">Switch company
              <select aria-label="Switch company" value={membership.orgId} onChange={(e) => onSwitchOrg(e.target.value)} className="bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] rounded-lg px-2 py-2 text-[var(--inaya-text-primary)]">
                {orgs.map((o) => <option key={o.orgId} value={o.orgId}>{o.orgName}</option>)}
              </select>
            </label>
          )}
          <button onClick={onLogout} className="text-[12px] font-bold uppercase bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] px-3 py-2 rounded-lg text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)] shrink-0">
            Sign out
          </button>
        </div>

        {requestPlan && (
          <ActivationRequestModal orgId={membership.orgId} plan={requestPlan} {...requestConfig} initialMessage={requestCommerce ? `I would also like Inaya Commerce: ${requestCommerce}.` : ""} pilot={region === "PK"} onClose={() => setRequestPlan(null)} onDone={(p) => setPkRequested(p)} />
        )}
        {pkRequested && (
          <div className="bg-emerald-400/10 border border-emerald-400/30 rounded-xl p-4 mb-6">
            <p className="text-emerald-300 text-sm font-bold">Request received: {pkRequested.name} package</p>
            <p className="text-[var(--inaya-text-muted)] text-[13px] mt-1">Our team will contact you within one working day to arrange payment by NayaPay or bank transfer. Your workspace opens as soon as the payment arrives and the package is activated. To change the package, pick another one below.</p>
          </div>
        )}

        {checkingActivation && (
          <div className="bg-[#00f2fe]/10 border border-[#00f2fe]/20 text-[#00f2fe] text-xs rounded-lg p-3 mb-6">
            Activating your plan — this can take a few seconds after checkout…
          </div>
        )}
        {error && <p className="text-red-400 text-sm mb-4">{error}</p>}
        {!plans && !error && <p className="text-[var(--inaya-text-muted)] text-sm">Loading plans…</p>}

        {plans && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {plans.map((plan) => (
              <PricingCard key={plan.id} plan={plan} buyLink={buyLinks[plan.currency || "USD"] || ""} loading={switchingPlanId === plan.id} onSelect={() => handleSelect(plan)}
                onCalculatedRequest={(cfg) => { const p = plans.find((x) => x.id === cfg.packageId) || plan; try { localStorage.removeItem(PENDING_PLAN_KEY); } catch { /* */ } setRequestCommerce(null); setRequestConfig(configToRequest(cfg, p)); setRequestPlan(p); }} />
            ))}
          </div>
        )}

        {/* No free "continue without a plan" path: the workspace opens only once a package is paid
            and activated (founder decision, 15 Nov 2026). */}
        <p className="mt-8 text-center text-[var(--inaya-text-muted)] text-xs">
          Questions before choosing? Email <a href="mailto:contact@inayanetwork.com" className="underline">contact@inayanetwork.com</a> or watch the <a href="/business/demo" className="underline">4-minute demo</a>.
        </p>
      </div>
    </div>
  );
}

function CenteredShell({ children }) {
  return (
    <div className="bw min-h-screen bg-[#060913] text-[#e2e8f0] font-sans px-4 py-10 md:px-10 relative overflow-hidden z-0">
      <GlobeBackground variant="ambient" />
      {/* Ambient glow -- purely decorative, matches the dashboard promo banner's
          cyan/violet gradient so the sign-in screen doesn't read as a flat,
          separate product from the rest of the workspace. */}
      <div className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 w-[640px] h-[640px] rounded-full bg-gradient-to-br from-[#00f2fe]/10 via-violet-500/10 to-transparent blur-3xl" aria-hidden="true" />
      <div className="max-w-6xl mx-auto relative">{children}</div>
    </div>
  );
}

// ============================================================
// AUTH SCREEN
// ============================================================
function AuthScreen({ notice, onAuthed, onMfaRequired }) {
  const buyLinks = useBuyLinks();
  // Already in the desktop app: no point offering to download it. Read after mount (server-rendered page).
  const [inDesktopApp, setInDesktopApp] = useState(false);
  useEffect(() => { setInDesktopApp(!!window.__TAURI__); }, []);
  const [mode, setMode] = useState("signin"); // 'signin' | 'create'
  const [email, setEmail] = useState("");
  const [orgName, setOrgName] = useState("");
  // Healthcare & Legal Expansion SOW — the company-type picker at signup.
  // Determines which of the Health OS / Legal OS nav items this org will
  // ever see (Sidebar's NAV_ITEMS filter, business/page.js) — a UI gate,
  // not the actual security boundary (getAccessibleScope() is), but this
  // is what stops a generic company's workspace from showing modules that
  // don't apply to their business at all.
  const [vertical, setVertical] = useState("general");
  // Affiliate & Partner Program: a partner code from the referral link (?ref=) or typed by the customer. Optional; the
  // server checks it and never takes a commission or partner from the browser.
  const [refCode, setRefCode] = useState(""); const [showRef, setShowRef] = useState(false);
  useEffect(() => { const r = new URLSearchParams(window.location.search).get("ref"); if (r && /^[A-Za-z0-9]{4,12}$/.test(r)) { setRefCode(r.toUpperCase()); setShowRef(true); } }, []);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [fallbackUrl, setFallbackUrl] = useState("");
  const [googleError, setGoogleError] = useState("");
  const googleButtonRef = useRef(null);
  const signInCardRef = useRef(null);
  // A company's own custom domain (Business/Enterprise): show that company's branding and only the sign-in box.
  const [brand, setBrand] = useState(null);
  useEffect(() => {
    const h = window.location.hostname;
    if (/(^|\.)inayanetwork\.com$|\.vercel\.app$|^localhost$|^127\.0\.0\.1$/.test(h)) return;
    fetch(`/api/public/workspace-domain?host=${encodeURIComponent(h)}`).then((r) => r.json()).then((d) => { if (d.workspace) setBrand(d); }).catch(() => {});
  }, []);
  // Staff SSO comes back here with ?ssoError=... when the identity provider or the checks refused the sign-in.
  useEffect(() => { const e = new URLSearchParams(window.location.search).get("ssoError"); if (e) setError(e.slice(0, 200)); }, []);
  const [passkeyBusy, setPasskeyBusy] = useState(false); const [ssoBusy, setSsoBusy] = useState(false);
  const [passkeySupported, setPasskeySupported] = useState(false); // after the first draw, so it matches the page the server sent
  useEffect(() => setPasskeySupported(!!window.PublicKeyCredential), []);
  async function signInWithPasskey() {
    setPasskeyBusy(true); setError(""); setMessage("");
    try {
      if (await signInThroughSafari()) { onAuthed(); return; }
      const { startAuthentication } = await import("@simplewebauthn/browser");
      const { options, requestToken } = await api("/api/orgs/login/passkey", { method: "POST", body: JSON.stringify({ step: "start" }) });
      const response = await startAuthentication({ optionsJSON: options });
      await api("/api/orgs/login/passkey", { method: "POST", body: JSON.stringify({ step: "finish", requestToken, response }) });
      onAuthed();
    } catch (err) { setError(err?.name === "NotAllowedError" ? "The passkey request was cancelled." : err.message); } finally { setPasskeyBusy(false); }
  }
  // Mac desktop app: Apple blocks passkeys inside the app's own window, so the app opens this sign-in in Safari and gets a
  // one-time code back on a loopback address (src/lib/appHandoff.js). Returns false outside the Mac app, or in an older app
  // without the command, so the normal passkey prompt is used.
  async function signInThroughSafari() {
    const invoke = window.__TAURI__?.core?.invoke;
    if (!invoke || !/Macintosh/.test(navigator.userAgent)) return false;
    const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    let code;
    try { setMessage("Finish signing in with your passkey in Safari. This window will continue on its own."); code = await invoke("browser_signin", { challenge }); }
    catch (e) { setMessage(""); if (/not found|not allowed|unknown command/i.test(String(e))) return false; throw new Error(String(e)); }
    setMessage("");
    await api("/api/orgs/app-handoff/exchange", { method: "POST", body: JSON.stringify({ code, verifier, setCookie: true }) });
    return true;
  }
  async function signInWithSso() {
    setError(""); setMessage("");
    if (!email) { setError("Enter your work email first, then choose company SSO."); return; }
    setSsoBusy(true);
    try { const { url } = await api("/api/orgs/login/sso/start", { method: "POST", body: JSON.stringify({ email }) }); window.location.assign(url); }
    catch (err) { setError(err.message); setSsoBusy(false); }
  }
  const [landingPlans, setLandingPlans] = useState(null); const [landingRegion, setLandingRegion] = useState("INTL");
  // A package chosen before signing in (here or on the pricing page): say so on the sign-in box, so the visitor knows the
  // next step is to create the company (or sign in), after which the activation request opens for that package.
  const [pendingChoice, setPendingChoice] = useState(null); const [highlight, setHighlight] = useState(false);
  useEffect(() => {
    const c = readPendingChoice(); if (!c) return;
    setPendingChoice(c); setMode("create");
    setTimeout(() => { signInCardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); setHighlight(true); setTimeout(() => setHighlight(false), 2500); }, 400);
  }, []);
  const choose = (planId, planName, commerce = null) => {
    try { localStorage.setItem(PENDING_PLAN_KEY, JSON.stringify({ planId, planName, commerce, interval: "month" })); } catch { /* storage blocked */ }
    setPendingChoice({ planId, planName, commerce }); openForm("create"); setHighlight(true); setTimeout(() => setHighlight(false), 2500);
  };
  useEffect(() => {
    fetch("/api/orgs/billing/plans").then((r) => r.json()).then((d) => { if (Array.isArray(d.plans)) setLandingPlans(d.plans); if (d.region) setLandingRegion(d.region); }).catch(() => {});
  }, []);

  // Google Identity Services renders its own button into this ref via a
  // dynamically-loaded script — kept optional (silently absent) when
  // NEXT_PUBLIC_GOOGLE_CLIENT_ID isn't configured, rather than a hard
  // dependency every deployment must set up.
  const handleGoogleCredential = useCallback(
    async (response) => {
      setGoogleError("");
      try {
        const data = await api("/api/orgs/login/google", { method: "POST", body: JSON.stringify({ idToken: response.credential }) });
        if (data.mfaRequired) {
          onMfaRequired(data.mfaPendingToken);
          return;
        }
        onAuthed();
      } catch (err) {
        setGoogleError(err.message);
      }
    },
    [onAuthed, onMfaRequired]
  );

  useEffect(() => {
    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    if (!clientId || !googleButtonRef.current) return;

    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => {
      if (!window.google || !googleButtonRef.current) return;
      window.google.accounts.id.initialize({ client_id: clientId, callback: handleGoogleCredential });
      window.google.accounts.id.renderButton(googleButtonRef.current, {
        theme: "filled_black",
        size: "large",
        width: 336,
        text: "continue_with",
      });
    };
    document.body.appendChild(script);
    return () => {
      document.body.removeChild(script);
    };
  }, [handleGoogleCredential]);

  // Human check for new companies. An answer works once, so every try asks for a new one.
  const [human, setHuman] = useState("");
  const [humanReset, setHumanReset] = useState(0);

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    setMessage("");
    setFallbackUrl("");
    try {
      if (mode === "create") {
        const data = await api("/api/orgs/create", { method: "POST", body: JSON.stringify({ orgName, ownerEmail: email, vertical, turnstileToken: human, ...(refCode ? { referralCode: refCode } : {}) }) });
        setMessage(data.emailSent ? "Company created — check your email for a sign-in link." : data.loginUrl ? "Company created." : "Company created, but we couldn't send the sign-in email. Wait a minute, then choose Sign in and enter your email.");
        if (data.loginUrl) setFallbackUrl(data.loginUrl);
      } else {
        const data = await api("/api/orgs/login/request", { method: "POST", body: JSON.stringify({ email }) });
        setMessage("If that email has an account, a sign-in link is on its way — check your inbox.");
        if (data.loginUrl) setFallbackUrl(data.loginUrl);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      if (mode === "create") setHumanReset((n) => n + 1);
      setSubmitting(false);
    }
  }

  // Landing layout (founder request, 15 Nov 2026): visitors arriving at /business directly
  // should learn what the Workspace is, not just see a login box. Same hero pattern as the
  // dApp home page ("Ahead of Its Time"), rendered in the Workspace's own theme tokens.
  // The sign-in card keeps every existing behavior (Google, magic link, create company).
  function openForm(nextMode) {
    setMode(nextMode);
    signInCardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const features = [
    { icon: "💰", title: "Finance & books", desc: "Invoices, expenses, approvals, bookkeeping and revenue reporting for the whole company." },
    { icon: "🧾", title: "Point of sale", desc: "Sell at the counter with returns, shifts, cash control and receipts, even when the internet drops." },
    { icon: "🛒", title: "Online store & sync", desc: "Your own web store plus built-in Shopify and WooCommerce sync, on the same stock and books." },
    { icon: "📦", title: "Inventory & purchasing", desc: "Stock across branches, transfers, counts, suppliers and purchase orders." },
    { icon: "🤝", title: "CRM, loyalty & campaigns", desc: "Customers and pipeline, appointments, loyalty, gift cards and email campaigns." },
    { icon: "👥", title: "HR & team", desc: "Employee records, leave, staff documents, rosters and team chat." },
    { icon: "🗂️", title: "Documents & approvals", desc: "Company records encrypted on your device, with review and sign-off." },
    { icon: "📊", title: "Reports & insights", desc: "Dashboards and reports across sales, stock, finance and every branch." },
  ];
  const offices = [
    { icon: "🏢", title: "Back office", lead: "Run the company.", items: ["Finance, invoices, expenses and books", "HR, leave and staff documents", "Inventory across branches and purchasing", "CRM, appointments and email campaigns", "Documents with approvals and sign-off"] },
    { icon: "🧾", title: "Front office", lead: "Sell at the counter.", items: ["Point of sale with returns, shifts and cash control", "Receipt printing and cash drawers (desktop app, Beta)", "Offline selling when the internet drops (Beta)", "Barcode labels, camera and phone scanning (Beta)", "Loyalty, gift cards and promotions"] },
    { icon: "🛒", title: "Online selling", lead: "Sell everywhere.", items: ["Your own Inaya web store", "Built-in Shopify and WooCommerce sync", "Card payments through your own Stripe or Safepay account", "Online orders in the same stock and books"] },
  ];
  const editions = ["General business", "Healthcare", "Legal", "Regulated enterprise", "Financial services", "Private capital", "Government", "Education", "Hospitality"];

  return (
    <div className="mt-4 md:mt-8">
      {/* Top row (outside the hero, which is frozen by the Why Inaya SOW): back link + the Why Inaya page. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 mb-8 min-h-[22px]">{/* min-h-[22px] = the old link's line height, so the hero stays at the same position */}
        <a href="/" className="inline-block text-[var(--inaya-text-muted)] hover:text-[var(--inaya-accent)] text-xs font-mono">← Inaya Network</a>
        <a href="/business/why-inaya" className="inline-block text-[13px] font-bold text-[var(--inaya-accent)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 rounded">Why Inaya Business OS? →</a>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_1fr] gap-10 lg:gap-14 items-center">
        {/* HERO -- rebrand 23 Nov 2026: Inaya Business OS (owner + co-founder). Name, descriptor and tagline as approved;
            every claim is built and verified (offline selling and till hardware are labelled Beta until pilots confirm). */}
        {brand ? (
          <div className="inaya-fade-in-up text-center lg:text-left">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {brand.logo && <img src={brand.logo} alt="" className="h-16 w-auto mb-4 mx-auto lg:mx-0" />}
            <p className="text-3xl font-black text-[var(--inaya-text-primary)]">{brand.portalTitle || brand.orgName}</p>
            <p className="text-[var(--inaya-text-muted)] text-sm mt-2">Sign in to your company workspace.</p>
          </div>
        ) : (
        <div className="inaya-fade-in-up">
          <div className="mb-5">
            <p className="text-2xl sm:text-3xl font-black tracking-tight text-[var(--inaya-text-primary)] leading-none">Inaya Business OS</p>
            <p className="text-[12px] font-bold tracking-[0.18em] uppercase text-[var(--inaya-accent)] mt-2">Business Operations Platform</p>
          </div>
          <span className="inline-block text-[13px] font-extrabold tracking-wide text-[#8a5a12] border-2 border-[#b8862f] bg-[#b8862f]/15 rounded-full px-4 py-1.5 mb-4">
            NEW: TESTED IMMUTABLE SNAPSHOTS &amp; RANSOMWARE ROLLBACK
          </span>
          <h1 className="text-3xl sm:text-[2.6rem] font-black text-[var(--inaya-text-primary)] tracking-tight leading-[1.08] mb-4">
            Run your whole business on one connected system.
          </h1>
          <p className="text-base sm:text-lg font-semibold text-[var(--inaya-text-primary)] leading-snug mb-3 max-w-xl">
            Back office, front office and online selling in one platform: finance, HR, inventory and purchasing; a point of sale that keeps selling when the internet drops; and your own web store with built-in Shopify and WooCommerce sync.
          </p>
          <p className="text-[var(--inaya-text-primary)] text-[15px] leading-relaxed max-w-xl mb-6">
            Built on ransomware-resilient infrastructure: documents encrypted on your own device, immutable snapshots and tested ransomware rollback, so you can restore your data instead of paying a ransom. 77 business modules; sign in with email and pay in USD or PKR, no wallet or token needed.
          </p>
          <div className="flex flex-wrap items-center gap-3 mb-5">
            <button type="button" onClick={() => openForm("create")} className="px-6 py-3 rounded-xl text-sm font-bold bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)] hover:brightness-110 active:scale-95 transition-all">
              Create a company
            </button>
            <button type="button" onClick={() => openForm("signin")} className="px-6 py-3 rounded-xl text-sm font-bold border border-[var(--inaya-border)] text-[var(--inaya-text-primary)] bg-[var(--inaya-surface)] hover:border-[var(--inaya-accent)] transition-all">
              Sign in
            </button>
            <a href="/business/tour" className="text-sm font-semibold text-[var(--inaya-accent)] hover:underline px-1">Try it in five minutes, no sign-up</a>
            <a href="/business/demo" className="text-sm font-semibold text-[var(--inaya-accent)] hover:underline px-1">▶ Watch the demo</a>
            <a href="/business/pricing" className="text-sm font-semibold text-[var(--inaya-accent)] hover:underline px-1">See pricing</a>
            <a href="/business/countries" className="text-sm font-semibold text-[var(--inaya-accent)] hover:underline px-1">Prices by country</a>
          </div>
          <ul aria-label="Data protection" className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] font-semibold text-[var(--inaya-text-primary)] mb-3">
            {["Encrypted chunked storage", "Immutable snapshots & point-in-time rollback", "Automated nightly backups"].map((t) => (
              <li key={t} className="flex items-center gap-1.5"><span aria-hidden="true" className="text-[#b8862f]">✓</span>{t}</li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2 text-[11px] font-semibold text-[var(--inaya-text-muted)]">
            {["🏢 Back office", "🧾 Front office (point of sale)", "🛒 Online store + Shopify / WooCommerce", "🖥️ Web, desktop and Android"].map((t) => (
              <span key={t} className="border border-[var(--inaya-border)] bg-[var(--inaya-surface)] rounded-full px-3 py-1">{t}</span>
            ))}
          </div>
        </div>
        )}

        {/* SIGN-IN CARD — unchanged behavior, plus passkey and company SSO sign-in */}
        <div ref={signInCardRef} id="workspace-signin" className={`w-full max-w-md lg:ml-auto mx-auto bg-[var(--inaya-surface)] border rounded-2xl p-6 shadow-sm inaya-fade-in-up transition-shadow ${highlight ? "border-[var(--inaya-accent)] ring-4 ring-[var(--inaya-accent)]/30" : "border-[var(--inaya-border)]"}`} style={{ animationDelay: "0.1s" }}>
          {pendingChoice && <div role="status" className="mb-4 rounded-xl border border-[var(--inaya-accent)] bg-[var(--inaya-accent-soft)] p-3 text-[13px] text-[var(--inaya-text-primary)]">
            <p className="font-bold">You chose {pendingChoice.commerce && pendingChoice.planName && pendingChoice.commerce.startsWith(pendingChoice.planName) ? pendingChoice.commerce : `${pendingChoice.planName || "a package"}${pendingChoice.commerce ? ` with ${pendingChoice.commerce}` : ""}`}.</p>
            <p className="mt-1">Next: create your company below (or sign in if you already have one). The activation request for your choice opens straight away.</p>
            <button type="button" className="mt-1 underline text-[var(--inaya-text-muted)]" onClick={() => { try { localStorage.removeItem(PENDING_PLAN_KEY); } catch { /* */ } setPendingChoice(null); }}>Change my choice</button>
          </div>}
          <h2 className="text-lg font-extrabold text-[var(--inaya-text-primary)] mb-1">{mode === "create" ? "Create your company" : "Sign in to Inaya Business OS"}</h2>
          <p className="text-[var(--inaya-text-muted)] text-xs mb-5">{mode === "create" ? "Choose your package after you sign up. You'll get a sign-in link by email." : process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID ? "Use Google or Microsoft, or get a sign-in link by email." : "Use Google or get a sign-in link by email."}</p>

          {notice && <div className="bg-amber-400/10 border border-amber-400/20 text-amber-300 text-xs rounded-lg p-3 mb-4">{notice}</div>}

          <div className="flex bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-5)] rounded-xl p-1 mb-6">
            <button onClick={() => setMode("signin")} className={`flex-1 py-2 text-xs font-bold uppercase rounded-lg ${mode === "signin" ? "bg-[#00f2fe]/15 text-[#00f2fe]" : "text-[var(--inaya-text-muted)]"}`}>Sign in</button>
            <button onClick={() => setMode("create")} className={`flex-1 py-2 text-xs font-bold uppercase rounded-lg ${mode === "create" ? "bg-[#00f2fe]/15 text-[#00f2fe]" : "text-[var(--inaya-text-muted)]"}`}>Create a company</button>
          </div>

          <div ref={googleButtonRef} className="flex justify-center mb-2" />
          {googleError && <p className="text-red-400 text-xs text-center mb-3">{googleError}</p>}
          {process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID && <MicrosoftSignIn onAuthed={onAuthed} onMfaRequired={onMfaRequired} />}
          {(process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID) && (
            <div className="flex items-center gap-3 mb-4">
              <div className="flex-1 h-px bg-[var(--inaya-overlay-10)]" />
              <span className="text-[12px] text-[#8a96ab] uppercase font-bold">or</span>
              <div className="flex-1 h-px bg-[var(--inaya-overlay-10)]" />
            </div>
          )}

          {mode === "signin" && passkeySupported && (
            <button type="button" onClick={signInWithPasskey} disabled={passkeyBusy} className="w-full mb-3 py-2.5 rounded-xl text-xs font-bold border border-[var(--inaya-border)] text-[var(--inaya-text-primary)] bg-[var(--inaya-surface)] hover:border-[var(--inaya-accent)] disabled:opacity-40">
              {passkeyBusy ? "Waiting for your passkey…" : "🔑 Sign in with a passkey"}
            </button>
          )}
          <form onSubmit={handleSubmit} className="space-y-3">
            {mode === "create" && (
              <>
                <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Company name <span className="text-red-400">*</span></span><input value={orgName} onChange={(e) => setOrgName(e.target.value)} required className="w-full bg-black/45 border border-[var(--inaya-overlay-15)] rounded-xl px-4 py-2.5 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
                <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Type of company</span><select value={vertical} onChange={(e) => setVertical(e.target.value)} className="w-full bg-black/45 border border-[var(--inaya-overlay-15)] rounded-xl px-4 py-2.5 text-sm text-[var(--inaya-text-primary)]">
                  <option value="general">General business</option>
                  <option value="healthcare">Healthcare (Health OS)</option>
                  <option value="legal">Legal / Law firm (Legal OS)</option>
                  <option value="regulated">Regulated enterprise (Regulated Enterprise OS)</option>
                  <option value="financial">Hedge fund / asset manager (Financial Services OS)</option>
                  <option value="private_capital">Private equity / venture capital (Private Capital OS)</option>
                  <option value="government">Government / public sector (Government OS)</option>
                  <option value="education">School / college (Education OS)</option>
                  <option value="hospitality">Restaurant / cafe / catering (Hospitality OS)</option>
                </select></label>
                {showRef ? <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Partner referral code (optional)</span><input value={refCode} onChange={(e) => setRefCode(e.target.value.toUpperCase().slice(0, 12))} aria-label="Partner referral code" className="w-full bg-black/45 border border-[var(--inaya-overlay-15)] rounded-xl px-4 py-2.5 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label> : <button type="button" onClick={() => setShowRef(true)} className="text-xs text-[var(--inaya-text-muted)] underline">Referred by an Inaya partner?</button>}
              </>
            )}
            <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Your email <span className="text-red-400">*</span></span><input value={email} onChange={(e) => setEmail(e.target.value)} required type="email" placeholder="you@company.com" className="w-full bg-black/45 border border-[var(--inaya-overlay-15)] rounded-xl px-4 py-2.5 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label>
            {mode === "create" && <TurnstileBox onToken={setHuman} resetKey={humanReset} onError={setError} />}
            <button disabled={submitting || (mode === "create" && turnstileEnabled() && !human)} className="w-full py-2.5 rounded-xl text-xs font-bold uppercase tracking-wide bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40">
              {submitting ? "Working…" : mode === "create" ? "Create company" : "Send sign-in link"}
            </button>
            {mode === "signin" && (
              <button type="button" onClick={signInWithSso} disabled={ssoBusy} className="w-full py-2 rounded-xl text-xs font-bold text-[var(--inaya-accent)] hover:underline disabled:opacity-40">
                {ssoBusy ? "Opening your company sign-in…" : "Sign in with company SSO"}
              </button>
            )}
          </form>

          {error && <p className="text-red-400 text-xs mt-4">{error}</p>}
          {message && <p className="text-emerald-400 text-xs mt-4">{message}</p>}
          {fallbackUrl && (
            <div className="mt-3 bg-black/20 border border-[var(--inaya-overlay-10)] rounded-xl p-4">
              <p className="text-slate-400 text-xs mb-2">Email delivery isn't fully set up yet — use this link directly:</p>
              <a href={fallbackUrl} className="text-[#00f2fe] underline text-xs break-all">{fallbackUrl}</a>
            </div>
          )}
        </div>
      </div>

      {/* THREE PARTS, ONE SYSTEM -- the differentiator (back + front office + online selling in one platform) */}
      <div className="mt-14">
        <h2 className="text-xl font-extrabold text-[var(--inaya-text-primary)] mb-1">Three parts of your business, one system</h2>
        <p className="text-[var(--inaya-text-muted)] text-sm mb-5">The same products, stock, customers and books behind the office, the shop counter and your online store.</p>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {offices.map((o) => (
            <div key={o.title} className="bg-[var(--inaya-surface)] border border-[var(--inaya-border)] rounded-2xl p-5">
              <p className="text-2xl" aria-hidden>{o.icon}</p>
              <p className="text-[var(--inaya-text-primary)] text-base font-extrabold mt-2">{o.title}</p>
              <p className="text-[var(--inaya-text-muted)] text-xs mt-1 mb-3">{o.lead}</p>
              <ul className="space-y-1.5">{o.items.map((it) => <li key={it} className="text-[13px] text-[var(--inaya-text-primary)] flex gap-2"><span className="text-[var(--inaya-accent)]" aria-hidden>✓</span><span>{it}</span></li>)}</ul>
            </div>
          ))}
        </div>
      </div>

      {/* ERX -- open beta (co-founder, 23 Dec 2026): no price, and only the approved demo claim. */}
      <section aria-labelledby="erx-heading" className="mt-14 rounded-2xl border border-[var(--inaya-accent)] bg-[var(--inaya-surface)] p-5 sm:p-6" id="erx">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-center">
          <div>
            <p className="text-[11px] font-bold tracking-[0.16em] uppercase text-[var(--inaya-accent)] mb-1">ERX · Beta</p>
            <h2 id="erx-heading" className="text-xl sm:text-2xl font-extrabold text-[var(--inaya-text-primary)] leading-tight mb-2">ERP records your business. ERX helps run it.</h2>
            <p className="text-sm text-[var(--inaya-text-muted)] leading-relaxed mb-4">ERX stands for Enterprise Resource Execution. In our demo, Inaya detects a projected shortage, checks another branch and creates the transfer request when the manager approves.</p>
            <ol className="space-y-2.5 text-[13px] text-[var(--inaya-text-primary)]">
              {[["Finds it", "A branch will run out of milk before the supplier can deliver."], ["Shows the sum", "18 cartons left, 6 sold a day, 4 days to deliver. Each number links to its record."], ["Does it when you approve", "One button creates the transfer request, with your name on it."], ["Follows your own rules", "Say when and what should happen, for the modules you use: open a task, tell someone, write an email, start an automation."]].map(([t, d], i) => (
                <li key={t} className="flex gap-3"><span aria-hidden className="shrink-0 w-6 h-6 rounded-full bg-[var(--inaya-accent-soft)] text-[var(--inaya-accent)] text-xs font-bold flex items-center justify-center">{i + 1}</span><span><b>{t}.</b> {d}</span></li>
              ))}
            </ol>
            <p className="text-[13px] text-[var(--inaya-text-primary)] mt-4"><b>You stay in control.</b> You choose what needs approval, and you can stop everything with one button.</p>
            <p className="text-[13px] text-[var(--inaya-text-muted)] mt-2">Free during the beta on Professional, Business and Enterprise. Turn it on under Settings, Beta features.</p>
            <a href="mailto:contact@inayanetwork.com?subject=ERX%20demo" className="inline-block mt-4 px-4 py-2.5 rounded-lg text-sm font-bold border border-[var(--inaya-accent)] text-[var(--inaya-accent)] hover:bg-[var(--inaya-accent-soft)]">Ask for a demo</a>
          </div>
          <figure>
            <img src="/images/erx-milk-shortage.webp" alt="ERX in the demo company: Riverside store is running short of milk. The screen shows the sum and the button that creates the transfer request." width={1200} height={1102} loading="lazy" className="w-full h-auto rounded-xl border border-[var(--inaya-border)]" />
            <figcaption className="text-[11px] text-[var(--inaya-text-muted)] mt-2 text-center">Demo company with made-up data</figcaption>
          </figure>
        </div>
      </section>

      {/* OFFLINE SELLING HIGHLIGHT (Beta) */}
      <div className="mt-6 rounded-2xl border border-[var(--inaya-accent)] bg-[var(--inaya-accent-soft)] p-5 grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-4 items-center">
        <div>
          <p className="text-[11px] font-bold tracking-[0.16em] uppercase text-[var(--inaya-accent)] mb-1">New · Beta</p>
          <p className="text-lg font-extrabold text-[var(--inaya-text-primary)]">The till keeps selling when the internet drops</p>
          <p className="text-[var(--inaya-text-muted)] text-sm mt-1">Cash sales carry on during an outage, even after a restart. Every offline sale is saved encrypted on the till and checked again by Inaya when the connection is back, so the books stay right.</p>
        </div>
        <ul className="space-y-1.5 text-[13px] text-[var(--inaya-text-primary)]">
          {["Signed, encrypted offline sales", "Recorded exactly once when back online", "Anything that doesn't match goes to the manager, not into the books"].map((t) => <li key={t} className="flex gap-2"><span className="text-[var(--inaya-accent)]" aria-hidden>✓</span>{t}</li>)}
        </ul>
      </div>

      {/* SECURITY (verified claims, docs/marketing/HERO_CLAIMS_VERIFICATION.md: no "never" / "ransomware-proof" guarantees) */}
      <div className="mt-6 bg-[var(--inaya-surface)] border border-[var(--inaya-border)] rounded-2xl p-5">
        <p className="text-[11px] font-bold tracking-[0.16em] uppercase text-[#b8862f] mb-1">Ransomware-resilient by design</p>
        <p className="text-[var(--inaya-text-primary)] text-lg font-extrabold">If ransomware strikes, restore your business instead of paying.</p>
        <p className="text-[var(--inaya-text-muted)] text-sm mt-1 mb-3">Your documents are encrypted on your own device before upload, and protected copies are kept that an attacker can't change, so you can roll back to a clean point in time. Rollback is tested, not just promised.</p>
        <ul aria-label="Data protection" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[13px] font-semibold text-[var(--inaya-text-primary)]">
          {["Documents encrypted on your device", "Encrypted chunked storage", "Immutable snapshots & tested ransomware rollback", "Automated nightly backups"].map((t) => (
            <li key={t} className="flex items-center gap-1.5"><span aria-hidden="true" className="text-[#b8862f]">✓</span>{t}</li>
          ))}
        </ul>
      </div>

      <SecuritySection />

      {/* WHAT'S INSIDE */}
      <div className="mt-14">
        <h2 className="text-lg font-extrabold text-[var(--inaya-text-primary)] mb-1">Every module your company runs on</h2>
        <p className="text-[var(--inaya-text-muted)] text-sm mb-5">One connected system instead of a stack of separate tools.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {features.map((f) => (
            <div key={f.title} className="bg-[var(--inaya-surface)] border border-[var(--inaya-border)] rounded-2xl p-5 hover:border-[var(--inaya-accent)] transition-colors">
              <span className="text-xl" aria-hidden>{f.icon}</span>
              <p className="text-[var(--inaya-text-primary)] text-sm font-bold mt-2">{f.title}</p>
              <p className="text-[var(--inaya-text-muted)] text-xs mt-1 leading-relaxed">{f.desc}</p>
            </div>
          ))}
        </div>
      </div>

      {/* SWITCHING — Switch to Inaya / migration request (founder request, 15 Dec 2026). */}
      <div className="mt-14 rounded-2xl border border-[var(--inaya-border)] bg-[var(--inaya-surface)] p-5 sm:p-6" id="switch">
        <h2 className="text-lg font-extrabold text-[var(--inaya-text-primary)] mb-1">Switching from another system?</h2>
        <p className="text-[var(--inaya-text-muted)] text-sm mb-4">Don't type anything in again. Export from Shopify, WooCommerce, QuickBooks, Xero, Zoho, Square, Loyverse, Odoo or a spreadsheet, and Inaya moves your suppliers, customers, products, opening stock, employees and opening balances in one go.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
          <div className="rounded-xl border border-[var(--inaya-border)] p-4"><p className="text-sm font-bold text-[var(--inaya-text-primary)]">Do it yourself</p><p className="text-xs text-[var(--inaya-text-muted)] mt-1 leading-relaxed">Settings → Switch to Inaya. Add your files, check everything (nothing is saved), then move it all with one button.</p></div>
          <div className="rounded-xl border border-[var(--inaya-border)] p-4"><p className="text-sm font-bold text-[var(--inaya-text-primary)]">Or let us do it</p><p className="text-xs text-[var(--inaya-text-muted)] mt-1 leading-relaxed">Click "Let Inaya set this up for me" and send us your files. We move your data and send you a short report.</p></div>
        </div>
        <a href="/docs/products/switch-to-inaya" className="text-sm font-semibold text-[var(--inaya-accent)] hover:underline">Read the migration guide →</a>
      </div>

      {/* PACKAGES — same plans and region-aware prices as /business/pricing. Picking one remembers
          it and opens "Create a company"; the activation form opens once the company exists. */}
      {landingPlans && (
        <div className="mt-14" id="packages">
          <h2 className="text-lg font-extrabold text-[var(--inaya-text-primary)] mb-1">Packages</h2>
          <p className="text-[var(--inaya-text-muted)] text-sm mb-5">Pay by NayaPay or bank transfer. Request a package and our team contacts you within one working day.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {landingPlans.map((p) => (
              <PricingCard
                key={p.id}
                plan={p}
                buyLink={buyLinks[p.currency || "USD"] || ""}
                onSelect={() => choose(p.id, p.name)}
              />
            ))}
          </div>
        </div>
      )}

      {/* INAYA COMMERCE -- the Commerce add-on, named and priced (approved prices, src/lib/commercePricing.js) */}
      <div className="mt-6 rounded-2xl border border-[var(--inaya-border)] bg-[var(--inaya-surface)] p-5" id="commerce">
        <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
          <div className="max-w-2xl">
            <p className="text-[11px] font-bold tracking-[0.16em] uppercase text-[var(--inaya-accent)] mb-1">Inaya Commerce</p>
            <p className="text-lg font-extrabold text-[var(--inaya-text-primary)]">Sell in store and online, on the same stock and books</p>
            <p className="text-[var(--inaya-text-muted)] text-sm mt-1">Point of sale, inventory across branches, your own web store, built-in Shopify and WooCommerce sync, loyalty and gift cards.</p>
          </div>
          <a href="/business/pricing#commerce" className="text-sm font-semibold text-[var(--inaya-accent)] hover:underline">See Commerce pricing →</a>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[
            { planId: "professional", name: "Commerce Starter", price: formatMoney(currencyOfRegion(landingRegion), priceIn(COMMERCE_PRICING.starter, currencyOfRegion(landingRegion))), note: "a month, add-on to Professional", detail: "1 branch, 1 till, your own web store and one Shopify or WooCommerce store" },
            { planId: "business", name: "Commerce add-on", price: formatMoney(currencyOfRegion(landingRegion), priceIn(COMMERCE_PRICING.addon, currencyOfRegion(landingRegion))), note: "a month, add-on to Business", detail: "2 branches, 3 tills, your own web store, one Shopify and one WooCommerce store" },
            { planId: "enterprise", name: "Enterprise", price: "Included", note: "in the Enterprise plan", detail: "Unlimited branches and tills, 3 connected stores, unlimited online orders" },
          ].map((c) => (
            <div key={c.name} className="rounded-xl border border-[var(--inaya-border)] p-4">
              <p className="text-sm font-bold text-[var(--inaya-text-primary)]">{c.name}</p>
              <p className="text-xl font-black text-[var(--inaya-text-primary)] mt-1">{c.price}</p>
              <p className="text-[11px] text-[var(--inaya-text-muted)]">{c.note}</p>
              <p className="text-xs text-[var(--inaya-text-muted)] mt-2">{c.detail}</p>
              <button type="button" onClick={() => choose(c.planId, (landingPlans || []).find((p) => p.id === c.planId)?.name || c.planId, c.name === "Enterprise" ? "Commerce (included in Enterprise)" : c.name)} className="mt-3 w-full py-2 rounded-lg text-xs font-bold border border-[var(--inaya-accent)] text-[var(--inaya-accent)] hover:bg-[var(--inaya-accent-soft)]">Request activation</button>
            </div>
          ))}
        </div>
      </div>

      {/* INDUSTRY EDITIONS */}
      <div className="mt-6 bg-[var(--inaya-surface)] border border-[var(--inaya-border)] rounded-2xl p-5">
        <p className="text-[var(--inaya-text-primary)] text-sm font-bold">Set up for your industry</p>
        <p className="text-[var(--inaya-text-muted)] text-xs mt-1 mb-3">Pick your company type when you sign up and Inaya Business OS shows the modules that fit it.</p>
        <div className="flex flex-wrap gap-2">
          {editions.map((e) => (
            <span key={e} className="text-[11px] font-semibold text-[var(--inaya-accent)] bg-[var(--inaya-accent-soft)] rounded-full px-3 py-1">{e}</span>
          ))}
        </div>
      </div>

      {/* MEET THE TEAM -- founder-supplied brand video (12 Dec 2026). Loads nothing until played. */}
      <section aria-labelledby="team-video-heading" className="mt-14 rounded-2xl border border-[var(--inaya-border)] bg-[var(--inaya-surface)] p-5 sm:p-6" id="team">
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-center">
          <div className="lg:col-span-3">
            <video
              className="w-full rounded-xl border border-[var(--inaya-border)] bg-black aspect-video"
              src="/videos/inaya-team-build-with-purpose.mp4"
              poster="/videos/inaya-team-build-with-purpose-poster.jpg"
              controls
              playsInline
              preload="none"
              aria-describedby="team-video-desc"
            />
          </div>
          <div className="lg:col-span-2">
            <p className="text-[11px] font-bold tracking-[0.16em] uppercase text-[var(--inaya-accent)] mb-1">Meet the team</p>
            <h2 id="team-video-heading" className="text-xl sm:text-2xl font-extrabold text-[var(--inaya-text-primary)] leading-tight mb-2">
              Built with purpose. Built for real work.
            </h2>
            <p id="team-video-desc" className="text-sm text-[var(--inaya-text-muted)] leading-relaxed mb-3">
              Behind Inaya Business OS is a small team with one job: making the system you run your business on simpler, safer and more useful every week. Meet Talha, Yakub, Fibha and Umer, the people who build it, improve it and answer when you write to us.
            </p>
            <p className="text-sm font-semibold text-[var(--inaya-text-primary)]">One team. One vision. Real utility over attention.</p>
            <a href="mailto:contact@inayanetwork.com" className="inline-block mt-3 text-sm font-semibold text-[var(--inaya-accent)] hover:underline">Talk to the team →</a>
            <p className="mt-2 text-xs text-[var(--inaya-text-muted)]"><SupportPhone compact /></p>
          </div>
        </div>
      </section>
      <AffiliateSection />

      {/* RESOURCES */}
      <div className="mt-6 mb-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
        <a
          href="/docs/inaya-business-os-user-guide.pdf"
          download
          className="flex items-center justify-center gap-2 text-xs text-[var(--inaya-text-muted)] hover:text-[#00f2fe] border border-[var(--inaya-overlay-10)] hover:border-[#00f2fe]/30 rounded-xl py-2.5"
        >
          <span aria-hidden>↓</span> Download the user guide (PDF)
        </a>
        {!inDesktopApp && (
          <a
            href="/business/download"
            className="flex items-center justify-center gap-2 text-xs text-[var(--inaya-text-muted)] hover:text-[#00f2fe] border border-[var(--inaya-overlay-10)] hover:border-[#00f2fe]/30 rounded-xl py-2.5"
          >
            <span aria-hidden>🖥️</span> Get the Desktop App (Windows / Linux)
          </a>
        )}
      </div>
    </div>
  );
}

// ============================================================
// CREATE COMPANY PROMPT — shown when a session is authenticated but has
// zero org memberships. Only reachable via Google sign-in today (see the
// comment where this is rendered in BusinessPage) — the caller's identity
// is already verified by the existing session, so this just needs a
// company name; /api/orgs/create infers ownerEmail from the session and
// skips its usual magic-link round trip.
// ============================================================
function CreateCompanyPrompt({ email, onCreated, onLogout }) {
  const [orgName, setOrgName] = useState("");
  const [vertical, setVertical] = useState("general");
  // Affiliate & Partner Program: a partner code from the referral link (?ref=) or typed by the customer. Optional; the
  // server checks it and never takes a commission or partner from the browser.
  const [refCode, setRefCode] = useState(""); const [showRef, setShowRef] = useState(false);
  useEffect(() => { const r = new URLSearchParams(window.location.search).get("ref"); if (r && /^[A-Za-z0-9]{4,12}$/.test(r)) { setRefCode(r.toUpperCase()); setShowRef(true); } }, []);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      await api("/api/orgs/create", { method: "POST", body: JSON.stringify({ orgName, vertical, ...(refCode ? { referralCode: refCode } : {}) }) });
      onCreated();
    } catch (err) {
      setError(err.message);
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-md mx-auto mt-16">
      <div className="flex items-center justify-between mb-8">
        <p className="text-[var(--inaya-text-muted)] text-xs font-mono truncate">{email}</p>
        <button onClick={onLogout} className="text-[12px] font-bold uppercase text-[var(--inaya-text-muted)] hover:text-slate-300 shrink-0 ml-2">
          Sign out
        </button>
      </div>
      <h1 className="text-2xl font-extrabold text-[var(--inaya-text-primary)] text-center mb-1">Name your company</h1>
      <p className="text-[var(--inaya-text-muted)] text-sm text-center mb-8">You're signed in but not part of any company yet — create one to get started.</p>

      <form onSubmit={handleSubmit} className="space-y-3">
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Company name <span className="text-red-400">*</span></span><input
          value={orgName}
          onChange={(e) => setOrgName(e.target.value)}
          required
         
          className="w-full bg-black/45 border border-[var(--inaya-overlay-15)] rounded-xl px-4 py-2.5 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]"
        /></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Type of company</span><select value={vertical} onChange={(e) => setVertical(e.target.value)} className="w-full bg-black/45 border border-[var(--inaya-overlay-15)] rounded-xl px-4 py-2.5 text-sm text-[var(--inaya-text-primary)]">
          <option value="general">General business</option>
          <option value="healthcare">Healthcare (Health OS)</option>
          <option value="legal">Legal / Law firm (Legal OS)</option>
          <option value="regulated">Regulated enterprise (Regulated Enterprise OS)</option>
          <option value="financial">Hedge fund / asset manager (Financial Services OS)</option>
          <option value="private_capital">Private equity / venture capital (Private Capital OS)</option>
          <option value="government">Government / public sector (Government OS)</option>
          <option value="education">School / college (Education OS)</option>
                <option value="hospitality">Restaurant / cafe / catering (Hospitality OS)</option>
        </select></label>
        {showRef ? <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Partner referral code (optional)</span><input value={refCode} onChange={(e) => setRefCode(e.target.value.toUpperCase().slice(0, 12))} aria-label="Partner referral code" className="w-full bg-black/45 border border-[var(--inaya-overlay-15)] rounded-xl px-4 py-2.5 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]" /></label> : <button type="button" onClick={() => setShowRef(true)} className="text-xs text-[var(--inaya-text-muted)] underline">Referred by an Inaya partner?</button>}
        <button disabled={submitting} className="w-full py-2.5 rounded-xl text-xs font-bold uppercase tracking-wide bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40">
          {submitting ? "Creating…" : "Create company"}
        </button>
      </form>

      {error && <p className="text-red-400 text-xs mt-4">{error}</p>}
    </div>
  );
}

// ============================================================
// SIDEBAR + WORKSPACE SHELL
// ============================================================
// Icon/ICONS now imported from components/business/ui/icons.js -- see
// BUSINESS_WORKSPACE_UX_AUDIT.md #3.1 for why this used to be a locally
// defined, unexported duplicate reinvented in 2 other files.
// Command Palette + Virtual Guide SOW -- NAV_ITEMS/GROUP_LABELS/
// isNavItemVisible moved to src/lib/navigation/navItems.js (framework-free)
// so the command palette's server-side search index
// (src/lib/search/unified.js) uses the exact same list and gating instead
// of a hand-maintained copy that drifts (that drift -- 17 of 72 modules
// indexed -- was the actual root cause of the palette missing most of
// Business OS). Imported at the top of this file.

// Business OS UX/UI Makeover SOW -- see VIEW_TITLES.browse's own
// comment for why this exists.
const BROWSE_SECTION_LABELS = { departments: "Departments", projects: "Projects", documents: "Documents" };

// Healthcare & Legal Expansion SOW — lets an existing org (created before
// this feature, or simply changing business type) switch which vertical
// nav items (Health OS / Legal OS) it sees, without needing to recreate
// the company. Owner/admin only (the settings view itself is already
// canManage-gated by its caller).
// The company's display name (owner/admin). Saved through PATCH /api/orgs/settings, which
// validates it and records the rename in the audit trail; the session is then refreshed so the
// new name shows everywhere (title bar, sidebar, company switcher) straight away.
function CompanyNameSettings({ orgId, currentName, onRenamed }) {
  const placeholder = !currentName || /not set/i.test(currentName);
  const [name, setName] = useState(placeholder ? "" : currentName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const trimmed = name.replace(/\s+/g, " ").trim();
  const unchanged = trimmed === (placeholder ? "" : currentName);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      await api("/api/orgs/settings", { method: "PATCH", body: JSON.stringify({ orgId, name: trimmed }) });
      setSaved(true);
      await onRenamed?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5">
      <h3 className="text-[var(--inaya-text-primary)] font-bold text-sm mb-1">Company name</h3>
      <p className="text-[var(--inaya-text-muted)] text-xs mb-3">
        Shown to everyone in this company, on documents you generate, and in the title bar.{placeholder && " Your company doesn't have a name yet."}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="bw-company-name" className="sr-only">Company name</label>
        <input
          id="bw-company-name"
          value={name}
          onChange={(e) => { setName(e.target.value); setSaved(false); }}
          maxLength={100}
          placeholder="Acme Traders (Pvt) Ltd"
          className="w-full max-w-sm bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)]"
        />
        <button
          type="submit"
          disabled={saving || trimmed.length < 2 || unchanged}
          className="text-[12px] font-bold uppercase text-black bg-gradient-to-r from-[#00f2fe] to-[#4facfe] px-4 py-2 rounded-lg disabled:opacity-40"
        >
          {saving ? "Saving…" : "Save name"}
        </button>
        {saved && !error && <span className="text-emerald-400 text-xs" role="status">Saved</span>}
      </div>
      {error && <p className="text-red-400 text-xs mt-2" role="alert">{error}</p>}
    </form>
  );
}

function OrgVerticalSettings({ orgId, vertical, onChanged }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleChange(newVertical) {
    setSaving(true);
    setError("");
    try {
      await api("/api/orgs/settings", { method: "PATCH", body: JSON.stringify({ orgId, vertical: newVertical }) });
      onChanged(newVertical);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5">
      <h3 className="text-[var(--inaya-text-primary)] font-bold text-sm mb-1">Company type</h3>
      <p className="text-[var(--inaya-text-muted)] text-xs mb-3">Controls which specialized modules (Health OS, Legal OS, Regulated Enterprise OS, Financial Services OS, Private Capital OS) show up in the sidebar for everyone in this company.</p>
      <select
        value={vertical}
        onChange={(e) => handleChange(e.target.value)}
        disabled={saving}
        className="w-full max-w-xs bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)] disabled:opacity-40"
      >
        <option value="general">General business</option>
        <option value="healthcare">Healthcare (Health OS)</option>
        <option value="legal">Legal / Law firm (Legal OS)</option>
        <option value="regulated">Regulated enterprise (Regulated Enterprise OS)</option>
        <option value="financial">Hedge fund / asset manager (Financial Services OS)</option>
        <option value="private_capital">Private equity / venture capital (Private Capital OS)</option>
        <option value="government">Government / public sector (Government OS)</option>
        <option value="education">School / college (Education OS)</option>
                <option value="hospitality">Restaurant / cafe / catering (Hospitality OS)</option>
      </select>
      {error && <p className="text-red-400 text-xs mt-2">{error}</p>}
    </div>
  );
}

// Inaya AI Voice Assistant SOW -- the per-org opt-in half of the feature
// flag (isVoiceEnabledForOrg requires both this AND the global
// VOICE_AI_ENABLED env var). Defaults off; an owner/admin turns it on
// explicitly for their own company. Mirrors OrgVerticalSettings' pattern
// exactly (same PATCH /api/orgs/settings endpoint, same save/error
// handling shape).
function VoiceAiSettings({ orgId, aiPolicy, onChanged }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const voiceEnabled = !!aiPolicy?.voiceEnabled;

  async function handleToggle() {
    setSaving(true);
    setError("");
    const nextPolicy = { ...aiPolicy, voiceEnabled: !voiceEnabled };
    try {
      await api("/api/orgs/settings", { method: "PATCH", body: JSON.stringify({ orgId, aiPolicy: nextPolicy }) });
      onChanged(nextPolicy);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="bg-[var(--inaya-surface)] border border-white/5 rounded-2xl p-5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h3 className="text-[var(--inaya-text-primary)] font-bold text-sm mb-1">Voice AI Assistant</h3>
          <p className="text-[var(--inaya-text-muted)] text-xs">Lets everyone in this company talk to Inaya by voice instead of typing, using the same business context, tools, and approval rules as the text assistant.</p>
        </div>
        <button
          onClick={handleToggle}
          disabled={saving}
          role="switch"
          aria-checked={voiceEnabled}
          aria-label="Voice assistant"
          className={`shrink-0 w-12 h-7 rounded-full relative transition-colors disabled:opacity-40 ${voiceEnabled ? "bg-[#00f2fe]" : "bg-white/10"}`}
        >
          <span className={`absolute top-1 w-5 h-5 rounded-full bg-black transition-transform ${voiceEnabled ? "translate-x-6" : "translate-x-1"}`} />
        </button>
      </div>
      {error && <p className="text-red-400 text-xs mt-2">{error}</p>}
    </div>
  );
}

function Sidebar({ orgName, role, activeView, onNavigate, canManage, vertical, navLoading = false, mobileOpen, onCloseMobile, membership, pins = [], items = NAV_ITEMS, brand = null, simple = false, useCase = null, hide = [], onToggleSimple }) {
  const branded = !!(brand?.displayName || brand?.logoLight || brand?.logoDark);
  return (
    <>
      {/* Tablet/PWA SOW, Phase B: the menu is pinned from 1024 px (landscape tablets, desktops); below that (portrait tablets,
          split view, phones) it is a drawer, so the page gets the full width. */}
      {mobileOpen && <div onClick={onCloseMobile} aria-hidden="true" className="fixed inset-0 bg-black/60 z-40 lg:hidden" />}
      <aside
        aria-label="Workspace menu"
        className={`fixed lg:static inset-y-0 left-0 z-50 w-64 max-w-[85vw] shrink-0 bg-[var(--inaya-surface)] border-r border-[var(--inaya-border)] flex flex-col transition-[transform,visibility] duration-200 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full invisible lg:visible lg:translate-x-0"
        }`}
      >
        <div className="px-5 py-6 border-b border-[var(--inaya-overlay-5)]">
          {branded ? (
            <div className="flex items-center gap-2.5" data-testid="brand-header">
              {(brand.logoDark || brand.logoLight) ? (
                // eslint-disable-next-line @next/next/no-img-element -- a validated PNG/JPEG/WebP data URL from the company's kit
                <img src={brand.logoDark || brand.logoLight} alt="" className="h-8 max-w-[7rem] object-contain shrink-0" />
              ) : (
                <div className="w-8 h-8 rounded-lg bg-[var(--inaya-accent)] flex items-center justify-center shrink-0"><span className="text-[var(--inaya-on-accent)] font-extrabold text-sm">{(brand.displayName || orgName || "?").slice(0, 1).toUpperCase()}</span></div>
              )}
              <div className="min-w-0">
                <p className="text-[var(--inaya-text-primary)] font-extrabold text-sm leading-tight break-words line-clamp-2">{brand.displayName || orgName}</p>
                {brand.poweredBy !== false && <p className="text-[var(--inaya-text-muted)] text-[11px]">Powered by Inaya Network</p>}
              </div>
            </div>
          ) : (
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#00f2fe] to-[#4facfe] flex items-center justify-center shrink-0">
              <span className="text-black font-extrabold text-sm">I</span>
            </div>
            <div className="min-w-0">
              <p className="text-[var(--inaya-text-primary)] font-extrabold text-sm leading-tight truncate">Inaya Network</p>
              <p className="text-[var(--inaya-text-muted)] text-[12px] font-mono uppercase tracking-wide">Business OS</p>
            </div>
          </div>
          )}
          <div className="mt-4 bg-black/30 border border-[var(--inaya-overlay-5)] rounded-lg px-3 py-2">
            <p className="text-[var(--inaya-text-primary)] text-xs font-bold truncate">{orgName}</p>
            <p className="text-[#00f2fe] text-[12px] font-mono uppercase tracking-wide mt-0.5">{ROLE_LABELS[role] || role}</p>
          </div>
        </div>

        {/* Business OS redesign: a short sidebar (everyday areas +
            pinned apps + the current page) instead of all ~70 modules; the
            rest live in All apps (view=apps). Visibility is still decided by
            isNavItemVisible, so role and industry gating are unchanged. */}
        <nav className="flex-1 px-3 py-4 overflow-y-auto" aria-label="Main" aria-busy={navLoading || undefined}>
          {navLoading ? (
            <div className="space-y-1.5" aria-hidden="true">
              {Array.from({ length: 8 }, (_, i) => <div key={i} className="h-9 rounded-lg bg-[var(--inaya-overlay-5)] animate-pulse" />)}
            </div>
          ) : (() => {
            const visible = items.filter((item) => isNavItemVisible(item, { canManage, membership, vertical }));
            const { primary, pinned, current, moreCount } = sidebarSections({ visible, pins, activeKey: activeView, simple, useCase, hide });
            const isActive = (key) => activeView === key || (key === "documents" && activeView === "browse");
            const navButton = (item) => (
              <button
                key={item.key}
                onClick={() => onNavigate(item.key)}
                aria-current={isActive(item.key) ? "page" : undefined}
                className={`w-full flex items-center gap-3 pl-2.5 pr-3 ${simple ? "min-h-[46px]" : "py-2"} rounded-lg text-sm font-medium border-l-2 transition-colors ${
                  isActive(item.key)
                    ? "bg-[#00f2fe]/10 text-[#00f2fe] border-[#00f2fe] shadow-[-2px_0_8px_rgba(0,242,254,0.35)]"
                    : "text-[var(--inaya-text-muted)] border-transparent hover:bg-[var(--inaya-overlay-5)] hover:text-slate-200"
                }`}
              >
                <Icon path={ICONS[item.icon]} />
                {labelFor(item)}
              </button>
            );
            const heading = (text) => <p className="px-3 mt-5 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--inaya-text-muted)] opacity-60">{text}</p>;
            return (
              <>
                <div className="space-y-0.5">{primary.map(navButton)}</div>
                {pinned.length > 0 && (<>{heading("Pinned")}<div className="space-y-0.5">{pinned.map(navButton)}</div></>)}
                {current && (<>{heading("Current page")}<div className="space-y-0.5">{navButton(current)}</div></>)}
                <button
                  onClick={() => onNavigate("apps")}
                  aria-current={activeView === "apps" ? "page" : undefined}
                  className={`mt-5 w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold border transition-colors ${
                    activeView === "apps" ? "border-[#00f2fe]/40 bg-[#00f2fe]/10 text-[#00f2fe]" : "border-[var(--inaya-border)] text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-5)]"
                  }`}
                >
                  <Icon path={ICONS.dashboard} />
                  {simple ? "More" : "All apps"}
                  {!simple && moreCount > 0 && <span className="ml-auto text-xs font-medium text-[var(--inaya-text-muted)]">{moreCount} more</span>}
                </button>
                <button type="button" onClick={onToggleSimple} className="mt-2 w-full min-h-[40px] px-3 rounded-lg text-left text-[13px] font-semibold text-[var(--inaya-accent)] hover:bg-[var(--inaya-overlay-5)]">
                  {simple ? "Switch to full view" : "Switch to simple view"}
                </button>
              </>
            );
          })()}
        </nav>

        <div className="px-3 pb-5">
          <div className={`${simple ? "hidden" : "flex"} items-center gap-2 px-3 py-3 rounded-lg bg-emerald-400/5 border border-emerald-400/15`}>
            <Icon path={ICONS.lock} className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <p className="text-emerald-300 text-[12px] font-bold uppercase tracking-wide">Documents encrypted</p>
              <p className="text-[var(--inaya-text-muted)] text-[11px] font-mono">AES-256 · on your device</p>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}

// SQA 17 Nov 2026: a beta module that is switched off showed a raw "not enabled" error beside a stuck "Loading…" or a live
// form. Once the organization's flags have loaded and this one is off, show the same "turn it on" card the other beta modules use.
// Until the flags load (or if they cannot be read) the module renders as before, so nothing is hidden by mistake.
function BetaGate({ orgId, flag, title, canManage, onSettings, children }) {
  const flags = useOrgFeatureFlags(orgId);
  if (!Object.keys(flags).length || flags[flag] !== false) return children;
  return (
    <EmptyState icon="🧪" title={`${title} is not enabled`} description={canManage ? `Turn on “${title}” under Settings, Beta features.` : "Your organization has not turned this on yet. An owner or admin can turn it on under Settings."} ctaLabel={canManage ? "Open Settings" : undefined} onCta={canManage ? onSettings : undefined} />
  );
}

function Workspace({ email, membership, orgs, selectedOrgId, onSwitchOrg, onLogout, onSessionChanged }) {
  const { orgId, role, departmentIds } = membership;
  const canManage = role === "owner" || role === "admin";
  // Company license: a suspended / cancelled / expired company sees only Billing, its data export, document download
  // and Help (the server enforces the same rule on every API; this is the matching screen).
  const { status: licenseStatus } = useLicenseStatus(orgId);
  const licenseRestricted = licenseStatus?.access === "restricted";
  const [supportOpen, setSupportOpen] = useState(false);
  // ERP mode (docs/erp-mode-plan.md): on by default in the desktop app, opt-in on the web.
  const erp = useErpLayout();

  // Enterprise OS SOW, Phase 9 — reads a ?view= query param on first mount
  // so a pop-out window (open_module_window, a real separate native window
  // with no shared React state) can land directly on the right view
  // instead of always opening to OS Home. Safe to read window.location
  // here: Workspace only ever mounts client-side after the async session
  // fetch resolves (BusinessPage shows a loading/auth screen until then),
  // so there's no SSR render of this component to mismatch against.
  // Batch 3: the URL now also follows navigation (pushState below), so
  // refresh, Back/Forward and copied links land on the same view.
  const [activeView, setActiveView] = useState(() => {
    if (typeof window === "undefined") return "osHome";
    const v = new URLSearchParams(window.location.search).get("view") || "osHome";
    return ["departments", "projects", "documents"].includes(v) ? "browse" : v;
  });
  // An accountant or auditor from another firm has a few screens only, so they never land on an empty one.
  const outsider = isOutsider(membership);
  useEffect(() => { if (outsider && !OUTSIDE_VIEWS.includes(activeView)) setActiveView("finance"); }, [outsider, activeView]);
  // Business OS redesign: this person's pinned apps and whether they
  // have seen the first-run welcome, per company, kept in this browser.
  const [navPrefs, setNavPrefs] = useState(() => (typeof window === "undefined" ? null : readNavPrefs(window.localStorage, orgId)));
  useEffect(() => { setNavPrefs(typeof window === "undefined" ? null : readNavPrefs(window.localStorage, orgId)); }, [orgId]);
  const saveNavPrefs = useCallback((next) => {
    setNavPrefs(next);
    if (typeof window !== "undefined") writeNavPrefs(window.localStorage, orgId, next);
  }, [orgId]);
  // Simple view (22 Dec 2026): what a new person starts with -- a short menu, larger text and a Home about their day. It is this
  // person's own choice; people already using the workspace keep the Full view until they switch. ERP mode is its own layout.
  const simple = !!navPrefs?.simple && !erp.active;
  const useCase = navPrefs?.useCase || null;
  const [posReady, setPosReady] = useState(null); // null until known
  useEffect(() => {
    if (!simple) return undefined;
    let live = true;
    // Remembered from last time, so the menu and Home don't wait for the answer or move when it comes.
    const key = `inaya_bw_till:${orgId}`; let last = null;
    try { last = window.localStorage.getItem(key); } catch { /* storage blocked */ }
    const known = (v) => { if (!live) return; setPosReady(v); try { window.localStorage.setItem(key, v ? "1" : "0"); } catch { /* asked again next time */ } };
    setPosReady(last === null ? null : last === "1");
    api(`/api/orgs/commerce/settings?orgId=${orgId}`).then(() => known(true)).catch(() => known(false)); // no till on this plan, or no till role: it is left out of the menu
    return () => { live = false; };
  }, [simple, orgId]);
  const setSimple = useCallback((on) => {
    saveNavPrefs({ pins: navPrefs?.pins ?? defaultPins(null), useCase: navPrefs?.useCase || null, simplePins: navPrefs?.simplePins, welcomed: true, simple: on });
  }, [navPrefs, saveNavPrefs]);
  const toggleSimple = useCallback(() => setSimple(!navPrefs?.simple), [navPrefs, setSimple]);
  // The three layouts, from the ERP title bar menu and Settings > Appearance: "simple", "standard" (the full view) or "erp".
  const updateErp = erp.update;
  const chooseLayout = useCallback((name) => {
    if (name !== "erp") setSimple(name === "simple");
    updateErp({ layout: name === "erp" ? "erp" : "standard" });
  }, [setSimple, updateErp]);
  const pins = simple ? navPrefs?.simplePins || [] : navPrefs?.pins ?? defaultPins(null);
  const togglePin = useCallback((key) => {
    const flip = (list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);
    if (simple) { saveNavPrefs({ ...navPrefs, simplePins: flip(navPrefs?.simplePins || []) }); return; }
    const cur = navPrefs?.pins ?? defaultPins(null);
    saveNavPrefs({ ...(navPrefs || {}), pins: cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key], welcomed: navPrefs?.welcomed ?? true });
  }, [navPrefs, saveNavPrefs, simple]);
  const [browseTarget, setBrowseTarget] = useState(null); // { deptId, projectId } — set when navigating in from Dashboard
  // ERP mode (docs/erp-mode-plan.md): which of a screen's own sections is open
  // (?section=), a pending "New ..." request from the task panel, and the
  // sections the open screen lists for the task panel.
  const [activeSection, setActiveSection] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("section")));
  // ?record=: one record inside a screen (an action, a transfer, a task), so a link leads to it and a reload stays on it.
  const [activeFind, setActiveFind] = useState(null); // the number or name on that record's line; kept out of the address bar
  const [activeRecord, setActiveRecord] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("record")));
  const [erpRequest, setErpRequest] = useState(null);
  const [erpSections, setErpSections] = useState(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // The menu drawer (portrait tablets, phones) closes with Escape, as a dialog does.
  useEffect(() => { if (!mobileNavOpen) return undefined; const k = (e) => { if (e.key === "Escape") setMobileNavOpen(false); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [mobileNavOpen]);

  // AI-Powered Business OS SOW — one guided task at a time, lifted
  // here so both the compact AIWidget dock and the full-page AI Assistant
  // tab show the same in-progress state rather than each tracking their
  // own. Fetched once on mount so reloading mid-task resumes the panel
  // instead of losing it.
  const [guidedTask, setGuidedTask] = useState(null);
  useEffect(() => {
    api(`/api/orgs/guided-tasks?orgId=${orgId}`)
      .then((d) => setGuidedTask(d.tasks?.[0] || null))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);

  // The single piece of instrumentation every guided workflow's nav-based
  // steps rely on: fires whenever the visible screen changes, so
  // GuidedTaskPanel can auto-advance a "click X in the sidebar" step
  // without any per-view wiring.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("inaya:guided-nav", { detail: { view: activeView } }));
  }, [activeView]);

  // Command Palette + Virtual Guide SOW -- the same nav-change event above
  // doubles as the stuck-detection signal: no second listener needed.
  const { stuckView, dismiss: dismissGuideHint } = useStuckNavDetector();

  async function startGuidedTaskFromHint(workflowKey) {
    try {
      const data = await api("/api/orgs/guided-tasks", { method: "POST", body: JSON.stringify({ orgId, workflowKey, currentView: activeView }) });
      setGuidedTask({ ...data.task, currentStep: data.currentStep, label: data.label, totalSteps: data.totalSteps });
      dismissGuideHint();
    } catch {
      // the hint bubble stays open; the user can just try the button again
    }
  }

  // Healthcare & Legal Expansion SOW — Health OS / Legal OS nav items are
  // gated on the org's configured vertical, not shown unconditionally.
  // Defaults to "general" (industry-config.js's own default) until the
  // real value loads. The sidebar list and the ERP module tiles wait for
  // it (verticalLoaded), because an industry org gets a different short
  // sidebar and tile order, and showing the general one first flashes.
  const [orgVertical, setOrgVertical] = useState("general");
  const [verticalLoaded, setVerticalLoaded] = useState(false);
  // Customization Studio: the company's published kit (colours, name, logo, hidden modules, labels). Presentation only.
  const [brandReload, setBrandReload] = useState(0);
  const brandEff = useWorkspaceBrand(orgId, { reloadKey: brandReload });
  const navItems = useMemo(() => brandNavItems(NAV_ITEMS, brandEff), [brandEff]);
  // Inaya AI Voice Assistant SOW -- the org's per-org opt-in, same fetch
  // as orgVertical above (both live on the same profile document).
  const [orgAiPolicy, setOrgAiPolicy] = useState({ enabled: true, voiceEnabled: false });
  useEffect(() => {
    setVerticalLoaded(false);
    api(`/api/orgs/settings?orgId=${orgId}`).then((d) => {
      setOrgVertical(d.profile?.vertical || "general");
      setOrgAiPolicy(d.profile?.aiPolicy || { enabled: true, voiceEnabled: false });
    }).catch(() => {}).finally(() => setVerticalLoaded(true));
  }, [orgId]);
  // Industry modules (verticalOnly) render only once the org profile has loaded and the business type matches.
  const activeNavItem = NAV_ITEMS.find((i) => i.key === activeView);
  const industryMatches = !activeNavItem?.verticalOnly || (Array.isArray(activeNavItem.verticalOnly) ? activeNavItem.verticalOnly.includes(orgVertical) : activeNavItem.verticalOnly === orgVertical);
  const industryOpen = verticalLoaded && industryMatches;
  const industryBlocked = verticalLoaded && !industryMatches;

  // Business OS UX/UI Makeover SOW -- which of Departments/
  // Projects/Documents was actually clicked, so the header can show the
  // real section name instead of always "Company Records" (see
  // BUSINESS_WORKSPACE_UX_AUDIT.md #3.2). All three still render the same
  // OrgWorkspace drill-down component underneath -- this only affects the
  // header title, not the routing.
  const [browseSection, setBrowseSection] = useState(() => {
    if (typeof window === "undefined") return "documents";
    const v = new URLSearchParams(window.location.search).get("view");
    return ["departments", "projects", "documents"].includes(v) ? v : "documents";
  });

  function applyView(view, target) {
    if (view === "departments" || view === "projects" || view === "documents") {
      setBrowseSection(view);
      setActiveView("browse");
    } else {
      setActiveView(view);
    }
    setBrowseTarget(target || null);
    setActiveSection(target?.section || null);
    setActiveRecord(target?.id || null); setActiveFind(target?.find || null);
    setErpRequest(target?.action ? { id: `${Date.now()}-${Math.random()}`, view, section: target.section || null, action: target.action } : null);
    setMobileNavOpen(false);
  }

  function navigate(view, target) {
    applyView(view, target);
    try {
      const params = new URLSearchParams(viewUrl(view, window.location.search));
      if (target?.section) params.set("section", target.section);
      else params.delete("section");
      if (target?.id) params.set("record", target.id);
      else params.delete("record");
      const query = params.toString();
      const next = `${window.location.pathname}${query ? `?${query}` : ""}`;
      if (next !== `${window.location.pathname}${window.location.search}`) window.history.pushState({ view }, "", next);
    } catch {
      // URL sync is a convenience; navigation itself already happened.
    }
  }

  // Desktop app Modules menu (inaya-desktop lib.rs): opens a module the way its tile does, and only
  // one this person can see -- the menu never widens access.
  useEffect(() => {
    const onOpen = (e) => {
      const visibleKeys = navItems.filter((item) => isNavItemVisible(item, { canManage, membership, vertical: orgVertical })).map((i) => i.key);
      const mod = erpLayout({ visibleKeys }).find((m) => m.id === e.detail?.module);
      if (mod) navigate(mod.home.view, mod.home.section ? { section: mod.home.section } : undefined);
    };
    window.addEventListener("inaya:erp-open", onOpen);
    return () => window.removeEventListener("inaya:erp-open", onOpen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManage, membership, orgVertical]);

  useEffect(() => {
    const onPop = () => {
      const params = new URLSearchParams(window.location.search);
      applyView(params.get("view") || "osHome", { section: params.get("section"), id: params.get("record") || undefined });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Business OS UX/UI Makeover SOW -- each entry gains a short
  // description (SOW §9's page-standardization: title + description),
  // shown as the header's subtitle in place of the signed-in email (moved
  // to the header's right-side controls area). "dashboard" removed: the
  // former separate "Dashboard" screen was a redundant second home screen
  // (see the audit's #3.2) and has been consolidated into "OS Home" below.
  const SIMPLE_TITLES = { // the Simple view's own, plainer names
    apps: ["More"], crm: ["Customers", "Who buys from you, and how to reach them."], inventory: [null, "What you sell, and how much you have."], pos: [null, "Take a sale at the counter."],
  };
  const VIEW_TITLES = {
    osHome: { title: "Home", description: `Welcome back — ${membership.orgName}. One place for what's happening across your organization.` },
    insights: { title: "Business Insights", description: "KPIs, trends, and alerts for this company." },
    brief: { title: "Business Brief", description: "A periodic recap of what happened and what needs attention." },
    whatChanged: { title: "What Changed?", description: "A running log of recent activity across the company." },
    fileRequests: { title: "File Requests", description: "Ask someone outside the company to send you files securely, without an account." },
    notes: { title: "Secure Notes", description: "Encrypted notes in your browser: text, rich text, Markdown, checklists and code, with history, tags and sharing." },
    complianceReadiness: { title: "Compliance Readiness", description: "Control status, evidence, the government profile, cryptography and encryption keys. Readiness only: never a certification." },
    gateway: { title: "Sovereign Gateway", description: "Network folders on your own servers, read through a gateway that connects out from your network. Your system's permissions decide who sees what." },
    portalRequests: { title: "Customer Requests", description: "Ask a customer for files, a form or an agreement in the portal, and follow their progress." },
    office: { title: "Microsoft 365 and Outlook", description: "Edit in Word, Excel and PowerPoint and send secure links from Outlook, without sending your files to Microsoft." },
    deviceProtection: { title: "Device Protection", description: "Backup, sync, local cleanup and device status for your computers, in one place." },
    infrastructure: { title: "Infrastructure", description: "Customer-owned bare-metal compute, block storage and networking -- clusters, nodes, VMs, volumes and networks you run yourself." },
    ransomware: { title: "Ransomware Signals", description: "Unusual file activity, automatic pauses, and rollback to earlier versions." },
    adminDashboard: { title: "Admin Dashboard", description: "What is happening across storage, sharing, devices, backups and security, and what you can still turn on. Nothing is estimated." },
    webhooks: { title: "Webhooks", description: "Signed events to your own systems, with retries, a dead-letter list and secret rotation." },
    governance: { title: "Governance", description: "Versioned policies, data protection rules, classification and metadata for your files." },
    shares: { title: "Shares", description: "Secure links and access you have given, with limits, an access log and instant revoke." },
    chat: { title: "Secure Chat", description: "End-to-end encrypted conversations, files and contacts for your organization." },
    meet: { title: "Inaya Meet", description: "Private video meetings with a lobby, moderator controls and ephemeral in-call chat." },
    security: { title: "Account Security", description: "Your own sign-in and multi-factor authentication settings." },
    browse: { title: BROWSE_SECTION_LABELS[browseSection], description: "Company → Department → Project → Document." },
    tasks: { title: "Tasks", description: "Track and assign work across departments and projects." },
    crm: { title: "CRM", description: "Customers, leads, deals, and the sales pipeline." },
    appointments: { title: "Appointments", description: "Your booking page, team calendars, reminders and Google/Outlook sync." },
    campaigns: { title: "Email Campaigns", description: "Newsletters, offers and follow-up emails to your CRM contacts, with approvals and open/click reports." },
    procurement: { title: "Procurement", description: "Purchase requests, purchase orders, and suppliers." },
    inventory: { title: "Inventory", description: "Products, stock levels, warehouses, and transfers." },
    finance: { title: "Finance", description: "Invoices, expenses, payments, and accounting." },
    hr: { title: "HR", description: "Employees, leave requests, and department administration." },
    sign: { title: "Inaya Sign", description: "Request and track signatures on company documents." },
    escrow: { title: "Milestone Escrow", description: "Milestone-based payment holds tied to purchase orders." },
    storageManager: { title: "DePIN Storage", description: "Decentralized storage capacity and policy for this company." },
    attestations: { title: "Attestations", description: "Cryptographic attestations for financial statements." },
    health: { title: "Health OS", description: "Clinical records and care workflows." },
    legal: { title: "Legal OS", description: "Matters, clients, and legal document workflows." },
    regulated: { title: "Regulated OS", description: "Compliance controls for regulated enterprises." },
    financial: { title: "Financial OS", description: "Fund, investor, and portfolio management." },
    government: { title: "Government OS", description: "Citizen records and case management." },
    education: { title: "Education OS", description: "Students, fees, attendance, exams and parent links, with student personal data encrypted." },
    growth: { title: "Customer Growth", description: "Customer 360, loyalty points and memberships, gift cards and store credit, offers, automatic emails and the growth assistant." },
    finPlan: { title: "Budgets, Assets & Close", description: "Budgets, cash forecast, assets and depreciation, several companies, tax dates and closing a month." },
    sourcing: { title: "Quotes & Contracts", description: "Ask suppliers for prices, compare them, keep contracts, and see where the money goes." },
    logistics: { title: "Shipping & Stock Planning", description: "Shipments, delivery trips, stock between branches, RFID, consignment and customs papers." },
    manufacturing: { title: "Manufacturing", description: "What to make and buy, the machine schedule, the shop floor, outside work and design changes." },
    qualitySafety: { title: "Quality & Safety", description: "Quality problems, corrective actions, control charts, measuring tools, food safety and ISO plans." },
    projectControl: { title: "Project Control", description: "Plans on a calendar, hours and costs, project invoices, profit, and who has time." },
    serviceContracts: { title: "Service Contracts & Social", description: "What you promised your customers, and their messages from Facebook and Instagram." },
    fleet: { title: "Maintenance, Fleet & Map", description: "Machines, sensors, vehicles and places on a map: what needs attention next." },
    talent: { title: "Hiring & Performance", description: "Open positions, candidates, goals, reviews, courses, benefits and the staff plan." },
    reportBuilder: { title: "Reports & Forms", description: "Build any report yourself, see predictions, make online forms, and send data to your warehouse." },
    privacyDesk: { title: "Privacy & Screening", description: "Privacy requests, consents, data breaches, and checking names against sanctions lists." },
    manageOrders: { title: "Manage Orders", description: "Work orders, repair orders, technician scheduling, purchase orders and cheques in one place." },
    inayaConnect: { title: "Inaya Connect", description: "Your WhatsApp Business number: shared inbox, business and customer assistants, and documents sent on WhatsApp." },
    pos: { title: "Point of Sale", description: "Sell at the counter: scan or search, discounts with approval, split payments, receipts and parked sales." },
    hospitality: { title: "Hospitality OS", description: "Reservations, tables, guests, menu, stock, shifts and daily checklists for restaurants, cafes and caterers." },
    resilience: { title: "Security & Resilience Controls", description: "Vendors, ICT assets, privileged access, and resilience policy." },
    securityReview: { title: "Security Score", description: "How well your company is protected, and what to do next." },
    resilienceTesting: { title: "Resilience Testing", description: "Disaster-recovery test results, RTO/RPO compliance, and test history." },
    integrations: { title: "Integrations", description: "Connect external identity, productivity, and financial systems." },
    powerBi: { title: "Microsoft Power BI", description: "Read-only Power BI reports on your Inaya data (Enterprise)." },
    inayaCode: { title: "Inaya Code", description: "Private code storage, encrypted on your own devices (Business and Enterprise)." },
    payrollTax: { title: "Payroll & Tax Providers", description: "Connect Employment Hero and HMRC VAT: sync, reconcile with your books, and file VAT with a second approval." },
    aiAssistants: { title: "AI Assistants", description: "Connect ChatGPT or Claude to your live Inaya data, under your permissions and approvals." },
    payroll: { title: "Payroll", description: "Monthly payroll with tax, contributions, loans, approval, payslips and bank files." },
    myPayslips: { title: "My payslips", description: "Your payslips: view, download, and how you receive them." },
    apiKeys: { title: "API Keys", description: "Programmatic access to this company's data." },
    storageControlPlane: { title: "Storage Control Plane", description: "Volumes, file shares, snapshots, and tag-driven backup policies over your organization's storage." },
    dataSources: { title: "Data Sources", description: "Connect legacy/relational data sources and expose them as live, permission-scoped virtual SQL tables." },
    nas: { title: "Sovereign NAS", description: "Real SMB/NFS network storage with RAID pools, snapshots and immutable protection, quotas, ACLs, backup and verified recovery, replication, ransomware response, evidence and What-If simulation." },
    documentAutomation: { title: "Document Automation", description: "Generate official, numbered, encrypted, verifiable documents from your Finance, CRM and Procurement records - with approval, secure delivery and a full evidence trail." },
    help: { title: "Help & Support", description: "Ask the Inaya team for help. We reply by email." },
    support: { title: "Customer Support", description: "Tickets, queues, SLAs, the knowledge base and the customer portal, with AI that assists and never decides alone." },
    workflows: { title: "Automations", description: "Build, schedule and audit workflows that combine your data, an AI Operations Manager, rules and notifications, with human approval for anything that changes a record and evidence for every run." },
    aiSecurity: { title: "AI Security", description: "What every AI request was allowed to see, what security checks ran, and why a request was blocked, redacted, or approved." },
    sqlConsole: { title: "SQL Console", description: "Run read-only SQL against your published virtual tables." },
    s3Compat: { title: "S3-Compatible Storage", description: "Consume this org's storage from AWS S3-compatible tools." },
    executive: { title: "Executive", description: "A leadership-level summary across every department." },
    dataRooms: { title: "Data Rooms", description: "Secure, time-limited document sharing with outside parties." },
    cloudBackup: { title: "Cloud Backup", description: "Recurring, incremental backups of your own cloud storage into Inaya, with health monitoring." },
    enterpriseHardening: { title: "Export & Migration", description: "Export company data and manage migration tooling." },
    approvals: { title: "Approvals", description: "Documents awaiting your review." },
    actionInbox: { title: "ERX", description: "Enterprise Resource Execution: what Inaya found in your records, what it proposes, and what came of it." },
    aiActions: { title: "AI Action Requests", description: "AI-proposed changes awaiting human approval." },
    evidence: { title: "Evidence", description: "Business Events connecting invoices, purchase orders, and AI decisions into one traceable, provable story." },
    whatIf: { title: "What-If Studio", description: "Model a business disruption using your organization's own real data — read-only, before anything real changes." },
    auditTrail: { title: "Audit Trail", description: "A cryptographically hash-chained, self-verifiable record of activity." },
    complianceEvidence: { title: "Compliance Evidence", description: "Downloadable evidence packages built from this company's own existing storage protection and audit records." },
    trustRelationships: { title: "Cross-Org Trust", description: "Trust relationships with other Inaya organizations." },
    activity: { title: "Activity", description: "The org-wide activity feed." },
    ai: { title: "AI Assistant", description: "Ask about this company's real data, grounded and permission-scoped." },
    billing: { title: "Billing", description: "Plan, usage, and payment details." },
    settings: { title: "Settings", description: "Company type, AI features, team, and departments." },
    apps: { title: "All apps", description: "Everything in your workspace. Pin the ones you use to keep them in the sidebar." },
    appearance: { title: "Appearance", description: "Choose Simple view, ERP mode or the standard layout. Only changes it for you." },
    moduleOverview: { title: `${(activeSection || "Module").replace(/^./, (c) => c.toUpperCase())} overview`, description: "Key figures, what needs attention and the latest records." },
  };

  // A screen switched its own section (ERP mode): keep the task panel and URL in step, without a new history entry.
  const reportSection = useCallback((section) => {
    setActiveSection(section);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("section", section);
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    } catch { /* URL sync is a convenience */ }
  }, []);
  const consumeRequest = useCallback((id) => setErpRequest((r) => (r && r.id === id ? null : r)), []);
  // "What next" buttons inside a screen: open another screen, and only offer one this person has.
  const goRef = useRef(null); goRef.current = navigate;
  const go = useCallback((view, target) => goRef.current(view, target), []);
  const openable = navItems.filter((item) => isNavItemVisible(item, { canManage, membership, vertical: orgVertical })).map((i) => i.key).join(" ");
  const canOpen = useCallback((view) => openable.split(" ").includes(view) && (view !== "pos" || posReady === true), [openable, posReady]);
  const erpNav = useMemo(() => ({
    erp: erp.active, simple, section: activeSection, record: activeRecord, find: activeFind, request: erpRequest, consumeRequest, reportSection, registerSections: setErpSections, go, canOpen,
  }), [erp.active, simple, activeSection, activeRecord, activeFind, erpRequest, consumeRequest, reportSection, go, canOpen]);

  // What a company with a restricted license sees instead of the modules (Help & Support stays reachable).
  const restrictedContent = (
    <ErpNavContext.Provider value={erpNav}>
      <OfflineBanner />
      <WorkWaiting orgId={orgId} />
      {activeView === "help" ? <HelpSupportView orgId={orgId} /> : <RestrictedWorkspace orgId={orgId} status={licenseStatus} orgName={membership.orgName} onHelp={() => navigate("help")} billing={canManage ? <BillingView orgId={orgId} canManage={canManage} /> : null} />}
    </ErpNavContext.Provider>
  );
  // Every screen, shared by both layouts: ERP mode frames exactly the same components.
  const pageContent = (
    <BrandContext.Provider value={brandEff}><ErpNavContext.Provider value={erpNav}><RecordSpotlight />
      <OfflineBanner />
      <WorkWaiting orgId={orgId} />
      <StepUpPrompt />
      <LicenseBanner orgId={orgId} status={licenseStatus} onOpenBilling={() => navigate("billing")} />
      {membership.mfaDuty && <MfaDutyBanner from={membership.mfaDuty.from} onOpen={() => navigate("security")} />}
      {membership.erx && !["actionInbox", "apps", "moduleOverview"].includes(activeView) && <ModuleActions key={activeView === "browse" ? browseSection : activeView} orgId={orgId} module={activeView === "browse" ? browseSection : activeView} onNavigate={navigate} />}
      {activeView === "osHome" && (erp.active ? (
        <ErpHomeView
          orgId={orgId}
          orgName={membership.orgName}
          canManage={canManage}
          desktop={erp.desktop}
          visibleKeys={navItems.filter((item) => isNavItemVisible(item, { canManage, membership, vertical: orgVertical })).map((i) => i.key)}
          onNavigate={navigate}
        />
      ) : simple ? (
        <SimpleHomeView onNavigate={navigate} visibleKeys={navItems.filter((item) => isNavItemVisible(item, { canManage, membership, vertical: orgVertical })).map((i) => i.key)} useCase={useCase} posReady={posReady} erx={!!membership.erx} />
      ) : <OsHomeView onNavigate={navigate} />)}
      {activeView === "moduleOverview" && <ErpModuleOverview orgId={orgId} moduleId={activeSection} onNavigate={navigate} />}
      {activeView === "apps" && (
        <AppLauncherView
          items={navItems.filter((item) => isNavItemVisible(item, { canManage, membership, vertical: orgVertical }))}
          describe={(key) => EXTRA_DESCRIPTIONS[key] || VIEW_TITLES[key]?.description || ""}
          pins={pins}
          onTogglePin={togglePin}
          onOpen={navigate}
          simple={simple}
        />
      )}
      {activeView === "insights" && <InsightsView orgId={orgId} canManage={canManage} onNavigate={navigate} />}
      {activeView === "brief" && <BriefView orgId={orgId} />}
      {activeView === "whatChanged" && <ActivityCenterView baseUrl={`/api/orgs/activity-center?orgId=${orgId}`} />}
      {activeView === "security" && <div className="space-y-8"><PasskeySettings /><MfaSettings onChange={onSessionChanged} /><SignIns orgId={orgId} />{canManage && <CompanyMfa orgId={orgId} />}</div>}
      {activeView === "browse" && (
        <OrgWorkspace
          key={`${browseTarget?.deptId || ""}:${browseTarget?.projectId || ""}`}
          orgId={orgId}
          departmentIds={departmentIds}
          canManage={canManage}
          initialDeptId={browseTarget?.deptId || null}
          initialProjectId={browseTarget?.projectId || null}
        />
      )}
      {activeView === "chat" && <ChatView orgId={orgId} email={email} canManage={canManage} />}
      {activeView === "meet" && <MeetView orgId={orgId} email={email} />}
      {activeView === "notes" && <NotesView orgId={orgId} email={email} />}
      {activeView === "adminDashboard" && <AdminDashboardView orgId={orgId} onNavigate={navigate} />}
      {activeView === "webhooks" && <WebhooksView orgId={orgId} canManage={canManage || hasAdminRole(membership, "integrationAdmin")} />}
      {activeView === "governance" && <GovernanceView orgId={orgId} canManage={canManage || hasAdminRole(membership, ["dataGovernanceAdmin", "securityAdmin"], { read: true })} />}
      {activeView === "complianceReadiness" && <BetaGate orgId={orgId} flag="FEATURE_COMPLIANCE_READINESS" title="Compliance readiness" canManage={canManage} onSettings={() => navigate("settings")}><ComplianceReadinessView orgId={orgId} canManage={canManage || hasAdminRole(membership, "complianceAdmin")} isOwner={membership?.role === "owner"} /></BetaGate>}
      {activeView === "gateway" && <BetaGate orgId={orgId} flag="FEATURE_SOVEREIGN_GATEWAY" title="Sovereign Gateway" canManage={canManage} onSettings={() => navigate("settings")}><GatewayView orgId={orgId} canManage={canManage || hasAdminRole(membership, ["integrationAdmin", "storageAdmin", "securityAdmin"], { read: true })} canChangeMode={canManage} /></BetaGate>}
      {activeView === "portalRequests" && <PortalRequestsView orgId={orgId} canManage={canManage || hasAdminRole(membership, "helpdeskAdmin", { read: true }) || membership?.supportRole === "agent" || membership?.supportRole === "manager"} />}
      {activeView === "office" && <OfficeIntegrationView orgId={orgId} canSeeAll={canManage} />}
      {activeView === "infrastructure" && (
        <BetaGate orgId={orgId} flag="FEATURE_INFRASTRUCTURE" title="Infrastructure" canManage={canManage} onSettings={() => navigate("settings")}><InfrastructureView orgId={orgId} canManage={canManage || membership?.infrastructureRole === "manager"} /></BetaGate>
      )}
      {activeView === "deviceProtection" && (
        <DeviceProtectionView
          orgId={orgId}
          canManage={canManage}
          deviceAdmin={canManage || hasAdminRole(membership, "deviceAdmin", { read: true })}
          storageAdmin={canManage || hasAdminRole(membership, "storageAdmin", { read: true })}
        />
      )}
      {activeView === "ransomware" && <RansomwareView orgId={orgId} canManage={canManage || hasAdminRole(membership, "securityAdmin", { read: true })} />}
      <DeviceCheckIn orgId={orgId} />
      {activeView === "shares" && <SharesView orgId={orgId} canManage={canManage} />}
      {activeView === "fileRequests" && <FileRequestsView orgId={orgId} canManage={canManage} />}
      {activeView === "tasks" && <TasksView orgId={orgId} canManage={canManage} email={email} />}
      {activeView === "crm" && <CRMView orgId={orgId} canManage={canManage} email={email} />}
      {activeView === "appointments" && <AppointmentsView orgId={orgId} canManage={canManage} email={email} />}
      {activeView === "campaigns" && <CampaignsView orgId={orgId} canManage={canManage} email={email} />}
      {activeView === "procurement" && <ProcurementView orgId={orgId} canManage={canManage} />}
      {activeView === "inventory" && <InventoryView orgId={orgId} />}
      {activeView === "pos" && <PosView orgId={orgId} />}
      {activeView === "growth" && <GrowthView orgId={orgId} />}
      {activeView === "online" && <OnlineStoreView orgId={orgId} />}
      {activeView === "workforce" && <WorkforceView orgId={orgId} />}
      {activeView === "manageOrders" && <ManageOrdersView orgId={orgId} />}
      {ERP_SCREENS.has(activeView) && <SuiteView key={activeView} orgId={orgId} view={activeView} />}
      {activeView === "inayaConnect" && <ConnectView orgId={orgId} />}
      {activeView === "ideas" && <IdeasView orgId={orgId} />}
      {activeView === "finance" && <FinanceView orgId={orgId} email={email} />}
      {activeView === "hr" && <HRView orgId={orgId} email={email} />}
      {activeView === "sign" && <SignView orgId={orgId} email={email} />}
      {activeView === "escrow" && <EscrowView orgId={orgId} />}
      {activeView === "storageManager" && <StorageManagerView orgId={orgId} />}
      {activeView === "attestations" && <AttestationsView orgId={orgId} />}
      {/* SQA 17 Nov 2026: industry modules are hidden from the menu for other business types, but a direct link
          used to open a half-working page (error line, stuck "Loading…", live "+ New" button). Show one clear notice instead. */}
      {industryBlocked && (
        <EmptyState icon="🏷️" title={`${activeNavItem?.label || "This module"} is for a different business type`} description={canManage ? "Change your business type under Settings to use it." : "An owner or admin can change the business type under Settings."} ctaLabel={canManage ? "Open Settings" : undefined} onCta={canManage ? () => navigate("settings") : undefined} />
      )}
      {activeView === "health" && industryOpen && <HealthView orgId={orgId} canManage={canManage} email={email} />}
      {activeView === "legal" && industryOpen && <LegalView orgId={orgId} canManage={canManage} email={email} />}
      {activeView === "regulated" && industryOpen && <RegulatedView orgId={orgId} canManage={canManage} email={email} />}
      {activeView === "government" && industryOpen && <GovernmentView orgId={orgId} canManage={canManage} email={email} />}
      {activeView === "education" && industryOpen && <EducationView orgId={orgId} canManage={canManage} email={email} />}
      {activeView === "hospitality" && industryOpen && <HospitalityView orgId={orgId} canManage={canManage} email={email} />}
      {activeView === "financial" && industryOpen && <FinancialView orgId={orgId} canManage={canManage} email={email} vertical={orgVertical} />}
      {activeView === "resilience" && <SecurityResilienceView orgId={orgId} email={email} />}
      {activeView === "securityReview" && canManage && <SecurityReview orgId={orgId} onNavigate={navigate} />}
      {activeView === "resilienceTesting" && <ResilienceView orgId={orgId} />}
      {activeView === "integrations" && <IntegrationsView orgId={orgId} email={email} />}
      {activeView === "powerBi" && <PowerBiView orgId={orgId} />}
      {activeView === "inayaCode" && <InayaCodeView orgId={orgId} canManage={canManage} record={activeRecord} />}
      {activeView === "aiAssistants" && <AiAssistantsView orgId={orgId} />}
      {activeView === "payrollTax" && <PayrollTaxView orgId={orgId} />}
      {activeView === "payroll" && <PayrollView orgId={orgId} />}
      {activeView === "myPayslips" && <MyPayslipsView orgId={orgId} />}
      {activeView === "apiKeys" && <ApiKeysView orgId={orgId} />}
      {activeView === "storageControlPlane" && <StorageControlPlaneView orgId={orgId} />}
      {activeView === "dataSources" && <DataSourcesView orgId={orgId} />}
      {activeView === "nas" && <NasManagementView orgId={orgId} />}
      {activeView === "documentAutomation" && <DocumentAutomationView orgId={orgId} canManage={canManage} />}
      {activeView === "aiSecurity" && <AiSecurityView orgId={orgId} />}
      {activeView === "workflows" && <WorkflowsView orgId={orgId} canManage={canManage} />}
      {activeView === "support" && <SupportView orgId={orgId} canManage={canManage} />}
      {activeView === "help" && <HelpSupportView orgId={orgId} />}
      {activeView === "docIntelligence" && <DocIntelligenceView orgId={orgId} canManage={canManage} />}
      {activeView === "databases" && canManage && <DatabasesView orgId={orgId} />}
      {activeView === "mlStudio" && canManage && <MlStudioView orgId={orgId} />}
      {activeView === "identity" && <IdentityView orgId={orgId} canManage={canManage} />}
      {activeView === "bookkeeper" && <BookkeeperView orgId={orgId} canManage={canManage} canAdmin={canManage} hasFinance={canManage || !!(membership?.financeRole)} />}
      {activeView === "sqlConsole" && <SqlConsoleView orgId={orgId} />}
      {activeView === "s3Compat" && <S3CompatView orgId={orgId} />}
      {activeView === "executive" && <ExecutiveDashboardView orgId={orgId} email={email} />}
      {activeView === "dataRooms" && <DataRoomsView orgId={orgId} email={email} />}
      {activeView === "cloudBackup" && canManage && <CloudBackupSchedulerView orgId={orgId} />}
      {activeView === "enterpriseHardening" && <EnterpriseHardeningView orgId={orgId} email={email} />}
      {activeView === "approvals" && canManage && (
        <div className="space-y-4">
          <ApprovalsView orgId={orgId} onNavigate={navigate} />
          <PendingGeneratedDocuments orgId={orgId} onNavigate={navigate} />
        </div>
      )}
      {activeView === "aiActions" && <AIActionRequestsView orgId={orgId} />}
      {activeView === "actionInbox" && membership.erx && <ActionInboxView orgId={orgId} onNavigate={navigate} record={activeRecord} demo={!!membership.demoPresenter} />}
      {activeView === "evidence" && <BusinessEventsView orgId={orgId} />}
      {activeView === "whatIf" && <WhatIfStudioView orgId={orgId} />}
      {activeView === "auditTrail" && canManage && <AuditTrailView orgId={orgId} />}
      {activeView === "complianceEvidence" && canManage && <ComplianceEvidenceView orgId={orgId} />}
      {activeView === "trustRelationships" && canManage && <TrustRelationshipsView orgId={orgId} />}
      {activeView === "activity" && <ActivityView orgId={orgId} />}
      {activeView === "ai" && (
        <AIAssistantView orgId={orgId} currentView={activeView} guidedTask={guidedTask} onGuidedTaskChange={setGuidedTask} voiceEnabled={!!orgAiPolicy?.voiceEnabled} />
      )}
      {activeView === "billing" && canManage && <div className="space-y-6"><LicenseCard orgId={orgId} /><BillingView orgId={orgId} canManage={canManage} /></div>}
      {activeView === "appearance" && <AppearancePanel simple={!!navPrefs?.simple} onChooseLayout={chooseLayout} />}
      {activeView === "studio" && canManage && <CustomizationStudio orgId={orgId} onNavigate={navigate} onPublished={() => setBrandReload((x) => x + 1)} />}
      {activeView === "switchover" && canManage && <SwitchToInayaView key={`sw-${orgId}`} orgId={orgId} />}
      {activeView === "dataImport" && canManage && <div className="space-y-6"><SetupChecklist key={`sc-${orgId}`} orgId={orgId} onNavigate={navigate} /><DataImportView orgId={orgId} /></div>}
      {activeView === "settings" && canManage && (
        <div className="space-y-6">
          <SetupChecklist key={`sc-${orgId}`} orgId={orgId} onNavigate={navigate} />
          <div className="bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div><p className="font-bold">Customization Studio</p><p className="text-[13px] text-[var(--inaya-text-muted)]">Your logo, colours, words and menu for the whole company.</p></div>
            <button className="px-3 py-2 rounded-lg text-[13px] font-bold bg-[var(--inaya-accent,#00f2fe)] text-[var(--inaya-on-accent,#000)]" onClick={() => navigate("studio")}>Open Customization Studio</button>
          </div>
          <AppearancePanel simple={!!navPrefs?.simple} onChooseLayout={chooseLayout} />
          <CompanyNameSettings key={orgId} orgId={orgId} currentName={membership.orgName} onRenamed={onSessionChanged} />
          <OrgVerticalSettings orgId={orgId} vertical={orgVertical} onChanged={setOrgVertical} />
          <BetaFeaturesPanel orgId={orgId} canManage={canManage} />
          <AdminRolesPanel orgId={orgId} canManage={canManage} />
          <BrandingPanel orgId={orgId} canManage={canManage} />
          <SsoPanel orgId={orgId} canManage={canManage} />
          <NotificationPrefsPanel orgId={orgId} />
          {(canManage || hasAdminRole(membership, ["storageAdmin", "securityAdmin"], { read: true })) && <ReplicationPanel orgId={orgId} canManage={canManage || hasAdminRole(membership, "storageAdmin")} />}
          <VoiceAiSettings orgId={orgId} aiPolicy={orgAiPolicy} onChanged={setOrgAiPolicy} />
          <TeamView orgId={orgId} email={email} />
        </div>
      )}
    </ErpNavContext.Provider></BrandContext.Provider>
  );

  // A bad or stale ?view= link falls back to OS Home instead of a blank page.
  if (!VIEW_TITLES[activeView] && !NAV_ITEMS.some((i) => i.key === activeView)) {
    queueMicrotask(() => setActiveView("osHome"));
  }

  // Floating helpers shown over either layout.
  const overlays = (
    <>
      {brandEff && brandCss(brandEff) && <style data-inaya-brand="">{brandCss(brandEff)}</style>}
      <InstallAppHint />
      <AppUpdateNotice />
      {/* Hidden on the dedicated AI Assistant tab itself -- showing the
          floating bubble/panel on top of that full page would be redundant. */}
      {/* Also hidden behind the first question, where it covered Continue on a phone, and on the Simple Home, which has its own question box. */}
      {activeView !== "ai" && navPrefs?.welcomed && !(simple && activeView === "osHome") && (
        <AIWidget orgId={orgId} currentView={activeView} guidedTask={guidedTask} onGuidedTaskChange={setGuidedTask} voiceEnabled={!!orgAiPolicy?.voiceEnabled} autoOpen={assistantMayOpen({ erp: erp.active, view: activeView, demoPresenter: !!membership.demoPresenter })} />
      )}
      <GuideHintBubble
        orgId={orgId}
        stuckView={stuckView}
        onDismiss={dismissGuideHint}
        onStartGuidedTask={startGuidedTaskFromHint}
        orgVoiceEnabled={!!orgAiPolicy?.voiceEnabled}
      />
      {!navPrefs?.welcomed && !outsider && (
        <WelcomeView
          onChoose={(useCaseId) => { saveNavPrefs({ pins: defaultPins(useCaseId), useCase: useCaseId, welcomed: true, simple: true }); if (erp.active) erp.update({ layout: "standard" }); }}
          onFull={() => saveNavPrefs({ pins, useCase: null, welcomed: true })}
        />
      )}
    </>
  );

  if (erp.active) {
    return (
      <>
        {overlays}
        <ErpShell
          brand={brandEff}
          orgId={orgId}
          orgName={membership.orgName}
          email={email}
          role={role}
          canManage={canManage}
          orgs={orgs}
          selectedOrgId={selectedOrgId}
          onSwitchOrg={onSwitchOrg}
          onLogout={onLogout}
          activeView={activeView}
          browseSection={browseSection}
          section={activeSection}
          screenSections={erpSections}
          onNavigate={navigate}
          visibleItems={navItems.filter((item) => isNavItemVisible(item, { canManage, membership, vertical: orgVertical }))}
          navLoading={!verticalLoaded}
          pins={pins}
          onTogglePin={togglePin}
          title={VIEW_TITLES[activeView]?.title}
          description={VIEW_TITLES[activeView]?.description}
          prefs={erp.prefs}
          onUpdatePrefs={erp.update}
          onChooseLayout={chooseLayout}
          desktop={erp.desktop}
          search={<CommandPalette searchUrl={`/api/orgs/search?orgId=${membership.orgId}`} onSelect={(r) => navigate(r.view)} localSearch={searchLiveChat} />}
          notifications={<NotificationsBell scope="org" orgId={membership.orgId} email={email} />}
        >
          {licenseRestricted ? restrictedContent : pageContent}
        </ErpShell>
      </>
    );
  }

  return (
    <div data-simple={simple ? "" : undefined} className="bw flex min-h-screen bg-[var(--inaya-bg)] text-[var(--inaya-text-primary)] relative z-0">
      <GlobeBackground variant="subtle" />
      <div className="pointer-events-none fixed top-0 right-0 w-[36rem] h-[36rem] rounded-full bg-gradient-to-br from-[#00f2fe]/5 via-violet-500/5 to-transparent blur-3xl -z-10" aria-hidden="true" />
      {overlays}
      <Sidebar
        orgName={membership.orgName}
        role={role}
        activeView={activeView}
        onNavigate={navigate}
        canManage={canManage}
        vertical={orgVertical}
        navLoading={!verticalLoaded}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        pins={pins}
        membership={membership}
        items={navItems}
        brand={brandEff?.brand || null}
        simple={simple}
        useCase={useCase}
        hide={posReady ? [] : ["pos"]}
        onToggleSimple={toggleSimple}
      />

      <div className="flex-1 min-w-0">
        <header className="sticky top-0 z-30 bg-[var(--inaya-bg)]/90 backdrop-blur border-b border-[var(--inaya-border)] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button onClick={() => setMobileNavOpen(true)} aria-label="Open menu" aria-expanded={mobileNavOpen} className="lg:hidden text-[var(--inaya-text-primary)] min-w-[44px] min-h-[44px] -ml-2 inline-flex items-center justify-center rounded-lg">
              <Icon path={<path d="M4 6h16M4 12h16M4 18h16" />} />
            </button>
            <div className="min-w-0">
              <nav aria-label="Breadcrumb" className={simple ? "hidden" : "hidden sm:block"}>
                <ol className="flex items-center gap-1 text-[11px] text-[var(--inaya-text-muted)]">
                  {breadcrumbs(activeView, { titles: VIEW_TITLES, browseSection }).map((c, i, all) => (
                    <li key={i} className="flex items-center gap-1 min-w-0">
                      {i > 0 && <span aria-hidden="true">›</span>}
                      {c.view && i < all.length - 1
                        ? <button onClick={() => navigate(c.view)} className="hover:text-[var(--inaya-text-primary)] truncate">{c.label}</button>
                        : <span className="truncate" aria-current={i === all.length - 1 ? "page" : undefined}>{c.label}</span>}
                    </li>
                  ))}
                </ol>
              </nav>
              <h1 className="text-lg font-extrabold text-[var(--inaya-text-primary)] tracking-tight truncate">{(simple && SIMPLE_TITLES[activeView]?.[0]) || VIEW_TITLES[activeView]?.title}</h1>
              <p className="text-[var(--inaya-text-muted)] text-[13px] truncate" title={email}>{simple && activeView === "osHome" ? membership.orgName : (simple && SIMPLE_TITLES[activeView]?.[1]) || VIEW_TITLES[activeView]?.description}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <CommandPalette searchUrl={`/api/orgs/search?orgId=${membership.orgId}`} onSelect={(r) => navigate(r.view)} localSearch={searchLiveChat} />
            <NotificationsBell scope="org" orgId={membership.orgId} email={email} />
            {!simple && <ThemeSwitcher />}
            <button
              type="button"
              onClick={() => setSupportOpen(true)}
              className="text-[12px] font-bold uppercase text-[var(--inaya-accent)] hover:brightness-110 px-2 py-2"
              title="Get help from the support assistant"
            >
              ? Help
            </button>
            {!simple && (<><a
              href="/docs/inaya-business-os-user-guide.pdf"
              download
              className="hidden sm:inline-block text-[12px] font-bold uppercase text-[var(--inaya-text-muted)] hover:text-slate-300 px-2 py-2"
              title="Download the user guide (PDF)"
            >
              ↓ Guide
            </a>
            {erp.wide && (
              <button
                type="button"
                onClick={() => erp.update({ layout: "erp" })}
                className="hidden lg:inline-block text-[12px] font-bold uppercase text-[var(--inaya-text-muted)] hover:text-slate-300 px-2 py-2"
                title="Switch to ERP mode: module tiles and a task panel, like a classic desktop ERP"
              >
                ▦ ERP mode
              </button>
            )}
            {/* Pointless inside the desktop app itself. */}
            {!erp.desktop && (
              <a
                href="/business/download"
                className="hidden sm:inline-block text-[12px] font-bold uppercase text-[var(--inaya-text-muted)] hover:text-slate-300 px-2 py-2"
                title="Get Inaya Business OS desktop app"
              >
                🖥️ Desktop App
              </a>
            )}
            <a
              href="/"
              className="hidden sm:inline-block text-[12px] font-bold uppercase text-[var(--inaya-text-muted)] hover:text-slate-300 px-2 py-2"
              title="Back to the Inaya Network dApp"
            >
              ← dApp
            </a></>)}
            {orgs.length > 1 && (
              <select
                value={selectedOrgId || ""}
                onChange={(e) => onSwitchOrg(e.target.value)}
                className="bg-black/45 border border-[var(--inaya-overlay-15)] rounded-lg px-2.5 py-2 text-xs text-[var(--inaya-text-primary)]"
              >
                {orgs.map((o) => (
                  <option key={o.orgId} value={o.orgId}>{o.orgName}</option>
                ))}
              </select>
            )}
            <button onClick={onLogout} className="text-[12px] font-bold uppercase bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] px-3 py-2 rounded-lg text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)]">
              Sign out
            </button>
          </div>
        </header>

        <main className="p-5 md:p-8 max-w-6xl">
          {licenseRestricted ? restrictedContent : pageContent}
        </main>
      </div>
      <SupportAgentPanel orgId={selectedOrgId} open={supportOpen} onClose={() => setSupportOpen(false)} />
    </div>
  );
}

// ============================================================
// DASHBOARD — overview cards + recent departments/projects/documents.
// ============================================================
const STATUS_STYLES = {
  DRAFT: "bg-[var(--inaya-overlay-5)] text-[var(--inaya-text-muted)] border-[var(--inaya-overlay-10)]",
  PENDING: "bg-amber-400/10 text-amber-400 border-amber-400/30",
  UNDER_REVIEW: "bg-[#00f2fe]/10 text-[#00f2fe] border-[#00f2fe]/30",
  APPROVED: "bg-emerald-400/10 text-emerald-400 border-emerald-400/30",
  REJECTED: "bg-red-400/10 text-red-400 border-red-400/30",
  ARCHIVED: "bg-violet-400/10 text-violet-300 border-violet-400/30",
};

// StatCard/DashboardCard/DashboardView removed -- the former separate
// "Dashboard" screen was a redundant second home screen (see
// BUSINESS_WORKSPACE_UX_AUDIT.md #3.2); its real, useful content (desktop
// promo, recent departments/projects/documents) was merged into
// OsHomeView.js, which is now the Workspace's single home screen.
// STATUS_STYLES above is kept -- ApprovalsView and OrgWorkspace still use it.

// ============================================================
// APPROVALS — pending/under-review documents this manager can act on.
// ============================================================
// Document Automation SOW section 30/32 -- generated documents waiting for a
// human to approve the exact version. Only lists what this member may see;
// the decision itself is made in the Document Automation view.
function PendingGeneratedDocuments({ orgId, onNavigate }) {
  const [docs, setDocs] = useState(null);
  useEffect(() => {
    api(`/api/orgs/documents-automation/documents?orgId=${orgId}&status=PENDING_APPROVAL&limit=25`).then((r) => setDocs(r.documents)).catch(() => setDocs([]));
  }, [orgId]);
  if (!docs || docs.length === 0) return null;
  return (
    <div className="bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-5)] rounded-2xl p-5">
      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--inaya-text-muted)] mb-3">Generated documents awaiting approval</h3>
      <div className="space-y-2">
        {docs.map((d) => (
          <button key={d.id} onClick={() => { window.history.replaceState(null, "", `/business?view=documentAutomation&doc=${d.id}`); onNavigate("documentAutomation"); }} className="w-full flex items-center justify-between gap-3 bg-black/20 border border-[var(--inaya-overlay-5)] rounded-lg p-3 text-left">
            <span className="min-w-0"><span className="block text-[var(--inaya-text-primary)] text-sm truncate">{d.documentNumber} · v{d.documentVersion}</span><span className="block text-[var(--inaya-text-muted)] text-[12px] font-mono">{d.documentType.replace("_", " ")} · {d.counterpartyName || "—"} · {d.currency} {d.grandTotal}</span></span>
            <span className="text-[11px] font-bold uppercase px-2 py-0.5 rounded-full border border-amber-400/30 text-amber-400 bg-amber-400/10 shrink-0">Review</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function ApprovalsView({ orgId, onNavigate }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [acting, setActing] = useState("");
  const [selected, setSelected] = useState(new Set());
  const [bulkApproving, setBulkApproving] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await api(`/api/orgs/dashboard?orgId=${orgId}`);
      setData(result.pendingApprovals);
    } catch (err) {
      setError(err.message);
    }
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  async function handleAction(docId, action) {
    setActing(docId + action);
    setError("");
    try {
      await api(`/api/orgs/documents/${docId}/transition`, { method: "POST", body: JSON.stringify({ orgId, action }) });
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setActing("");
    }
  }

  function toggleSelected(docId) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) next.delete(docId);
      else next.add(docId);
      return next;
    });
  }

  async function handleApproveSelected() {
    setBulkApproving(true);
    setError("");
    try {
      for (const docId of selected) {
        await api(`/api/orgs/documents/${docId}/transition`, { method: "POST", body: JSON.stringify({ orgId, action: "approve" }) });
      }
      setSelected(new Set());
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBulkApproving(false);
    }
  }

  if (error) return <p className="text-red-400 text-xs">{error}</p>;
  if (!data) return <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p>;

  const selectableIds = data.filter((d) => d.status === "UNDER_REVIEW").map((d) => d.id);

  return (
    <div className="bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-5)] rounded-2xl p-5">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--inaya-text-muted)]">Documents awaiting your review</h3>
        {selected.size > 0 && (
          <button
            onClick={handleApproveSelected}
            disabled={bulkApproving}
            className="text-[11px] font-bold uppercase px-3 py-1.5 rounded-md bg-emerald-400/10 text-emerald-400 border border-emerald-400/30 disabled:opacity-40"
          >
            {bulkApproving ? "Approving…" : `Approve selected (${selected.size})`}
          </button>
        )}
      </div>
      {data.length === 0 ? (
        <EmptyState compact icon="✅" description="Nothing needs your attention right now — you're all caught up." />
      ) : (
        <div className="space-y-2">
          {data.map((d) => (
            <div key={d.id} className="flex items-center justify-between gap-3 bg-black/20 border border-[var(--inaya-overlay-5)] rounded-lg p-3">
              <div className="flex items-center gap-2 min-w-0">
                {d.status === "UNDER_REVIEW" && (
                  <input type="checkbox" checked={selected.has(d.id)} onChange={() => toggleSelected(d.id)} className="shrink-0" />
                )}
                <button onClick={() => onNavigate("documents", { deptId: d.departmentId, projectId: d.projectId })} className="min-w-0 text-left">
                  <p className="text-[var(--inaya-text-primary)] text-sm truncate">{d.filename}</p>
                  <p className="text-[var(--inaya-text-muted)] text-[12px] font-mono">{d.departmentName} · {d.projectName}</p>
                </button>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className={`text-[11px] font-bold uppercase px-2 py-0.5 rounded-full border ${STATUS_STYLES[d.status]}`}>{d.status.replace("_", " ")}</span>
                {d.status === "PENDING" && (
                  <button
                    onClick={() => handleAction(d.id, "startReview")}
                    disabled={!!acting}
                    className="text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-[#00f2fe]/10 text-[#00f2fe] border border-[#00f2fe]/30 disabled:opacity-40"
                  >
                    {acting === d.id + "startReview" ? "…" : "Start review"}
                  </button>
                )}
                {d.status === "UNDER_REVIEW" && (
                  <>
                    <button
                      onClick={() => handleAction(d.id, "approve")}
                      disabled={!!acting}
                      className="text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-emerald-400/10 text-emerald-400 border border-emerald-400/30 disabled:opacity-40"
                    >
                      {acting === d.id + "approve" ? "…" : "Approve"}
                    </button>
                    <ConfirmButton
                      onConfirm={() => handleAction(d.id, "reject")}
                      disabled={!!acting}
                      className="text-[11px] font-bold uppercase px-2.5 py-1.5 rounded-md bg-red-400/10 text-red-400 border border-red-400/30 disabled:opacity-40"
                    >
                      {acting === d.id + "reject" ? "…" : "Reject"}
                    </ConfirmButton>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {error && <p className="text-red-400 text-xs mt-3">{error}</p>}
    </div>
  );
}

// ============================================================
// ACTIVITY — org-wide feed across every document the caller can see.
// ============================================================
const ACTIVITY_FEED_CAP = 100;

function ActivityView({ orgId }) {
  const [activity, setActivity] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/api/orgs/activity?orgId=${orgId}`)
      .then((data) => setActivity(data.activity))
      .catch((err) => setError(err.message));
  }, [orgId]);

  if (error) return <p className="text-red-400 text-xs">{error}</p>;
  if (!activity) return <p className="text-[var(--inaya-text-muted)] font-mono text-sm">Loading…</p>;

  const capped = activity.slice(0, ACTIVITY_FEED_CAP);

  return (
    <div className="bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-5)] rounded-2xl p-5">
      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--inaya-text-muted)] mb-4">Recent activity</h3>
      {activity.length === 0 ? (
        <EmptyState compact icon="📜" description="No activity recorded yet — actions on documents in this org will show up here." />
      ) : (
        <div className="space-y-2.5">
          {activity.length > ACTIVITY_FEED_CAP && <p className="text-[11px] font-mono text-[#8a96ab]">Showing latest {ACTIVITY_FEED_CAP} of {activity.length}.</p>}
          {capped.map((e) => (
            <div key={e.eventId} className="text-xs border-b border-[var(--inaya-overlay-5)] pb-2.5 last:border-0 last:pb-0">
              <span className="text-[var(--inaya-text-primary)] font-bold">{e.filename}</span>
              <span className="text-[var(--inaya-text-muted)]"> · {e.action}</span>
              {e.previousState && <span className="text-[var(--inaya-text-muted)] font-mono"> · {e.previousState} → {e.newState}</span>}
              <div className="text-[12px] font-mono text-[#8a96ab] mt-0.5">
                {e.actorId} · {new Date(e.timestamp).toLocaleString()}
                {e.metadata?.note && <span className="italic"> — "{e.metadata.note}"</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================
// AI ASSISTANT — natural-language questions over this org's departments/
// projects/documents/activity. Every answer comes from
// POST /api/ai/business-chat, which runs Gemini function-calling against
// tools that are themselves permission-scoped server-side
// (lib/ai-business-tools.js) — this component has no say in what the
// assistant can see, it only renders the conversation.
// ============================================================
const AI_SUGGESTIONS = [
  "Which documents are waiting for approval?",
  "Show me the latest rejected documents.",
  "Which projects currently have pending documents?",
  "Show me our recently approved documents.",
];

function AIAssistantView({ orgId, currentView, guidedTask, onGuidedTaskChange, voiceEnabled = false }) {
  const [messages, setMessages] = useState([
    { role: "assistant", content: "Hi — ask me about your company's departments, projects, documents, or recent activity, or tell me a task you want to do and I'll walk you through it step by step." },
  ]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  // Inaya AI Voice Assistant SOW -- voiceEnabled comes from the parent's
  // orgAiPolicy state (see AIWidget.js's identical fix for why this isn't
  // fetched independently here anymore), never trusted as the real
  // authorization boundary either way.

  async function send(text) {
    const trimmed = (text ?? input).trim();
    if (!trimmed || sending) return;
    const nextMessages = [...messages, { role: "user", content: trimmed }];
    setMessages(nextMessages);
    setInput("");
    setSending(true);
    setError("");
    try {
      const data = await api("/api/ai/business-chat", { method: "POST", body: JSON.stringify({ orgId, messages: nextMessages, currentView }) });
      setMessages((prev) => [...prev, { role: "assistant", content: data.reply }]);
      // A guided-task tool call (start/advance/pause/cancel) may have
      // changed state server-side without the client's own step-complete
      // endpoint being involved -- re-check so the panel stays in sync
      // with whatever the model just did.
      api(`/api/orgs/guided-tasks?orgId=${orgId}`).then((d) => onGuidedTaskChange(d.tasks?.[0] || null)).catch(() => {});
    } catch (err) {
      setError(err.message || "Something went wrong.");
    } finally {
      setSending(false);
    }
  }

  const handleVoiceToolCall = useCallback(async (toolName, args) => {
    const data = await api("/api/ai/voice-tool-relay", { method: "POST", body: JSON.stringify({ orgId, toolName, args, currentView }) });
    api(`/api/orgs/guided-tasks?orgId=${orgId}`).then((d) => onGuidedTaskChange(d.tasks?.[0] || null)).catch(() => {});
    return data.result;
  }, [orgId, currentView, onGuidedTaskChange]);

  const handleVoiceTranscriptEntry = useCallback((entry) => {
    setMessages((prev) => [...prev, { role: entry.role, content: entry.text }]);
  }, []);

  return (
    <div className="bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-5)] rounded-2xl p-5 flex flex-col" style={{ height: "calc(100vh - 180px)", minHeight: 420 }}>
      {guidedTask && <GuidedTaskPanel orgId={orgId} task={guidedTask} onTaskChange={onGuidedTaskChange} />}
      <div className="flex-1 overflow-y-auto space-y-3 pr-1">
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
            <div
              className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap ${
                m.role === "user" ? "bg-[#00f2fe]/15 text-[var(--inaya-text-primary)]" : "bg-[var(--inaya-overlay-5)] text-[var(--inaya-text-primary)]"
              }`}
            >
              {m.content}
            </div>
          </div>
        ))}
        {sending && (
          <div className="flex justify-start">
            <div className="bg-[var(--inaya-overlay-5)] text-[var(--inaya-text-muted)] rounded-2xl px-4 py-2.5 text-sm italic">Thinking…</div>
          </div>
        )}
      </div>

      {messages.length <= 1 && (
        <div className="flex flex-wrap gap-2 py-3 border-t border-[var(--inaya-overlay-5)] mt-3">
          {AI_SUGGESTIONS.map((s) => (
            <button key={s} onClick={() => send(s)} className="text-[12px] text-[var(--inaya-text-primary)] bg-[var(--inaya-overlay-5)] hover:bg-[var(--inaya-overlay-10)] border border-[var(--inaya-overlay-10)] rounded-full px-3 py-1.5">
              {s}
            </button>
          ))}
        </div>
      )}

      {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

      <div className="flex items-center gap-2 mt-3 pt-3 border-t border-[var(--inaya-overlay-5)]">
        <VoiceAssistantControl
          orgId={orgId}
          currentView={currentView}
          onToolCall={handleVoiceToolCall}
          onTranscriptEntry={handleVoiceTranscriptEntry}
          enabled={voiceEnabled}
        />
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          placeholder="Ask about your company's documents, approvals, or activity…"
          disabled={sending}
          className="flex-1 bg-black/45 border border-[var(--inaya-overlay-15)] rounded-xl px-4 py-2.5 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]"
        />
        <button
          onClick={() => send()}
          disabled={sending || !input.trim()}
          aria-label="Send"
          className="w-10 h-10 shrink-0 rounded-xl bg-gradient-to-r from-[#00f2fe] to-[#4facfe] flex items-center justify-center disabled:opacity-40"
        >
          <Icon path={ICONS.send} className="w-4 h-4 text-black" />
        </button>
      </div>
    </div>
  );
}

// ============================================================
// BROWSE — Departments -> Projects -> Documents drill-down (Phase 1-3's
// original 3-column workspace, reused unchanged for the Departments/
// Projects/Documents sidebar entries).
// ============================================================
function OrgWorkspace({ orgId, departmentIds, canManage, initialDeptId, initialProjectId }) {
  const [departments, setDepartments] = useState([]);
  const [selectedDeptId, setSelectedDeptId] = useState(initialDeptId);
  const [projects, setProjects] = useState([]);
  const [selectedProjectId, setSelectedProjectId] = useState(initialProjectId);
  const [documents, setDocuments] = useState([]);
  const [error, setError] = useState("");

  const loadDepartments = useCallback(async () => {
    try {
      const data = await api(`/api/orgs/departments?orgId=${orgId}&files=1`);
      setDepartments(data.departments);
    } catch (err) {
      setError(err.message);
    }
  }, [orgId]);

  useEffect(() => { loadDepartments(); }, [loadDepartments]);

  const loadProjects = useCallback(async (deptId) => {
    try {
      const data = await api(`/api/orgs/projects?orgId=${orgId}&departmentId=${deptId}`);
      setProjects(data.projects);
    } catch (err) {
      setError(err.message);
      setProjects([]);
    }
  }, [orgId]);

  useEffect(() => {
    if (selectedDeptId) loadProjects(selectedDeptId);
  }, [selectedDeptId, loadProjects]);

  const loadDocuments = useCallback(async (deptId, projectId) => {
    try {
      const data = await api(`/api/orgs/documents?orgId=${orgId}&departmentId=${deptId}&projectId=${projectId}`);
      setDocuments(data.documents);
    } catch (err) {
      setError(err.message);
      setDocuments([]);
    }
  }, [orgId]);

  useEffect(() => {
    if (selectedDeptId && selectedProjectId) loadDocuments(selectedDeptId, selectedProjectId);
  }, [selectedDeptId, selectedProjectId, loadDocuments]);

  function handleSelectDept(id) {
    setSelectedDeptId(id);
    setSelectedProjectId(null);
    setDocuments([]);
  }

  const visibleDepartments = canManage ? departments : departments.filter((d) => departmentIds.includes(d.id));

  return (
    <div>
      {error && <p className="text-red-400 text-xs mb-4">{error}</p>}
      {/* Always render all 3 columns -- previously ProjectColumn/DocumentColumn
          were omitted entirely until something upstream was selected, which
          left a grid-cols-3 layout with only 1 column filled and a huge
          empty void next to it (a real user flagged exactly this). Showing
          a "select something" placeholder in the unfilled columns keeps the
          3-column structure intact and makes the next step obvious. */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="inaya-fade-in-up">
          <DepartmentColumn
            orgId={orgId}
            departments={visibleDepartments}
            selectedDeptId={selectedDeptId}
            onSelect={handleSelectDept}
            canManage={canManage}
            onCreated={loadDepartments}
          />
        </div>
        <div className="inaya-fade-in-up" style={{ animationDelay: "0.06s" }}>
          {selectedDeptId ? (
            <ProjectColumn
              orgId={orgId}
              departmentId={selectedDeptId}
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelect={setSelectedProjectId}
              canManage={canManage}
              onCreated={() => loadProjects(selectedDeptId)}
            />
          ) : (
            <Column title="Projects">
              <EmptyState compact icon="👈" description="Select a department to see its projects." />
            </Column>
          )}
        </div>
        <div className="inaya-fade-in-up" style={{ animationDelay: "0.12s" }}>
          {selectedDeptId && selectedProjectId ? (
            <DocumentColumn
              orgId={orgId}
              departmentId={selectedDeptId}
              projectId={selectedProjectId}
              documents={documents}
              canManage={canManage}
              onUploaded={() => loadDocuments(selectedDeptId, selectedProjectId)}
            />
          ) : (
            <Column title="Documents">
              <WorkflowVisualization />
              <p className="text-[var(--inaya-text-muted)] text-xs text-center mt-1">
                {selectedDeptId ? "Select a project to see its documents." : "Select a department, then a project, to see its documents."}
              </p>
            </Column>
          )}
        </div>
      </div>
    </div>
  );
}

function Column({ title, children, action }) {
  return (
    <div className="bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-5)] rounded-2xl p-5">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--inaya-text-muted)]">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}

function DepartmentColumn({ orgId, departments, selectedDeptId, onSelect, canManage, onCreated }) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  async function handleCreate(e) {
    e.preventDefault();
    setError("");
    try {
      await api("/api/orgs/departments", { method: "POST", body: JSON.stringify({ orgId, name }) });
      setName("");
      setCreating(false);
      onCreated();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Column title="Departments" action={canManage && <button onClick={() => setCreating((v) => !v)} className="text-[12px] font-bold text-[#00f2fe]">+ New</button>}>
      {creating && (
        <form onSubmit={handleCreate} className="mb-3 flex gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Finance" autoFocus className="flex-1 bg-black/45 border border-[var(--inaya-overlay-15)] rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)]" />
          <button className="text-[12px] font-bold text-[#00f2fe] bg-[#00f2fe]/10 px-2 rounded-lg">Add</button>
        </form>
      )}
      {error && <p className="text-red-400 text-[12px] mb-2">{error}</p>}
      {departments.length === 0 ? (
        <EmptyState compact icon="🏢" description="No departments yet." ctaLabel={canManage ? "+ Create one" : undefined} onCta={canManage ? () => setCreating(true) : undefined} />
      ) : (
        <div className="space-y-1">
          {departments.map((d) => (
            <button key={d.id} onClick={() => onSelect(d.id)} className={`w-full text-left px-3 py-2 rounded-lg text-sm ${selectedDeptId === d.id ? "bg-[#00f2fe]/10 text-[#00f2fe]" : "text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-5)]"}`}>
              {d.name}
            </button>
          ))}
        </div>
      )}
    </Column>
  );
}

function ProjectColumn({ orgId, departmentId, projects, selectedProjectId, onSelect, canManage, onCreated }) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  async function handleCreate(e) {
    e.preventDefault();
    setError("");
    try {
      await api("/api/orgs/projects", { method: "POST", body: JSON.stringify({ orgId, departmentId, name }) });
      setName("");
      setCreating(false);
      onCreated();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Column title="Projects" action={canManage && <button onClick={() => setCreating((v) => !v)} className="text-[12px] font-bold text-[#00f2fe]">+ New</button>}>
      {creating && (
        <form onSubmit={handleCreate} className="mb-3 flex gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Q3 Audit" autoFocus className="flex-1 bg-black/45 border border-[var(--inaya-overlay-15)] rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)]" />
          <button className="text-[12px] font-bold text-[#00f2fe] bg-[#00f2fe]/10 px-2 rounded-lg">Add</button>
        </form>
      )}
      {error && <p className="text-red-400 text-[12px] mb-2">{error}</p>}
      {projects.length === 0 ? (
        <EmptyState compact icon="📁" description="No projects yet." ctaLabel={canManage ? "+ Create one" : undefined} onCta={canManage ? () => setCreating(true) : undefined} />
      ) : (
        <div className="space-y-1">
          {projects.map((p) => (
            <button key={p.id} onClick={() => onSelect(p.id)} className={`w-full text-left px-3 py-2 rounded-lg text-sm ${selectedProjectId === p.id ? "bg-[#00f2fe]/10 text-[#00f2fe]" : "text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-5)]"}`}>
              {p.name}
            </button>
          ))}
        </div>
      )}
    </Column>
  );
}

// Phase 2 — workflow status display + transition actions. Every action
// button just calls POST /api/orgs/documents/:id/transition; all the real
// enforcement (role, current state, org/department scoping) happens
// server-side in src/lib/document-workflow.js — these buttons are shown/
// hidden for UX clarity only, not as the actual access control.

// [action, label, whoCanSeeIt] — "member" means visible to anyone with
// department access, "manage" means owner/admin only (matches
// TRANSITIONS' requiresManage in document-workflow.js exactly).
const ACTIONS_BY_STATUS = {
  DRAFT: [["submit", "Submit for review", "member"]],
  PENDING: [["startReview", "Start review", "manage"]],
  UNDER_REVIEW: [["approve", "Approve", "manage"], ["reject", "Reject", "manage"]],
  REJECTED: [["revise", "Revise", "member"]],
  APPROVED: [["archive", "Archive", "manage"]],
  ARCHIVED: [["restore", "Restore", "manage"]],
};

const ACCESS_LEVEL_HINTS = {
  PRIVATE: "Only you and people you explicitly grant access to",
  DEPARTMENT: "Anyone in this department",
  PROJECT: "Anyone added to this project",
};

function DocumentColumn({ orgId, departmentId, projectId, documents, canManage, onUploaded }) {
  const [file, setFile] = useState(null);
  const [passkey, setPasskey] = useState("");
  const [accessLevel, setAccessLevel] = useState("DEPARTMENT");
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(null); // { done, count } while a large file uploads in pieces
  const [error, setError] = useState("");

  async function handleUpload(e) {
    e.preventDefault();
    if (!file || !passkey) return;
    setUploading(true);
    setError("");
    setProgress(null);
    let uploaded = null;
    try {
      // Every file goes to storage in encrypted pieces (documentFiles.js); a small file falls back to the original format only if that storage is down.
      uploaded = await uploadDocumentFile(file, passkey, { orgId, onProgress: setProgress });
      const { fileHash, sizeBytes, cidAlpha, cidBeta, chunkedUploadToken } = uploaded;

      await api("/api/orgs/documents", {
        method: "POST",
        body: JSON.stringify({ orgId, departmentId, projectId, filename: file.name, fileHash, sizeBytes, cidAlpha, cidBeta, accessLevel, chunkedUploadToken }),
      });

      setFile(null);
      setPasskey("");
      onUploaded();
    } catch (err) {
      if (uploaded?.chunkedUploadToken) abandonChunkedUpload(orgId, uploaded.chunkedUploadToken);
      setError(err.message);
    } finally {
      setUploading(false);
      setProgress(null);
    }
  }

  return (
    <Column title="Documents">
      <form onSubmit={handleUpload} className="mb-4 space-y-2">
        <input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} className="w-full text-[12px] text-slate-400 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-[12px] file:font-bold file:bg-[#00f2fe]/10 file:text-[#00f2fe]" />
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Encryption passkey</span><input type="password" value={passkey} onChange={(e) => setPasskey(e.target.value)} className="w-full bg-black/45 border border-[var(--inaya-overlay-15)] rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)]" /></label>
        <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Who can see it</span><select value={accessLevel} onChange={(e) => setAccessLevel(e.target.value)} className="w-full bg-black/45 border border-[var(--inaya-overlay-15)] rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)]">
          <option value="PRIVATE">Private</option>
          <option value="DEPARTMENT">Department</option>
          <option value="PROJECT">Project</option>
        </select></label>
        <p className="text-[11px] text-[var(--inaya-text-muted)]">{ACCESS_LEVEL_HINTS[accessLevel]}</p>
        <button disabled={uploading || !file || !passkey} className="w-full text-[12px] font-bold uppercase text-black bg-gradient-to-r from-[#00f2fe] to-[#4facfe] py-2 rounded-lg disabled:opacity-40">
          {uploading ? (progress ? `Uploading… ${Math.round((progress.done / progress.count) * 100)}%` : "Encrypting & uploading…") : "Upload document"}
        </button>
        {uploading && progress && <p className="text-[11px] text-[var(--inaya-text-muted)]">Large file: encrypted and uploaded in {progress.count} pieces. Keep this page open.</p>}
      </form>
      {error && <p className="text-red-400 text-[12px] mb-2">{error}</p>}
      {documents.length === 0 ? (
        <EmptyState compact icon="🔐" description="No documents yet — use the upload form above." />
      ) : (
        <DocumentList documents={documents} orgId={orgId} renderCard={(d) => <DocumentCard key={d.id} doc={d} orgId={orgId} canManage={canManage} onChanged={onUploaded} />} />
      )}
    </Column>
  );
}

function DocumentCard({ doc, orgId, canManage, onChanged }) {
  const [acting, setActing] = useState("");
  const [error, setError] = useState("");
  const [showActivity, setShowActivity] = useState(false);
  const [activity, setActivity] = useState(null);
  const [loadingActivity, setLoadingActivity] = useState(false);
  const [showDownload, setShowDownload] = useState(false);
  const [downloadPasskey, setDownloadPasskey] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [showPermissions, setShowPermissions] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [showGov, setShowGov] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [previewPasskey, setPreviewPasskey] = useState("");
  const [previewFile, setPreviewFile] = useState(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const govFlags = useOrgFeatureFlags(orgId);
  const govOn = !!(govFlags.FEATURE_FILE_GOVERNANCE || govFlags.FEATURE_SMART_CLASSIFICATION);

  const availableActions = (ACTIONS_BY_STATUS[doc.status] || []).filter(([, , who]) => who === "member" || canManage);
  const canManageThisDoc = canManage || doc.yourAccessLevel === "MANAGE";

  async function loadActivity() {
    setLoadingActivity(true);
    try {
      const data = await api(`/api/orgs/documents/${doc.id}/activity?orgId=${orgId}`);
      setActivity(data.activity);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingActivity(false);
    }
  }

  async function handleAction(action) {
    setActing(action);
    setError("");
    try {
      await api(`/api/orgs/documents/${doc.id}/transition`, { method: "POST", body: JSON.stringify({ orgId, action }) });
      onChanged();
      // The history panel, if open, would otherwise keep showing the
      // pre-transition snapshot — refetch so a new action's entry shows up
      // immediately instead of only after closing and reopening it.
      if (showActivity) loadActivity();
    } catch (err) {
      setError(err.message);
    } finally {
      setActing("");
    }
  }

  function toggleActivity() {
    if (showActivity) {
      setShowActivity(false);
      return;
    }
    setShowActivity(true);
    loadActivity();
  }

  async function handlePreview(e) {
    e.preventDefault(); touchDocument(orgId, doc.id);
    if (!previewPasskey) return;
    setPreviewBusy(true); setError("");
    try {
      const info = await api(`/api/orgs/documents/${doc.id}/retrieve?orgId=${orgId}`);
      if (info.chunked && info.sizeBytes > 512 * 1024 * 1024) throw new Error("This file is too large to preview. Download it instead.");
      const [shardA, shardB] = info.chunked ? [info.chunked.alpha, info.chunked.beta] : await Promise.all([fetchShardFromIPFS(info.cidAlpha), fetchShardFromIPFS(info.cidBeta)]);
      setPreviewFile({ ...(await decryptToFile(shardA, shardB, previewPasskey)), name: info.filename }); setPreviewPasskey("");
    } catch (err) { setError(err.message || "Could not decrypt — check the passkey."); } finally { setPreviewBusy(false); }
  }

  async function handleDownload() {
    if (!downloadPasskey) return; touchDocument(orgId, doc.id);
    setDownloading(true);
    setError("");
    try {
      const info = await api(`/api/orgs/documents/${doc.id}/retrieve?orgId=${orgId}`);
      const [shardA, shardB] = info.chunked ? [info.chunked.alpha, info.chunked.beta] : await Promise.all([fetchShardFromIPFS(info.cidAlpha), fetchShardFromIPFS(info.cidBeta)]);
      await saveDocument(shardA, shardB, downloadPasskey, info.filename);
      setShowDownload(false);
      setDownloadPasskey("");
    } catch (err) {
      setError(err.message || "Could not decrypt — check the passkey.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="bg-black/20 border border-[var(--inaya-overlay-5)] rounded-lg p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs text-[var(--inaya-text-primary)] truncate">{doc.filename}{doc.version > 1 ? <span className="text-[10px] text-[var(--inaya-text-muted)]"> · v{doc.version}</span> : null}</div>
          <div className="text-[12px] text-[var(--inaya-text-muted)] font-mono mt-0.5">{(doc.sizeBytes / 1024).toFixed(1)} KB · {doc.uploadedByEmail}</div>
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          <span className={`text-[11px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border ${STATUS_STYLES[doc.status] || STATUS_STYLES.DRAFT}`}>
            {doc.status.replace("_", " ")}
          </span>
          <span className="text-[10px] font-mono text-[var(--inaya-text-muted)]">{doc.accessLevel}</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 mt-2">
        {availableActions.map(([action, label]) =>
          action === "archive" ? (
            <ConfirmButton
              key={action}
              onConfirm={() => handleAction(action)}
              disabled={!!acting}
              className="text-[11px] font-bold uppercase px-2 py-1 rounded-md bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)] disabled:opacity-40"
            >
              {acting === action ? "…" : label}
            </ConfirmButton>
          ) : (
            <button
              key={action}
              onClick={() => handleAction(action)}
              disabled={!!acting}
              className="text-[11px] font-bold uppercase px-2 py-1 rounded-md bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)] disabled:opacity-40"
            >
              {acting === action ? "…" : label}
            </button>
          )
        )}
        <button onClick={() => setShowDownload((v) => !v)} className="text-[11px] font-bold uppercase px-2 py-1 rounded-md bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)]">
          Download
        </button>
        {canManageThisDoc && (
          <>
            <button onClick={() => setShowPermissions((v) => !v)} className="text-[11px] font-bold uppercase px-2 py-1 rounded-md bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)]">
              Permissions
            </button>
            {govFlags.FEATURE_DRM_VIEWER && <button onClick={() => { setShowPreview((v) => !v); setPreviewFile(null); }} className="text-[11px] font-bold uppercase px-2 py-1 rounded-md bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)]">Preview</button>}
            {govOn && <button onClick={() => setShowGov((v) => !v)} className="text-[11px] font-bold uppercase px-2 py-1 rounded-md bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)]">Details</button>}
            <button onClick={() => setShowShare((v) => !v)} className="text-[11px] font-bold uppercase px-2 py-1 rounded-md bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)]">
              Share
            </button>
          </>
        )}
        <button onClick={() => setShowVersions((v) => !v)} className="text-[11px] font-bold uppercase px-2 py-1 rounded-md bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] text-[var(--inaya-text-primary)]">
          Versions{doc.versionCount > 1 ? ` (${doc.versionCount})` : ""}
        </button>
        <button onClick={toggleActivity} className="text-[11px] font-bold uppercase px-2 py-1 rounded-md text-[var(--inaya-text-muted)] hover:text-slate-300 ml-auto">
          {showActivity ? "Hide history" : "History"}
        </button>
      </div>

      {error && <p className="text-red-400 text-[12px] mt-1.5">{error}</p>}

      {showDownload && (
        <div className="mt-2 border-t border-[var(--inaya-overlay-5)] pt-2 flex gap-2">
          <input
            type="password"
            value={downloadPasskey}
            onChange={(e) => setDownloadPasskey(e.target.value)}
            placeholder="Encryption passkey"
            className="flex-1 bg-black/45 border border-[var(--inaya-overlay-15)] rounded-lg px-2 py-1.5 text-xs text-[var(--inaya-text-primary)]"
          />
          <button onClick={handleDownload} disabled={downloading || !downloadPasskey} className="text-[11px] font-bold uppercase px-3 rounded-md bg-[#00f2fe]/10 text-[#00f2fe] border border-[#00f2fe]/30 disabled:opacity-40">
            {downloading ? "…" : "Go"}
          </button>
        </div>
      )}

      {showPermissions && <PermissionsPanel documentId={doc.id} orgId={orgId} ownerEmail={doc.uploadedByEmail} />}
      {showShare && <SharePanel documentId={doc.id} orgId={orgId} />}
      {showVersions && <VersionsPanel orgId={orgId} doc={doc} onChanged={onChanged} />}
      {showGov && govOn && <DocGovernancePanel orgId={orgId} documentId={doc.id} flags={govFlags} />}
      {showPreview && govFlags.FEATURE_DRM_VIEWER && (
        <div className="mt-3 border-t border-[var(--inaya-overlay-10)] pt-3">
          {!previewFile ? (
            <form onSubmit={handlePreview} className="flex flex-wrap gap-2 items-center">
              <input type="password" autoComplete="off" value={previewPasskey} onChange={(e) => setPreviewPasskey(e.target.value)} placeholder="Document passkey" aria-label="Document passkey" className="flex-1 min-w-[160px] bg-black/45 border border-[var(--inaya-overlay-15)] rounded-lg px-2 py-1.5 text-[12px] text-[var(--inaya-text-primary)]" />
              <button disabled={previewBusy || !previewPasskey} className="text-[11px] font-bold uppercase px-3 py-1.5 rounded-md bg-[#00f2fe]/10 text-[#00f2fe] border border-[#00f2fe]/30 disabled:opacity-40">{previewBusy ? "Decrypting…" : "Preview"}</button>
              <span className="text-[11px] text-[var(--inaya-text-muted)] w-full">Decrypted in this browser. Nothing readable is sent to Inaya.</span>
            </form>
          ) : (
            <div className="space-y-2"><button onClick={() => { setPreviewFile(null); }} className="text-[11px] font-bold uppercase underline">Close preview</button>
              <SecureViewer file={previewFile} mode="normal" canDownload={false} /></div>
          )}
        </div>)}

      {showActivity && (
        <div className="mt-2 border-t border-[var(--inaya-overlay-5)] pt-2 space-y-1">
          {loadingActivity ? (
            <p className="text-[#8a96ab] text-[12px] italic">Loading…</p>
          ) : activity && activity.length > 0 ? (
            activity.map((e) => (
              <div key={e.eventId} className="text-[12px] font-mono text-[var(--inaya-text-muted)]">
                <span className="text-[var(--inaya-text-primary)]">{e.action}</span>
                {e.previousState && <span> · {e.previousState} → {e.newState}</span>}
                <span> · {e.actorId} · {new Date(e.timestamp).toLocaleString()}</span>
                {e.metadata?.note && <span className="italic"> — "{e.metadata.note}"</span>}
              </div>
            ))
          ) : (
            <p className="text-[#8a96ab] text-[12px] italic">No activity recorded.</p>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================
// PERMISSIONS PANEL — "people with access" per the SOW's mockup
// ============================================================
function PermissionsPanel({ documentId, orgId, ownerEmail }) {
  const [grants, setGrants] = useState(null);
  const [error, setError] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newLevel, setNewLevel] = useState("VIEW");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api(`/api/orgs/documents/${documentId}/permissions?orgId=${orgId}`);
      setGrants(data.grants);
    } catch (err) {
      setError(err.message);
    }
  }, [documentId, orgId]);

  useEffect(() => { load(); }, [load]);

  async function handleAdd(e) {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      await api(`/api/orgs/documents/${documentId}/permissions`, { method: "POST", body: JSON.stringify({ orgId, email: newEmail, level: newLevel }) });
      setNewEmail("");
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleChange(email, level) {
    setError("");
    try {
      await api(`/api/orgs/documents/${documentId}/permissions`, { method: "POST", body: JSON.stringify({ orgId, email, level }) });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleRevoke(email) {
    setError("");
    try {
      await api(`/api/orgs/documents/${documentId}/permissions`, { method: "DELETE", body: JSON.stringify({ orgId, email }) });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="mt-2 border-t border-[var(--inaya-overlay-5)] pt-2">
      <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)] mb-1.5">People with access</p>
      <div className="flex items-center justify-between text-[12px] py-1">
        <span className="text-[var(--inaya-text-primary)] truncate">{ownerEmail}</span>
        <span className="text-[var(--inaya-text-muted)] font-mono">Owner</span>
      </div>
      {grants === null ? (
        <p className="text-[#8a96ab] text-[12px] italic">Loading…</p>
      ) : (
        grants.map((g) => (
          <div key={g.email} className="flex items-center justify-between gap-2 text-[12px] py-1">
            <span className="text-[var(--inaya-text-primary)] truncate">{g.email}</span>
            <div className="flex items-center gap-1 shrink-0">
              <select value={g.level} onChange={(e) => handleChange(g.email, e.target.value)} className="bg-black/45 border border-[var(--inaya-overlay-15)] rounded px-1 py-0.5 text-[11px] text-[var(--inaya-text-primary)]">
                <option value="VIEW">View</option>
                <option value="EDIT">Edit</option>
                <option value="MANAGE">Manage</option>
              </select>
              <ConfirmButton onConfirm={() => handleRevoke(g.email)} className="text-red-400 hover:text-red-300 text-[11px] font-bold uppercase px-1.5">Revoke</ConfirmButton>
            </div>
          </div>
        ))
      )}
      <form onSubmit={handleAdd} className="flex items-center gap-1.5 mt-2">
        <input value={newEmail} onChange={(e) => setNewEmail(e.target.value)} type="email" required placeholder="Add person by email" className="flex-1 bg-black/45 border border-[var(--inaya-overlay-15)] rounded-lg px-2 py-1 text-[12px] text-[var(--inaya-text-primary)]" />
        <select value={newLevel} onChange={(e) => setNewLevel(e.target.value)} className="bg-black/45 border border-[var(--inaya-overlay-15)] rounded px-1 py-1 text-[11px] text-[var(--inaya-text-primary)]">
          <option value="VIEW">View</option>
          <option value="EDIT">Edit</option>
          <option value="MANAGE">Manage</option>
        </select>
        <button disabled={submitting} className="text-[11px] font-bold uppercase px-2 py-1 rounded-md bg-[#00f2fe]/10 text-[#00f2fe] border border-[#00f2fe]/30 disabled:opacity-40">+ Add</button>
      </form>
      {error && <p className="text-red-400 text-[12px] mt-1">{error}</p>}
    </div>
  );
}

// ============================================================
// SHARE PANEL — secure share link creation + active shares + revoke
// ============================================================
function SharePanel({ documentId, orgId }) {
  const [shares, setShares] = useState(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [preset, setPreset] = useState("24h");
  const [maxUses, setMaxUses] = useState("");
  const [newShareUrl, setNewShareUrl] = useState("");
  const [advancedOn, setAdvancedOn] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  useEffect(() => {
    let off = false;
    fetch(`/api/orgs/features?orgId=${orgId}`, { credentials: "include" }).then((r) => r.json()).then((d) => { if (!off) setAdvancedOn(!!d.features?.find((f) => f.name === "FEATURE_ADVANCED_SHARING")?.enabled); }).catch(() => {});
    return () => { off = true; };
  }, [orgId]);

  const load = useCallback(async () => {
    try {
      const data = await api(`/api/orgs/documents/${documentId}/shares?orgId=${orgId}`);
      setShares(data.shares);
    } catch (err) {
      setError(err.message);
    }
  }, [documentId, orgId]);

  useEffect(() => { load(); }, [load]);

  async function handleCreate(e) {
    e.preventDefault();
    setCreating(true);
    setError("");
    setNewShareUrl("");
    try {
      const body = { orgId, expirationPreset: preset };
      if (maxUses) body.maxUses = Number(maxUses);
      const data = await api(`/api/orgs/documents/${documentId}/shares`, { method: "POST", body: JSON.stringify(body) });
      setNewShareUrl(data.shareUrl);
      setMaxUses("");
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(shareId) {
    setError("");
    try {
      await api(`/api/orgs/documents/${documentId}/shares/${shareId}/revoke`, { method: "POST", body: JSON.stringify({ orgId }) });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="mt-2 border-t border-[var(--inaya-overlay-5)] pt-2">
      <p className="text-[11px] font-bold uppercase text-[var(--inaya-text-muted)] mb-1.5">Secure sharing</p>
      <form onSubmit={handleCreate} className="flex items-center gap-1.5">
        <select value={preset} onChange={(e) => setPreset(e.target.value)} className="bg-black/45 border border-[var(--inaya-overlay-15)] rounded px-1.5 py-1 text-[11px] text-[var(--inaya-text-primary)]">
          <option value="1h">Expires in 1 hour</option>
          <option value="24h">Expires in 24 hours</option>
          <option value="7d">Expires in 7 days</option>
          <option value="30d">Expires in 30 days</option>
        </select>
        <input value={maxUses} onChange={(e) => setMaxUses(e.target.value)} type="number" min="1" placeholder="Max uses (optional)" className="w-28 bg-black/45 border border-[var(--inaya-overlay-15)] rounded-lg px-2 py-1 text-[12px] text-[var(--inaya-text-primary)]" />
        <button disabled={creating} className="text-[11px] font-bold uppercase px-2 py-1 rounded-md bg-[#00f2fe]/10 text-[#00f2fe] border border-[#00f2fe]/30 disabled:opacity-40">
          {creating ? "…" : "Create link"}
        </button>
      </form>

      {advancedOn && (
        <div className="mt-2">
          <button type="button" onClick={() => setShowAdvanced((v) => !v)} className="text-[11px] font-bold uppercase text-[#00f2fe] underline" aria-expanded={showAdvanced}>{showAdvanced ? "Hide advanced link options" : "Advanced link options (password, limits, one-time…)"}</button>
          {showAdvanced && <AdvancedShareForm orgId={orgId} documentId={documentId} onCreated={() => load()} />}
          <LockControl orgId={orgId} documentId={documentId} />
        </div>
      )}

      {newShareUrl && (
        <div className="mt-2 bg-black/20 border border-[var(--inaya-overlay-10)] rounded-lg p-2">
          <p className="text-[11px] text-[var(--inaya-text-muted)] mb-1">Share this link — it won't be shown again:</p>
          <p className="text-[12px] text-[#00f2fe] break-all font-mono">{newShareUrl}</p>
        </div>
      )}

      {error && <p className="text-red-400 text-[12px] mt-1">{error}</p>}

      <div className="mt-2 space-y-1">
        {shares === null ? (
          <p className="text-[#8a96ab] text-[12px] italic">Loading…</p>
        ) : shares.length === 0 ? (
          <p className="text-[#8a96ab] text-[12px] italic">No share links yet.</p>
        ) : (
          shares.map((s) => (
            <div key={s.shareId} className="flex items-center justify-between gap-2 text-[12px] bg-black/20 rounded px-2 py-1">
              <span className="text-[var(--inaya-text-primary)]">
                {s.status} · {s.useCount}{s.maxUses !== null ? `/${s.maxUses}` : ""} uses · expires {new Date(s.expiresAt).toLocaleString()}
              </span>
              {s.status === "active" && (
                <ConfirmButton onConfirm={() => handleRevoke(s.shareId)} className="text-red-400 hover:text-red-300 text-[11px] font-bold uppercase shrink-0">Revoke</ConfirmButton>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ============================================================
// TEAM VIEW (Settings)
// ============================================================
// ============================================================
// BILLING — current plan, usage against its limits, and a plan switcher.
// ============================================================
function UsageBar({ label, used, max, unit = "" }) {
  const unlimited = max === null || max === undefined;
  const pct = unlimited ? 0 : Math.min(100, Math.round((used / max) * 100));
  const barColor = pct >= 90 ? "bg-red-400" : pct >= 70 ? "bg-amber-400" : "bg-[#00f2fe]";
  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <p className="text-[var(--inaya-text-muted)] text-[12px] font-bold uppercase tracking-wide">{label}</p>
        <p className="text-[var(--inaya-text-primary)] text-xs font-mono">{unlimited ? `${used}${unit} · Unlimited` : `${used}${unit} / ${max}${unit}`}</p>
      </div>
      <div className="h-1.5 bg-black/40 rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${unlimited ? "bg-[#00f2fe]/25" : barColor}`} style={{ width: unlimited ? "100%" : `${pct}%` }} />
      </div>
    </div>
  );
}

function BillingView({ orgId, canManage }) {
  const buyLinks = useBuyLinks();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [switchingPlanId, setSwitchingPlanId] = useState(null);
  const [portalLoading, setPortalLoading] = useState(false);
  const [extraUsers, setExtraUsers] = useState(0);
  const [requestingExtra, setRequestingExtra] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api(`/api/orgs/billing?orgId=${orgId}`);
      setData(d);
    } catch (err) {
      setError(err.message);
    }
  }, [orgId]);

  useEffect(() => {
    load();
  }, [load]);

  // No card checkout (15 Nov 2026): package changes and extra users are requested through the
  // activation form; the team arranges NayaPay or bank transfer and activates on /admin/billing.
  const [requestFor, setRequestFor] = useState(null); // { plan, extraUsers, pilot }
  function handleSwitch(planId) {
    const chosen = data?.availablePlans?.find((p) => p.id === planId);
    if (!chosen) return;
    setError("");
    setRequestFor({ plan: chosen, extraUsers: 0, pilot: data.region === "PK" && !data?.subscription });
  }

  function handleExtraUsers(e) {
    e.preventDefault();
    const current = data?.availablePlans?.find((p) => p.id === (data.plan.packageId || data.plan.id)) || { ...data.plan, currency: currencyOfRegion(data.region) };
    setError("");
    setRequestFor({ plan: current, extraUsers: Number(extraUsers), interval: data.subscription?.billingInterval === "year" ? "year" : "month", pilot: false });
  }

  useEffect(() => {
    if (!data?.availablePlans) return;
    const pendingId = takePendingPlanId();
    const p = pendingId && data.availablePlans.find((x) => x.id === pendingId);
    if (p) setRequestFor({ plan: p, extraUsers: 0, pilot: data.region === "PK" && !data.subscription, ...configToRequest(pendingConfig, p) });
  }, [data]);

  if (!data) {
    return <p className="text-[var(--inaya-text-muted)] text-sm">{error || "Loading…"}</p>;
  }

  const { plan, usage, subscription, availablePlans } = data;
  // Elite above the self-serve limit has an agreed price: changes go through us (src/lib/eliteQuote.js).
  const byQuote = plan.packageId === "elite" && plan.maxUsers > ELITE.maxUsers;

  return (
    <div className="space-y-6">
      <div className="bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-5)] rounded-2xl p-5">
        <div className="flex items-start justify-between gap-3 mb-4 flex-wrap">
          <div>
            <p className="text-[var(--inaya-text-muted)] text-[12px] font-bold uppercase tracking-wide">Current plan</p>
            <p className="text-[var(--inaya-text-primary)] text-xl font-extrabold">{plan.name}</p>
            {subscription && (
              <p className="text-[var(--inaya-text-muted)] text-[13px] font-mono mt-0.5">
                {subscription.status}
                {subscription.currentPeriodEnd ? ` · renews ${new Date(subscription.currentPeriodEnd).toLocaleDateString()}` : ""}
              </p>
            )}
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <UsageBar label="Users" used={usage.users.used} max={usage.users.max} />
          <UsageBar label="Storage" used={usage.storageGB.used} max={usage.storageGB.max} unit=" GB" />
        </div>
      </div>

      {requestFor && (
        <ActivationRequestModal orgId={orgId} plan={requestFor.plan} extraUsers={requestFor.extraUsers} pilot={requestFor.pilot} addOns={requestFor.addOns} commerce={requestFor.commerce} interval={requestFor.interval} quoteRef={requestFor.quoteRef} onClose={() => setRequestFor(null)} onDone={() => setNotice("Request sent. Our team will contact you within one working day to arrange payment by NayaPay or bank transfer.")} />
      )}

      {canManage && byQuote && (
        <div className="bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-5)] rounded-2xl p-5">
          <p className="text-[var(--inaya-text-primary)] text-sm font-bold">Your Elite price was agreed with us</p>
          <p className="text-[var(--inaya-text-muted)] text-xs mt-1">To add users, storage or an add-on, write to <a className="underline" href="mailto:contact@inayanetwork.com?subject=Change%20to%20our%20Elite%20package">contact@inayanetwork.com</a> and we send you the new price.</p>
        </div>
      )}

      {canManage && !byQuote && ["professional", "business", "enterprise"].includes(plan.id) && !plan.noBilling && (
        <div className="bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-5)] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex-1 min-w-[220px]">
            <p className="text-[var(--inaya-text-muted)] text-[12px] font-bold uppercase tracking-wide">Add-ons</p>
            <p className="text-[var(--inaya-text-muted)] text-xs mt-1">
              {Object.keys(plan.addOns || {}).some((k) => k !== "erp" && k !== "elite")
                ? `Active: ${[plan.addOns.appointments && "Appointments", plan.addOns.campaigns && "Email campaigns", plan.addOns.connect && "Inaya Connect", plan.addOns.clientPortal && "Client portal", plan.addOns.customDomain && "Custom domain", plan.addOns.apiAccess && "API access", plan.addOns.storageTB && `${plan.addOns.storageTB} TB extra storage`, plan.addOns.powerBi && "Microsoft Power BI", plan.addOns.payroll && "Payroll", plan.addOns.aiGateway && "AI Gateway", plan.addOns.qualityAtp && "Quality control", plan.addOns.actions && "ERX", plan.addOns.actionsPlus && "ERX Plus", plan.addOns.codeTeam && `Inaya Code Team (${10 + (plan.addOns.codeTeamDevs || 0)} developers)`, plan.addOns.codeDevops && `Inaya Code DevOps (${10 + (plan.addOns.codeDevopsDevs || 0)} developers)`, plan.addOns.codeAi && "Inaya Code AI"].filter(Boolean).join(", ")}.`
                : plan.id === "enterprise" ? "Add Inaya Code AI: help from an AI that sees only the files your developers pick." : plan.id === "business" ? "Add Inaya Code Team, DevOps or AI for your developers, or Microsoft Power BI reporting. Enterprise includes DevOps and Power BI." : "Add Business features one at a time: payroll, appointments, email campaigns, Inaya Connect, a client portal, a custom domain, API access or extra storage."}
            </p>
            {plan.freeAddOns?.length > 0 && <p className="text-[var(--inaya-text-primary)] text-xs mt-1">Free for you: {plan.freeAddOns.map((a) => `${a.name.split(" (")[0]} until ${a.until.slice(0, 10)}`).join(", ")}.</p>}
          </div>
          <button type="button" onClick={() => { const current = data?.availablePlans?.find((p) => p.id === (plan.packageId || plan.id)); if (current) setRequestFor({ plan: current, extraUsers: plan.extraUsers || 0, interval: data.subscription?.billingInterval === "year" ? "year" : "month", pilot: false }); }} className="px-4 py-2 rounded-xl text-sm font-bold border border-[var(--inaya-border)] text-[var(--inaya-text-primary)] hover:border-[var(--inaya-accent)]">
            {Object.keys(plan.addOns || {}).some((k) => k !== "erp" && k !== "elite") ? "Change add-ons" : "Choose add-ons"}
          </button>
        </div>
      )}

      {canManage && !byQuote && plan.id && plan.maxExtraUsers > 0 && !plan.noBilling && (
        <form onSubmit={handleExtraUsers} className="bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-5)] rounded-2xl p-5 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[220px]">
            <p className="text-[var(--inaya-text-muted)] text-[12px] font-bold uppercase tracking-wide">Extra users</p>
            <p className="text-[var(--inaya-text-muted)] text-xs mt-1">
              {plan.name} includes {plan.includedUsers || plan.maxUsers} users{plan.extraUsers ? ` and you have ${plan.extraUsers} extra` : ""}. Add up to {plan.maxExtraUsers} extra users at {data.region === "PK" ? "PKR 2,500" : formatMoney(currencyOfRegion(data.region), INTL_PRICES[currencyOfRegion(data.region)]?.extraUserMonthly ?? USD_EXTRA_USER_MONTHLY)} per user per month; for more, {data.region === "PK" && plan.id === "enterprise" ? "write to contact@inayanetwork.com" : "choose a larger package"}.
            </p>
          </div>
          <label className="text-xs text-[var(--inaya-text-muted)]">
            Extra users in total
            <input
              type="number"
              min={(plan.extraUsers || 0) + 1}
              max={plan.maxExtraUsers}
              value={extraUsers || ""}
              onChange={(e) => setExtraUsers(e.target.value)}
              className="block mt-1 w-28 bg-[var(--inaya-input,transparent)] border border-[var(--inaya-overlay-10)] rounded-lg px-3 py-2 text-[var(--inaya-text-primary)]"
            />
          </label>
          <button
            type="submit"
            disabled={requestingExtra || !(Number(extraUsers) > (plan.extraUsers || 0))}
            className="text-[12px] font-bold uppercase bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] px-3 py-2 rounded-lg text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)] disabled:opacity-40"
          >
            {requestingExtra ? "Requesting…" : "Request extra users"}
          </button>
        </form>
      )}

      {error && <p className="text-red-400 text-xs">{error}</p>}
      {notice && <p className="text-emerald-400 text-xs" role="status">{notice}</p>}

      {canManage && (
        <div>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--inaya-text-muted)]">Change plan</h3>
            <a href="/business/pricing" target="_blank" rel="noopener noreferrer" className="text-[12px] font-bold text-[#00f2fe] inline-flex items-center min-h-[40px]">
              Full pricing page ↗
            </a>
          </div>
          <p className="text-[var(--inaya-text-muted)] text-xs mb-4">Pick a package and send a short request. Payment is by NayaPay or bank transfer; our team contacts you to arrange it.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {availablePlans.map((p) => (
              <PricingCard
                key={p.id}
                plan={p}
                buyLink={buyLinks[p.currency || "USD"] || ""}
                current={(plan.packageId || plan.id) === p.id}
                loading={switchingPlanId === p.id}
                onSelect={() => handleSwitch(p.id)}
                onCalculatedRequest={(cfg) => { const chosen = data?.availablePlans?.find((x) => x.id === cfg.packageId) || p; try { localStorage.removeItem(PENDING_PLAN_KEY); } catch { /* */ } setRequestFor({ plan: chosen, pilot: data.region === "PK" && !data?.subscription, ...configToRequest(cfg, chosen) }); }}
              />
            ))}
          </div>
        </div>
      )}

      {canManage && (
        <div className="bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-5)] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-[220px] flex-1">
            <p className="text-[var(--inaya-text-primary)] text-sm font-bold">Download all company data</p>
            <p className="text-[var(--inaya-text-muted)] text-xs mt-1">A ZIP file of every record your company holds (customers, invoices, employees, stock, tasks and more). Encrypted documents are listed in it; download the files themselves from Documents.</p>
          </div>
          <a href={`/api/orgs/export-zip?orgId=${encodeURIComponent(orgId)}`} className="text-[12px] font-bold uppercase bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] px-3 py-2 rounded-lg text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)]">
            Download ZIP
          </a>
        </div>
      )}
    </div>
  );
}

function TeamView({ orgId, email }) {
  const [members, setMembers] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [error, setError] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const [inviteDeptIds, setInviteDeptIds] = useState([]);
  const [inviting, setInviting] = useState(false);
  const [inviteResult, setInviteResult] = useState(null);
  const [savingNotifyPref, setSavingNotifyPref] = useState(false);

  const load = useCallback(async () => {
    try {
      const [membersData, deptData] = await Promise.all([
        api(`/api/orgs/members?orgId=${orgId}`),
        api(`/api/orgs/departments?orgId=${orgId}`),
      ]);
      setMembers(membersData.members);
      setDepartments(deptData.departments);
    } catch (err) {
      setError(err.message);
    }
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  const [changing, setChanging] = useState("");
  async function changeMember(m, method, role) {
    const ask = method === "PATCH" ? (role === "admin" ? `Make ${m.email} an admin? Admins can see and change almost everything in the company.` : `Make ${m.email} a member?`)
      : m.status === "active" ? `Remove ${m.email} from the company?\n\nThey are signed out straight away and can't open anything. The records they made stay with you. You can invite them again later.` : `Cancel the invitation of ${m.email}?`;
    if (!window.confirm(ask)) return; setChanging(m.email); setError("");
    try { await api("/api/orgs/members", { method, body: JSON.stringify({ orgId, email: m.email, role }) }); await load(); } catch (err) { setError(err.message); } finally { setChanging(""); }
  }

  async function handleInvite(e) {
    e.preventDefault();
    setInviting(true);
    setError("");
    setInviteResult(null);
    try {
      const data = await api("/api/orgs/invite", {
        method: "POST",
        body: JSON.stringify({ orgId, email: inviteEmail, role: inviteRole, departmentIds: inviteDeptIds }),
      });
      setInviteResult(data);
      setInviteEmail("");
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setInviting(false);
    }
  }

  function toggleDept(id) {
    setInviteDeptIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleToggleNotify(next) {
    setSavingNotifyPref(true);
    try {
      await api("/api/orgs/members/notify-preference", {
        method: "POST",
        body: JSON.stringify({ orgId, notifyOnApprovals: next }),
      });
      setMembers((prev) => prev.map((m) => (m.email === email ? { ...m, notifyOnApprovals: next } : m)));
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingNotifyPref(false);
    }
  }

  const ownMembership = members.find((m) => m.email === email);

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      <div className="bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-5)] rounded-2xl p-5">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--inaya-text-muted)] mb-4">Invite someone</h3>
        <form onSubmit={handleInvite} className="space-y-3">
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Their email <span className="text-red-400">*</span></span><input value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} required type="email" placeholder="colleague@company.com" className="w-full bg-black/45 border border-[var(--inaya-overlay-15)] rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)]" /></label>
          <label className="block min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--inaya-text-muted)] mb-1">Role</span><select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} className="w-full bg-black/45 border border-[var(--inaya-overlay-15)] rounded-lg px-3 py-2 text-sm text-[var(--inaya-text-primary)]">
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </select></label>
          <div>
            <p className="text-[12px] text-[var(--inaya-text-muted)] uppercase mb-1.5">Departments</p>
            <div className="flex flex-wrap gap-1.5">
              {departments.map((d) => (
                <button type="button" key={d.id} onClick={() => toggleDept(d.id)} className={`text-[12px] px-2.5 py-1 rounded-full border ${inviteDeptIds.includes(d.id) ? "bg-[#00f2fe]/15 border-[#00f2fe]/40 text-[#00f2fe]" : "border-[var(--inaya-overlay-10)] text-slate-400"}`}>
                  {d.name}
                </button>
              ))}
            </div>
          </div>
          <button disabled={inviting} className="w-full py-2 rounded-lg text-xs font-bold uppercase bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black disabled:opacity-40">
            {inviting ? "Sending…" : "Send invite"}
          </button>
        </form>
        {error && <p className="text-red-400 text-xs mt-3">{error}</p>}
        {inviteResult && (
          <div className="mt-3 bg-black/20 border border-[var(--inaya-overlay-10)] rounded-lg p-3">
            <p className="text-slate-400 text-xs mb-1">{inviteResult.emailSent ? "Invite emailed. They join by opening the link in that email. If they can't find it, send them this page and ask them to sign in with the email you invited:" : "We couldn't send the email. Send them this page and ask them to sign in with the email you invited:"}</p>
            <a href={inviteResult.inviteUrl} className="text-[#00f2fe] underline text-[12px] break-all">{inviteResult.inviteUrl}</a>
          </div>
        )}
      </div>

      <div className="bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-5)] rounded-2xl p-5">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--inaya-text-muted)] mb-4">Members</h3>

        {ownMembership && (ownMembership.role === "owner" || ownMembership.role === "admin") && (
          <div className="flex items-center justify-between gap-3 bg-black/20 border border-[var(--inaya-overlay-5)] rounded-lg p-3 mb-3">
            <div className="min-w-0">
              <p className="text-xs text-[var(--inaya-text-primary)]">Email me when something needs my approval</p>
              <p className="text-[12px] text-[var(--inaya-text-muted)] mt-0.5">Sent the moment a document is submitted — you can turn this off if it's too noisy.</p>
            </div>
            <button
              onClick={() => handleToggleNotify(!ownMembership.notifyOnApprovals)}
              disabled={savingNotifyPref}
              role="switch"
              aria-checked={!!ownMembership.notifyOnApprovals}
              aria-label="Email me about approvals"
              className={`shrink-0 relative w-10 h-6 rounded-full transition-colors disabled:opacity-40 ${ownMembership.notifyOnApprovals ? "bg-[#00f2fe]/60" : "bg-[var(--inaya-overlay-10)]"}`}
            >
              <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-transform ${ownMembership.notifyOnApprovals ? "translate-x-[18px]" : "translate-x-0.5"}`} />
            </button>
          </div>
        )}

        <div className="space-y-2">
          {members.map((m) => (
            <div key={m.email} className="flex items-center justify-between bg-black/20 border border-[var(--inaya-overlay-5)] rounded-lg p-2.5">
              <div className="min-w-0">
                <div className="text-xs text-[var(--inaya-text-primary)] truncate">{m.email}</div>
                <div className="text-[12px] text-[var(--inaya-text-muted)] font-mono">{ROLE_LABELS[m.role]} · {m.status === "active" ? "Active" : ["revoked", "restricted"].includes(m.status) ? (m.status === "revoked" ? "Removed" : "Blocked") : "Invited"}</div>
              </div>
              {m.email !== email && !["revoked", "restricted"].includes(m.status) && (ownMembership?.role === "owner" || (ownMembership?.role === "admin" && m.role === "member")) && (
                <div className="flex items-center gap-2 shrink-0 ml-2">
                  {m.role !== "owner" && <select aria-label={`Role of ${m.email}`} value={m.role} disabled={changing === m.email} onChange={(e) => changeMember(m, "PATCH", e.target.value)} className="bg-[var(--inaya-surface)] border border-[var(--inaya-overlay-10)] rounded-lg px-2 py-1.5 text-[12px] text-[var(--inaya-text-primary)]"><option value="member">Member</option><option value="admin">Admin</option></select>}
                  <button type="button" aria-label={`${m.status === "active" ? "Remove" : "Cancel the invitation of"} ${m.email}`} disabled={changing === m.email} onClick={() => changeMember(m, "DELETE")} className="text-[12px] font-bold text-red-400 px-2 py-1.5 rounded-lg hover:bg-red-500/10 disabled:opacity-40">{changing === m.email ? "Saving…" : m.status === "active" ? "Remove" : "Cancel"}</button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
