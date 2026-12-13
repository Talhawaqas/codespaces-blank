// test/customization-studio.test.mjs -- Customization Studio SOW phases B/C: validation, contrast, two-tenant isolation,
// draft/publish/rollback/reset with conflicts, entitlements (white-label, branch kits), import/export, edition terms.
// Test database only; every fixture is removed afterwards.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { getOrgCollections } from "../src/lib/orgs.js";
import * as S from "../src/lib/customization/studio.js";

const RUN = randomUUID().slice(0, 8);
const RED = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
const BLUE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC";
const SVG = `data:image/svg+xml;base64,${Buffer.from("<svg onload=alert(1)></svg>").toString("base64")}`;
const admin = { role: "owner" }, member = { role: "member" };
const made = []; let c; let A, B, ENT, BUS, H;
const mk = async (name, fields = {}) => { const id = (await c.orgs.insertOne({ name: `${name} ${RUN}`, ownerEmail: `o-${RUN}@fixture-shop.co`, createdAt: new Date().toISOString(), ...fields })).insertedId; made.push(id); return String(id); };
const ctx = (orgId, m = admin) => ({ orgId, membership: m, actorEmail: `admin-${RUN}@fixture-shop.co` });

before(async () => {
  c = await getOrgCollections();
  A = await mk("A", { plan: "starter" }); B = await mk("B", { plan: "starter" });
  ENT = await mk("Ent", { plan: "enterprise" }); BUS = await mk("Bus", { plan: "business" }); H = await mk("Clinic", { plan: "professional", vertical: "healthcare" });
});
after(async () => {
  await c.orgs.deleteMany({ _id: { $in: made.map((x) => new ObjectId(x)) } });
  await c.db.collection("org_branding").deleteMany({ orgId: { $in: made.map((x) => new ObjectId(x)) } });
  await c.db.collection("warehouses").deleteMany({ studioTest: RUN });
  await c.db.collection("org_activity").deleteMany({ orgId: { $in: made.map((x) => new ObjectId(x)) } });
});

