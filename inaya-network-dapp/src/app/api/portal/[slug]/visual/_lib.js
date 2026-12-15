// src/app/api/portal/[slug]/visual/_lib.js
// Visual Support for a company's customer portal. The caller is a signed-in customer of THAT portal: the company comes
// from the slug (orgBySlug), the person from the portal session cookie (getPortalUser), and every change needs the
// portal's own X-Portal-Request header (csrfCheck). Files are stored on that company's desk, owned by that customer.
import { ensureOrgIndexes } from "../../../../../lib/orgs.js";
import { orgBySlug } from "../../../../../lib/support/settings.js";
import { getPortalUser } from "../../../../../lib/support/portalAuth.js";
import { csrfCheck } from "../../../../../lib/support/portalApi.js";
import { json } from "../../../../../lib/support/visualRoutes.js";
import { visualHandlers } from "../../../../../lib/support/visualHandlers.js";

export async function portalWho(req, ctx) {
  const csrf = csrfCheck(req); if (csrf) return { res: json({ error: csrf.error, reasonCode: csrf.reasonCode }, csrf.status || 403) };
  await ensureOrgIndexes();
  const { slug } = await ctx.params;
  const org = await orgBySlug(slug);
  if (!org) return { res: json({ error: "This portal does not exist." }, 404) };
  const orgId = String(org.orgId);
  const user = await getPortalUser({ req, orgId });
  if (!user) return { res: json({ error: "Please sign in." }, 401) };
  return { email: user.email, user, desk: { orgId, settings: org.settings }, scope: async () => ({ customerOrgId: null, surface: "portal" }) };
}

export const portalVisual = visualHandlers(portalWho, "portal/visual");
