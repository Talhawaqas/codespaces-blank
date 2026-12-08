// app/api/orgs/nas/appliances/[applianceId]/identity/route.js -- identity status and directory sign-in
// (Active Directory / LDAP); thin wrapper over src/lib/nas/users.js. Passwords pass through to the appliance only.

import { nasRoute } from "../../../_lib.js";
import { getDirectory, joinDirectory, leaveDirectory } from "../../../../../../../lib/nas/users.js";

export const GET = nasRoute(async ({ orgId, membership, query, params }) => getDirectory({ orgId, applianceId: params.applianceId, membership, check: query.check === "1", user: query.user }));
export const POST = nasRoute(async ({ orgId, membership, email, params, body }) => joinDirectory({ ...body, orgId, applianceId: params.applianceId, membership, actorEmail: email }));
export const DELETE = nasRoute(async ({ orgId, membership, email, params, body }) => leaveDirectory({ orgId, applianceId: params.applianceId, adminUser: body.adminUser, password: body.password, membership, actorEmail: email }));
