// src/lib/accessScope.js -- restricted members (owner decision 9 Dec 2026).
//
// A member whose org_members row carries `accessScope` may call ONLY the APIs on that scope's allow-list, whatever their
// role, finance/sales roles or departments would otherwise allow. Checked centrally in requireMembership (orgs.js), so a
// module that forgets its own gate still cannot leak to a restricted member. Fails closed: an unknown scope allows nothing.
//
// "finance_sales_ops": Inaya's Finance & Sales Operations Lead. Works in /ops (and /partners, which uses the sales
// portal's own checks). Never: data rooms, cap table, investor or founder records, settings, members, HR, admin.

// "outside_accountant" and "outside_auditor": somebody from another firm, invited until a date (lib/outsideAccess.js). They see the
// books and the reports, nothing else. The accountant may also prepare entries; approving stays with the company. The auditor only reads.

const READ = new Set(["GET", "HEAD"]);
const OWN = { re: /^\/api\/orgs\/(notifications|mfa|passkeys|step-up|sign-ins)(\/|$)/ }; // their own account
const BOOKS = /^\/api\/orgs\/(finance|erp\/finance|erp\/reports)(\/|$)/;
const LOOK = { re: /^\/api\/orgs\/(departments|features|crm\/contacts|procurement\/suppliers|procurement\/orders|customization|erp\/[a-z]+\/me|erp\/finance)(\/|$)/, readOnly: true };

export const SCOPES = {
  finance_sales_ops: [
    { re: /^\/api\/ops(\/|$)/ },
    { re: /^\/api\/orgs\/finance\/expenses(\/|$)/ },
    { re: /^\/api\/orgs\/finance\/bookkeeper(\/|$)/ },
    { re: /^\/api\/orgs\/finance\/(invoices|payments|reports)(\/|$)/, readOnly: true },
    { re: /^\/api\/orgs\/(notifications|mfa|passkeys|step-up)(\/|$)/ },
  ],
  outside_accountant: [OWN, LOOK, { re: BOOKS }],
  outside_auditor: [OWN, LOOK, { re: BOOKS, readOnly: true }],
};

/** Pure: may this scope call this method + path? */
export function scopeAllows(scope, method, pathname) {
  const rules = SCOPES[scope];
  if (!rules) return false;
  const m = String(method || "GET").toUpperCase();
  return rules.some((r) => r.re.test(pathname || "") && (!r.readOnly || READ.has(m)));
}

/** null when allowed; otherwise the { error, status, code } requireMembership returns. */
export function accessScopeGate(req, membership) {
  if (!membership?.accessScope) return null;
  let pathname = ""; try { pathname = new URL(req.url).pathname; } catch { pathname = ""; }
  if (scopeAllows(membership.accessScope, req.method, pathname)) return null;
  return { error: "This area isn't part of your workspace.", status: 403, code: "ACCESS_SCOPE" };
}
