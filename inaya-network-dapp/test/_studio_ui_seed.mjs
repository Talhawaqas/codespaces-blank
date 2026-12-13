// test/_studio_ui_seed.mjs -- throwaway companies for the Customization Studio browser pass (TEST database only):
// "Alpha Foods" (Enterprise, published kit with logo, colour, hidden module, labels, a branch) and "Beta Store" (Starter, no kit).
// Prints SEED {...} and stays up until killed (cleans up on exit).
import { readFileSync } from "node:fs";
import { setup, teardown, makeChatOrg, cookieFor, c as cols } from "./_chat-fixtures.mjs";
import * as S from "../src/lib/customization/studio.js";

await setup();
const a = await makeChatOrg("studioa", { people: ["bob"] }); const b = await makeChatOrg("studiob", { people: ["bob"] });
await cols.orgs.updateOne({ _id: a.orgId }, { $set: { plan: "enterprise", name: "Alpha Foods (Pvt) Ltd" } });
await cols.orgs.updateOne({ _id: b.orgId }, { $set: { plan: "starter", name: "Beta Store" } });
const ctx = { orgId: a.oid, membership: { role: "owner" }, actorEmail: a.owner.email };
const logo = `data:image/png;base64,${readFileSync(process.argv[2]).toString("base64")}`;
const { ref } = await S.uploadAsset({ ...ctx, kind: "logo", dataUrl: logo });
const { draft } = await S.saveDraft({ ...ctx, config: { brand: { displayName: "Alpha Foods", accent: "#c85014", logoLight: ref, font: "humanist" }, workspace: { hiddenModules: ["meet"], moduleLabels: { crm: "Customers & leads" } }, terminology: { customer: "Client" } } });
await S.publishDraft({ ...ctx, rev: draft.rev, note: "Launch kit" });
const { ObjectId } = await import("mongodb");
const deptId = new ObjectId(); await cols.departments.insertOne({ _id: deptId, orgId: a.orgId, name: "Sales", createdAt: new Date() });
await cols.crmContacts.insertOne({ orgId: a.orgId, departmentId: deptId, type: "CUSTOMER", name: "Ayesha Khan", email: "ayesha@fixture-shop.co", createdByEmail: a.owner.email, createdAt: new Date(), updatedAt: new Date(), deletedAt: null });
console.log("SEED " + JSON.stringify({ a: a.oid, b: b.oid, ownerA: await cookieFor(a.owner.email), bobA: await cookieFor(a.bob.email), ownerB: await cookieFor(b.owner.email) }));
const stop = async () => { await cols.crmContacts.deleteMany({ orgId: a.orgId }); await cols.departments.deleteMany({ orgId: a.orgId }); await cols.db.collection("org_branding").deleteMany({ orgId: { $in: [a.orgId, b.orgId] } }); await teardown(); process.exit(0); };
process.on("SIGTERM", stop); process.on("SIGINT", stop);
setInterval(() => {}, 1 << 30);
