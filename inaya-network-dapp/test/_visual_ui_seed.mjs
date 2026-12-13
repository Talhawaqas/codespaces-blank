// test/_visual_ui_seed.mjs -- throwaway data for the Visual Support browser pass (TEST database only): an "Inaya support"
// desk with screenshots switched on, and a customer company whose owner uses Help. Prints SEED {...}; cleans up on exit.
import { setup, makeSupportOrg, cleanup, cookieFor, c, RUN, created } from "./_support-fixtures.mjs";
import { updateSettings } from "../src/lib/support/settings.js";

await setup();
const D = await makeSupportOrg("vsui", { settings: { signup: "open" } });
await updateSettings({ orgId: D.oid, patch: { visual: { enabled: true, aiEnabled: true, videoEnabled: true } }, actorEmail: D.owner.email });
const now = new Date().toISOString();
const cust = (await c.orgs.insertOne({ name: "Gamma Traders", plan: "business", createdAt: now })).insertedId; created.orgIds.push(cust);
const owner = `vsui-${RUN}-owner@example.com`;
await c.orgMembers.insertOne({ orgId: cust, email: owner, role: "owner", departmentIds: [], status: "active", createdAt: now, joinedAt: now });
console.log("SEED " + JSON.stringify({ desk: D.oid, cust: String(cust), owner: await cookieFor(owner), agent: await cookieFor(D.agent.email) }));
const stop = async () => { await cleanup(); process.exit(0); };
process.on("SIGTERM", stop); process.on("SIGINT", stop);
setInterval(() => {}, 1 << 30);
