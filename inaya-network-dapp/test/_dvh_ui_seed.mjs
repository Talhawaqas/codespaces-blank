// Throwaway company for the 30 Dec click-through (version history + CRM screens). Local test DB only.
import { getOrgCollections, ensureOrgIndexes, createSession, SESSION_COOKIE } from "../src/lib/orgs.js";
import { ObjectId } from "mongodb";
await ensureOrgIndexes();
const c = await getOrgCollections();
const now = new Date().toISOString(); const run = Date.now().toString(36);
const email = `dvh-ui-${run}@example.com`; const orgId = new ObjectId();
await c.orgs.insertOne({ _id: orgId, name: `Click Test ${run}`, ownerEmail: email, createdAt: now, plan: "business", subscriptionStatus: "active" });
const departmentId = (await c.departments.insertOne({ orgId, name: "Operations", createdAt: now })).insertedId;
const projectId = (await c.projects.insertOne({ orgId, departmentId, name: "Contracts", createdAt: now, memberEmails: [email] })).insertedId;
await c.orgMembers.insertOne({ orgId, email, role: "owner", status: "active", departmentIds: [departmentId], createdAt: now });
const g = new ObjectId(); const base = { orgId, departmentId, projectId, deletedAt: null, uploadedByEmail: email, status: "DRAFT", accessLevel: "DEPARTMENT", cidAlpha: "x", cidBeta: "y" };
await c.orgDocuments.insertMany([
  { _id: g, ...base, filename: "contract.pdf", version: 1, sizeBytes: 12000, fileHash: `a${run}1`, createdAt: "2026-12-20T10:00:00.000Z" },
  { ...base, filename: "contract.pdf", version: 2, documentGroupId: g, supersedesId: g, sizeBytes: 15000, fileHash: `a${run}2`, createdAt: "2026-12-24T10:00:00.000Z" },
  { ...base, filename: "contract-final.pdf", version: 3, documentGroupId: g, sizeBytes: 18000, fileHash: `a${run}3`, createdAt: "2026-12-28T10:00:00.000Z" },
  { ...base, filename: "notes.txt", version: 1, sizeBytes: 900, fileHash: `b${run}`, createdAt: "2026-12-27T10:00:00.000Z" },
]);
const { sessionToken } = await createSession(email);
console.log("SEED " + JSON.stringify({ orgId: String(orgId), departmentId: String(departmentId), projectId: String(projectId), email, cookie: SESSION_COOKIE, token: sessionToken }));
process.exit(0);