test("validation: unknown settings, bad colours, protected or unknown modules are refused; text is plain", () => {
  assert.throws(() => S.validateConfig({ brand: { css: "body{}" } }), /Unknown brand setting/);
  assert.throws(() => S.validateConfig({ script: "x" }), /Unknown setting/);
  assert.throws(() => S.validateConfig({ brand: { primary: "red" } }), /#1a73e8/);
  assert.throws(() => S.validateConfig({ brand: { font: "Comic Sans" } }), /Font must be/);
  assert.throws(() => S.validateConfig({ brand: { logoLight: RED } }), /Upload the logo first/);
  assert.throws(() => S.validateConfig({ workspace: { hiddenModules: ["osHome"] } }), /cannot be hidden/);
  assert.throws(() => S.validateConfig({ workspace: { hiddenModules: ["nope"] } }), /Unknown module/);
  assert.throws(() => S.validateConfig({ workspace: { dashboardWidgets: ["iframe"] } }), /Unknown widget/);
  assert.throws(() => S.validateConfig({ terminology: { tax: "Free" } }), /Unknown term/);
  assert.throws(() => S.validateConfig({ schemaVersion: 9 }), /version 9/);
  const { config } = S.validateConfig({ brand: { displayName: "  Acme <script>alert(1)</script>\n Ltd  " }, terminology: { customer: "Client" } });
  assert.equal(config.brand.displayName, "Acme scriptalert(1)/script Ltd");
  assert.equal(config.terminology.customer, "Client");
});

test("contrast: a pale brand colour is adjusted to WCAG AA on each surface; button text picks black or white", () => {
  const t = S.accentTokens("#ffe600", "light");
  assert.ok(S.contrast(t["--inaya-accent"], S.SURFACES.light) >= 4.5); assert.equal(t.adjusted, true);
  const d = S.accentTokens("#1a1a8c", "dark");
  assert.ok(S.contrast(d["--inaya-accent"], S.SURFACES.dark) >= 4.5);
  assert.ok(S.contrast(t["--inaya-accent"], t["--inaya-on-accent"]) >= 4.5);
  const ok = S.accentTokens("#0b6e75", "light"); assert.equal(ok.adjusted, false, "a colour that passes is kept exactly");
  assert.ok(S.validateConfig({ brand: { primary: "#ffe600" } }).warnings.some((w) => /light mode/.test(w)));
});

test("uploads: only real PNG/JPEG/WebP; SVG and mislabelled files refused; stored once per content", async () => {
  await assert.rejects(S.uploadAsset({ ...ctx(A), kind: "logo", dataUrl: SVG }), /PNG, JPEG or WebP/);
  await assert.rejects(S.uploadAsset({ ...ctx(A), kind: "logo", dataUrl: RED.replace("image/png", "image/jpeg") }), /not a valid JPEG/);
  await assert.rejects(S.uploadAsset({ ...ctx(A, member), kind: "logo", dataUrl: RED }), /owner or admin/);
  const a = await S.uploadAsset({ ...ctx(A), kind: "logo", dataUrl: RED }); const again = await S.uploadAsset({ ...ctx(A), kind: "logo", dataUrl: RED });
  assert.equal(a.ref, again.ref);
});

test("two companies: A's draft, published kit and images never reach B", async () => {
  const { ref } = await S.uploadAsset({ ...ctx(A), kind: "logo", dataUrl: RED });
  const { draft } = await S.saveDraft({ ...ctx(A), config: { brand: { displayName: "Alpha Foods", primary: "#0b6e75", logoLight: ref } } });
  assert.equal((await S.effectiveFor({ orgId: A, membership: member })).brand.displayName, null, "a draft is not shown to members");
  assert.equal((await S.effectiveFor({ orgId: A, membership: admin, preview: true })).brand.displayName, "Alpha Foods");
  await assert.rejects(S.effectiveFor({ orgId: A, membership: member, preview: true }), /owner or admin/);
  await S.publishDraft({ ...ctx(A), rev: draft.rev });
  const effA = await S.effectiveFor({ orgId: A, membership: member });
  assert.equal(effA.brand.displayName, "Alpha Foods"); assert.equal(effA.brand.logoLight, RED); assert.equal(effA.version, 1);
  const effB = await S.effectiveFor({ orgId: B, membership: member });
  assert.equal(effB.brand.displayName, null); assert.equal(effB.brand.logoLight, null); assert.equal(effB.tokens, null);
  assert.notEqual(effA.cacheKey, effB.cacheKey);
  await assert.rejects(S.saveDraft({ ...ctx(B), config: { brand: { logoLight: ref } } }), /upload was not found/, "B cannot point at A's image");
});

test("concurrency: a stale draft save and a stale publish are refused; two publishes at once give one version", async () => {
  const s0 = await S.getStudio(ctx(A));
  const d1 = await S.saveDraft({ ...ctx(A), config: { brand: { displayName: "Alpha 2" } }, rev: s0.draft?.rev || 0 });
  await assert.rejects(S.saveDraft({ ...ctx(A), config: { brand: { displayName: "Other" } }, rev: s0.draft?.rev || 0 }), (e) => e.code === "CONFLICT");
  const results = await Promise.allSettled([S.publishDraft({ ...ctx(A), rev: d1.draft.rev }), S.publishDraft({ ...ctx(A), rev: d1.draft.rev })]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.find((r) => r.status === "rejected").reason.status, 409);
  // a draft started on version 2 cannot publish over a version 3 someone else published meanwhile
  const d2 = await S.saveDraft({ ...ctx(A), config: { brand: { displayName: "Draft on v2" } } });
  await S.resetToDefaults(ctx(A));
  await assert.rejects(S.publishDraft({ ...ctx(A), rev: d2.draft.rev }), /was published after this draft/);
  await S.discardDraft(ctx(A));
});

test("history, rollback and reset: every change is a new version; rollback restores exactly; audited", async () => {
  const st = await S.getStudio(ctx(A));
  const v1 = st.history.find((h) => h.version === 1); assert.ok(v1);
  const r = await S.rollbackTo({ ...ctx(A), version: 1 });
  const eff = await S.effectiveFor({ orgId: A, membership: member });
  assert.equal(eff.brand.displayName, "Alpha Foods"); assert.equal(eff.brand.logoLight, RED, "the image survived the reset because history still refers to it");
  assert.equal(r.version, st.published.version + 1);
  await assert.rejects(S.rollbackTo({ ...ctx(A), version: 999 }), /no longer in the history/);
  const log = await c.db.collection("org_activity").distinct("action", { orgId: new ObjectId(A) });
  for (const a of ["CUSTOMIZATION_DRAFT_SAVED", "CUSTOMIZATION_PUBLISHED", "CUSTOMIZATION_ASSET_UPLOADED", "CUSTOMIZATION_DRAFT_DISCARDED"]) assert.ok(log.includes(a), a);
});

test("entitlements: white-label only on Enterprise; downgrade keeps the setting but shows the attribution again", async () => {
  for (const id of [A, ENT]) { const { draft } = await S.saveDraft({ ...ctx(id), config: { brand: { poweredBy: false } }, rev: (await S.getStudio(ctx(id))).draft?.rev || 0 }); await S.publishDraft({ ...ctx(id), rev: draft.rev }); }
  assert.equal((await S.effectiveFor({ orgId: A, membership: member })).brand.poweredBy, true, "Starter keeps Powered by Inaya Network");
  assert.equal((await S.effectiveFor({ orgId: ENT, membership: member })).brand.poweredBy, false);
  await c.orgs.updateOne({ _id: new ObjectId(ENT) }, { $set: { plan: "business" } });
  assert.equal((await S.effectiveFor({ orgId: ENT, membership: member })).brand.poweredBy, true, "after a downgrade");
  assert.equal((await S.getStudio(ctx(ENT))).published.config.brand.poweredBy, false, "the company's setting is kept");
  await c.orgs.updateOne({ _id: new ObjectId(ENT) }, { $set: { plan: "enterprise" } });
  assert.equal((await S.effectiveFor({ orgId: ENT, membership: member })).brand.poweredBy, false, "restored on upgrade");
});

test("branch kits: Business and up; only the company's own branches; applied on top of the company kit", async () => {
  const w = (await c.db.collection("warehouses").insertOne({ orgId: new ObjectId(BUS), name: "Lahore", studioTest: RUN })).insertedId;
  const other = (await c.db.collection("warehouses").insertOne({ orgId: new ObjectId(A), name: "Other", studioTest: RUN })).insertedId;
  await assert.rejects(S.setBranchKit({ ...ctx(A), branchId: String(other), kit: { displayName: "X" } }), /Business and Enterprise/);
  await assert.rejects(S.setBranchKit({ ...ctx(BUS), branchId: String(other), kit: { displayName: "X" } }), /not found in this company/);
  const { ref } = await S.uploadAsset({ ...ctx(BUS), kind: "logo", dataUrl: BLUE });
  const { draft } = await S.saveDraft({ ...ctx(BUS), config: { brand: { displayName: "Beta Retail", accent: "#0b6e75" } } });
  await S.publishDraft({ ...ctx(BUS), rev: draft.rev });
  await S.setBranchKit({ ...ctx(BUS), branchId: String(w), kit: { displayName: "Beta Lahore", accent: "#7a1fa2", logo: ref } });
  const main = await S.effectiveFor({ orgId: BUS, membership: member });
  const br = await S.effectiveFor({ orgId: BUS, membership: member, branchId: String(w) });
  assert.equal(main.brand.displayName, "Beta Retail"); assert.equal(br.brand.displayName, "Beta Lahore");
  assert.equal(br.brand.accent, "#7a1fa2"); assert.equal(br.brand.logoLight, BLUE); assert.notEqual(main.cacheKey, br.cacheKey);
  await S.setBranchKit({ ...ctx(BUS), branchId: String(w), kit: null });
  assert.equal((await S.effectiveFor({ orgId: BUS, membership: member, branchId: String(w) })).brand.displayName, "Beta Retail");
});

test("export / import: a kit moves to another company as a draft, images copied under that company", async () => {
  await S.rollbackTo({ ...ctx(A), version: 1 }); // the kit with the logo
  const bundle = await S.exportConfig(ctx(A));
  assert.equal(bundle.format, "inaya-customization"); assert.ok(Object.keys(bundle.images).length >= 1);
  assert.doesNotMatch(JSON.stringify(bundle), /secret|password|token/i);
  const out = await S.importConfig({ ...ctx(B), bundle, rev: (await S.getStudio(ctx(B))).draft?.rev || 0 });
  assert.equal(out.draft.config.brand.displayName, "Alpha Foods");
  const sB = await S.getStudio(ctx(B)); assert.ok(sB.assets.some((x) => x.ref === out.draft.config.brand.logoLight), "image now belongs to B");
  assert.equal((await S.effectiveFor({ orgId: B, membership: member })).brand.displayName, null, "import never publishes");
  await assert.rejects(S.importConfig({ ...ctx(B), bundle: { format: "other" } }), /not an Inaya customization file/);
  await assert.rejects(S.importConfig({ ...ctx(B), bundle: { ...bundle, images: {} } }), /does not contain/);
});

test("industry edition words and personal preferences: edition sets defaults, company overrides, a person cannot change brand", async () => {
  let e = await S.effectiveFor({ orgId: H, membership: member });
  assert.equal(e.terminology.customer, "Patient"); assert.equal(e.terminology.supplier, "Supplier");
  const { draft } = await S.saveDraft({ ...ctx(H), config: { terminology: { customer: "Client" }, brand: { mode: "light" }, workspace: { hiddenModules: ["meet"], moduleLabels: { notes: "Clinic notes" } } } });
  await S.publishDraft({ ...ctx(H), rev: draft.rev });
  e = await S.effectiveFor({ orgId: H, membership: member, prefs: { mode: "dark", density: "compact", displayName: "Hacked", hiddenModules: [] } });
  assert.equal(e.terminology.customer, "Client"); assert.equal(e.brand.mode, "dark"); assert.equal(e.brand.density, "compact");
  assert.equal(e.brand.displayName, null); assert.deepEqual(e.workspace.hiddenModules, ["meet"]); assert.equal(e.workspace.moduleLabels.notes, "Clinic notes");
  await assert.rejects(S.saveDraft({ ...ctx(H, member), config: {} }), /owner or admin/);
});

test("old Branding logo and colour: carried into a Studio draft once; links and emails use the published kit first", async () => {
  const B2 = await mk("Legacy");
  const { publicBranding, brandFromKit } = await import("../src/lib/branding/branding.js");
  await c.db.collection("org_branding").insertOne({ orgId: new ObjectId(B2), logo: RED, accent: "#1A73E8", portalTitle: "Legacy Portal" });
  // before anything is published, visitors still see the old values
  assert.equal((await publicBranding(B2)).accent, "#1A73E8");
  const s = await S.getStudio(ctx(B2));
  assert.equal(s.draft.config.brand.accent, "#1a73e8"); assert.ok(s.draft.config.brand.logoLight?.startsWith("asset:")); assert.equal(s.published, null);
  // only once: discarding the draft does not bring it back
  await S.discardDraft({ ...ctx(B2) }); assert.equal((await S.getStudio(ctx(B2))).draft, null);
  // a published kit wins on public pages and emails
  const { draft } = await S.saveDraft({ ...ctx(B2), config: { brand: { accent: "#c85014", logoLight: s.draft.config.brand.logoLight } } });
  await S.publishDraft({ ...ctx(B2), rev: draft.rev });
  const pub = await publicBranding(B2);
  assert.equal(pub.accent, "#c85014"); assert.equal(pub.logo, RED); assert.equal(pub.portalTitle, "Legacy Portal");
  assert.equal(brandFromKit(null).logo, null);
  await c.db.collection("org_branding").deleteMany({ orgId: new ObjectId(B2) });
});

test("documents: the published kit's logo and colour are the company's document brand", async () => {
  const D = await mk("Docs");
  const { documentBrand } = await import("../src/lib/branding/branding.js");
  assert.deepEqual(await documentBrand(D), { logo: null, logoDataUrl: null, accent: null, displayName: null });
  const { ref } = await S.uploadAsset({ ...ctx(D), kind: "logo", dataUrl: BLUE });
  const { draft } = await S.saveDraft({ ...ctx(D), config: { brand: { displayName: "Docs Co", accent: "#1a7f37", logoLight: ref } } });
  const before = await documentBrand(D); assert.equal(before.logo, null, "a draft never reaches documents");
  await S.publishDraft({ ...ctx(D), rev: draft.rev });
  const b = await documentBrand(D);
  assert.ok(Buffer.isBuffer(b.logo) && b.logo.length > 0); assert.equal(b.logoDataUrl, BLUE); assert.equal(b.accent, "#1a7f37"); assert.equal(b.displayName, "Docs Co");
});
