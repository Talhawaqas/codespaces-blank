// app/api/orgs/actions/[[...path]]/route.js -- ERX (beta: FEATURE_ERX, off by default).
//   GET  inbox (?tab=waiting|tracking|done|observed &module)   GET module (?module)   GET find (?q)
//   GET  settings   GET rules   GET cases   GET measures (?days)   GET register   GET {id}
//   POST scan   POST {id}/approve { version, contentHash?, override? }   POST {id}/dismiss { version, reasonCode, note? }
//   POST {id}/change { version, quantity, note? }   POST {id}/explain   POST {id}/whatif   POST {id}/close { note? }   POST candidate { workflow, caseKey, command? }
//   POST settings { workflow | "*", mode?, paused?, approver?, locations?, config? }   POST stop { on, reason? }   POST rule-managers { emails }
//   POST phone { token, platform, on? }   (this phone gets the lock-screen messages of the signed-in person)
//   GET  own   GET own/values (?source &field)   POST own { source, name, conditions, step, alone?, perDay?, on? }   POST own/try   POST own/{id}   POST own/{id}/remove   (rules the company makes itself)
//   POST wording { rounds: [{ round, subject, text }] }   (approves the words of the payment reminders)
//   POST rules { workflow, ...scope, perAction, perDayCount, ... }   POST rules/{RULE-0001}/end   POST demo { step }   (demo: a presenter's own demo copy only)
// Session + membership first; the company always comes from the membership check, never from the action or a client's word.
import { NextResponse } from "next/server";
import { ensureOrgIndexes, requireMembership } from "../../../../../lib/orgs.js";
import { requireFeature } from "../../../../../lib/featureFlags.js";
import { slidingWindowCheck } from "../../../../../lib/rateLimit.js";
import * as E from "../../../../../lib/erx/engine.js";
import * as I from "../../../../../lib/erx/inbox.js";
import * as P from "../../../../../lib/erx/policies.js";
import { badInput } from "../../../../../lib/badInput.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const json = (d, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });
async function ctx(req, orgId) {
  if (!orgId) return { error: json({ error: "orgId is required." }, 400) };
  await ensureOrgIndexes(); const auth = await requireMembership(req, orgId); if (auth.error) return { error: json({ error: auth.error }, auth.status) };
  const off = await requireFeature("FEATURE_ERX", orgId); if (off) return { error: json({ error: off.error, code: "OFF" }, off.status) };
  return { orgId, membership: { ...auth.membership, email: auth.session.email }, email: auth.session.email };
}
const out = async (r, c) => { if (!r?.error) return json(r?.proposal ? { action: (await I.detail({ orgId: c.orgId, membership: c.membership, proposalId: String(r.proposal._id) })).action, receipt: r.receipt ? { number: r.receipt.number, link: r.receipt.link } : null, duplicate: !!r.duplicate } : r);
  const d = r.proposal ? (await I.detail({ orgId: c.orgId, membership: c.membership, proposalId: String(r.proposal._id) })).action || null : undefined; return json({ error: r.error, ...(r.code ? { code: r.code } : {}), ...(d ? { action: d } : {}) }, r.status || 400); };

export async function GET(req, { params }) {
  params = await params; const seg = params.path || []; const path = seg.join("/");
  try {
    const qs = new URL(req.url).searchParams; const c = await ctx(req, qs.get("orgId")); if (c.error) return c.error; const { orgId, membership } = c;
    if (!path || path === "inbox") return json(await I.inbox({ orgId, membership, tab: qs.get("tab") || "waiting", module: qs.get("module") }));
    if (path === "module") return json(await I.moduleActions({ orgId, membership, module: String(qs.get("module") || "") }));
    if (path === "find") return out(await I.findByReceipt({ orgId, membership, q: qs.get("q") }), c);
    if (path === "settings") return json(await I.settingsView({ orgId, membership }));
    if (path === "register") return out(await I.registerView({ orgId, membership }), c);
    if (path === "cases") return json(await (await import("../../../../../lib/erx/process.js")).processes({ orgId, membership }));
    if (path === "rules") return json(await P.listPolicies({ orgId }));
    if (path === "own" || path === "own/values") { const O = await import("../../../../../lib/erx/own.js"); return out(await (path === "own" ? O.ownView({ orgId, membership, email: c.email }) : O.choicesOf({ orgId, membership, source: qs.get("source"), field: qs.get("field") })), c); }
    if (path === "measures") return out(await I.metrics({ orgId, membership, days: qs.get("days") }), c);
    if (seg.length === 1) return out(await I.detail({ orgId, membership, proposalId: seg[0] }), c);
    return json({ error: "Not found." }, 404);
  } catch (err) { const bad = badInput(err); if (bad) return bad; console.error("orgs/actions GET failed:", err?.name || "error", err?.message); return json({ error: "Could not load actions." }, 500); }
}

export async function POST(req, { params }) {
  params = await params; const seg = params.path || []; const path = seg.join("/");
  try {
    let b = {}; try { b = (await req.json()) ?? {}; } catch { return json({ error: "Send JSON." }, 400); }
    const c = await ctx(req, b.orgId); if (c.error) return c.error; const { orgId, membership, email } = c; const base = { orgId, membership, email };
    if (path === "scan") { const rl = await slidingWindowCheck({ action: "action-scan", key: String(orgId), max: 12, windowMs: 60000 }); if (!rl.allowed) return json({ error: "Just checked. Try again in a minute." }, 429); const r = await E.scanCompany({ orgId }); const { errors = [], byWorkflow: _b, ...rest } = r; return json({ ...rest, problems: errors.length }); }
    if (path === "settings") return out(await I.saveSettings({ ...base, input: b }), c);
    if (path === "stop") return out(await I.setStop({ ...base, on: b.on === true, reason: b.reason }), c);
    if (path === "rule-managers") return out(await I.setPolicyManagers({ ...base, emails: b.emails }), c);
    if (path === "wording") return out(await I.saveWording({ ...base, input: b }), c);
    if (path === "rules") return out(await P.createPolicy({ ...base, input: b }), c);
    if (seg[0] === "rules" && seg[2] === "end") return out(await P.endPolicy({ ...base, policyId: seg[1] }), c);
    if (seg[0] === "own") { const O = await import("../../../../../lib/erx/own.js"); const { orgId: _o, ...input } = b;
      if (path === "own") return out(await O.saveRule({ ...base, input }), c); if (path === "own/try") return out(await O.tryRule({ ...base, input }), c);
      if (seg.length === 2) return out(await O.saveRule({ ...base, id: seg[1], input }), c); if (seg.length === 3 && seg[2] === "remove") return out(await O.removeRule({ ...base, id: seg[1] }), c); return json({ error: "Not found." }, 404); }
    if (path === "phone") { const { registerPushToken } = await import("../../../../../lib/ops/core.js"); return out(await registerPushToken({ orgId, membership, token: b.token, platform: b.platform, unregister: b.on === false }), c); }
    if (path === "candidate") { const { orgId: _o, ...input } = b; return out(await I.candidate({ ...base, input }), c); }
    if (path === "demo") { const { demoStep } = await import("../../../../../lib/erx/demo.js"); return out(await demoStep({ ...base, step: b.step }), c); }
    if (seg.length === 2) { const x = { ...base, proposalId: seg[0], version: b.version };
      if (seg[1] === "approve") return out(await E.approve({ ...x, contentHash: b.contentHash || null, override: b.override || null }), c);
      if (seg[1] === "dismiss") return out(await E.dismiss({ ...x, reasonCode: b.reasonCode, note: b.note }), c);
      if (seg[1] === "change") return out(await E.requestChange({ ...x, quantity: b.quantity, note: b.note }), c);
      if (seg[1] === "close") return out(await E.closeFailed({ ...x, note: b.note }), c);
      if (seg[1] === "whatif") { const rl = await slidingWindowCheck({ action: "action-whatif", key: `${orgId}:${email}`, max: 20, windowMs: 60000 }); if (!rl.allowed) return json({ error: "Too many requests. Try again in a minute." }, 429); return out(await I.whatIf(x), c); }
      if (seg[1] === "explain") { const rl = await slidingWindowCheck({ action: "action-explain", key: `${orgId}:${email}`, max: 20, windowMs: 60000 }); if (!rl.allowed) return json({ error: "Too many requests. Try again in a minute." }, 429); return out(await I.explain({ ...x }), c); } }
    return json({ error: "Not found." }, 404);
  } catch (err) { const bad = badInput(err); if (bad) return bad; console.error("orgs/actions POST failed:", err?.name || "error", err?.message); return json({ error: "Could not do that. Nothing was changed, or it is being checked: open the action to see." }, 500); }
}
