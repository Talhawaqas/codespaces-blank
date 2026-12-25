// src/lib/erx/workflows/code.js -- Inaya Code in ERX (DevOps SOW 8). ERX sees random numbers, a kind, a state, a time and a member: no
// source, no names of projects or branches, no notes, no logs. The link opens the project, where the person's own device shows the rest.
//
// A rule finds something only while the company's yes stands ("Tell ERX" in Inaya Code) and the project is still there. Every check starts
// from the present state of the job or the date, so an old, copied or repeated event can't cause anything. ERX can't deploy, approve a
// deployment or give access: there is no such action. An invoice draft always needs a person, whatever rules a company has.
import { canPrepareFinance } from "../../orgGates.js";
import { codeOf, provenGoal, usable } from "../../code/private/erxEvents.js";
import { mayInvoice } from "../codeLink.js";
import { money } from "../words.js";
import { watch, records, num, plural, canManageOrg, anyone, addDays, on, onAt, hoursSince } from "./build.js";

const CODE = { module: "inayaCode", feature: "FEATURE_INAYA_CODE", entitlement: "inayaCode", scope: "company", audience: canManageOrg, doer: anyone, sensitive: true };
const meta = () => records("_meta"); const link = (repoId) => ({ view: "inayaCode", id: repoId }); const PRIVATE = "Names and logs stay encrypted. Open the project to see them.";
const load = async (x) => codeOf({ orgs: await records("orgs"), orgMembers: await records("orgMembers"), items: await meta(), orgId: x.orgId, _id: x.o });
const code = async (x) => { if (!x.memo.has("code")) x.memo.set("code", await load(x)); return x.memo.get("code"); };
/** The jobs behind the events, as they are now. A job of another company or a project that is gone is left out. */
async function jobs(x, types) {
  const c = await code(x); if (!c) return null; const items = await meta(); const ev = await usable(items, x.orgId, types, x.now); if (!ev.length) return [];
  const l = await items.find({ _id: { $in: [...new Set(ev.map((e) => `codeJob:${e.id}`))] }, kind: "codeJob" }).toArray(); const by = new Map(l.map((j) => [j.id, j])); return ev.map((e) => ({ e, j: by.get(e.id) })).filter(({ e, j }) => j && String(j.orgId) === String(x.orgId) && j.repoId === e.repoId && c.repos.has(e.repoId));
}
const gone = async (x) => !(await load(x));
const OFF = { state: "SWITCHED_OFF", label: "Not checked any more", detail: "Inaya Code doesn't tell ERX about this any more.", achieved: null };

const buildFailed = watch({
  ...CODE, key: "code.build_failed", label: "A build or deployment failed", owner: "Owner or admin", recordType: "CODE_JOB", about: "Makes sure somebody looks at a failed build, test, scan or deployment in Inaya Code.", trigger: "The last try of a task failed", done: "The same task passed", nothing: "Nothing is built or deployed again.", leave: "The task stays failed until somebody starts it again",
  from: async (x) => {
    const l = await jobs(x, ["build.failed", "deploy.failed"]); if (!l) return null; const items = await meta(); const first = new Map(); for (const { j } of l) { const k = `${j.repoId}-${j.check}`; if (j.state === "failed" && (!first.has(k) || first.get(k).createdAt < j.createdAt)) first.set(k, j); }
    // the same task passed since then: done, whatever failed before
    const passed = await items.find({ kind: "codeJob", orgId: x.o, state: "succeeded", check: { $in: [...first.values()].map((j) => j.check) } }).sort({ createdAt: -1 }).limit(2000).toArray(); const rows = [...first].filter(([, j]) => !passed.some((p) => p.repoId === j.repoId && p.check === j.check && p.createdAt > j.createdAt)); return { rows: rows.map(([_id, j]) => ({ _id, j })) };
  },
  each: async ({ j }, x) => { const deploy = j.type === "deploy"; const c = await code(x); const who = c.emailOf(j.by, j.repoId); return { who, at: j.endedAt, priority: deploy ? "HIGH" : "MEDIUM", label: deploy ? "Deployment" : "Build", link: link(j.repoId), title: deploy ? "A deployment in Inaya Code failed" : "A build in Inaya Code failed", summary: `${deploy ? "Nobody knows how far it came, and it isn't repeated by itself. Look at the server first." : "The task has to be looked at before the change can go on."} ${PRIVATE}`, facts: [["Failed", onAt(j.endedAt, x)], ["Started by", who || "somebody who can't open the project any more"], ["Reason", { lost: "The machine disappeared", machine: "The machine was removed" }[j.reason] || "The task itself failed"]], task: { title: deploy ? "Look at the failed deployment in Inaya Code" : "Look at the failed build in Inaya Code", due: deploy ? 0 : 1 }, material: { kind: j.type } }; },
  resolution: async (x) => ((await gone(x)) ? OFF : null),
});

const releaseWaiting = watch({
  ...CODE, key: "code.release_waiting", label: "A deployment waits for a yes or no", owner: "Owner or admin", recordType: "CODE_DEPLOYMENT", about: "Reminds an owner or admin of a deployment in Inaya Code that nobody has decided about.", trigger: "Asked for some hours ago, still no decision", config: [num("hours", "Hours to wait first", 4, 0, 72)], done: "Somebody said yes or no", nothing: "ERX can't approve a deployment. That happens in Inaya Code only.", leave: "It ends by itself 3 days after it was asked for",
  from: async (x) => { const l = await jobs(x, ["release.waiting"]); return l && { rows: l.filter(({ j }) => j.type === "deploy" && j.state === "approval" && j.until > x.now.toISOString() && hoursSince(j.createdAt, x.now) >= x.get("hours")).map(({ j }) => ({ _id: j.id, j })) }; },
  each: async ({ j }, x) => { const c = await code(x); const asked = c.emailOf(j.by, j.repoId); const boss = [...c.people.values()].filter((m) => canManageOrg(m) && m.email !== asked).sort((a, b) => (b.role === "owner") - (a.role === "owner"))[0]; return { who: boss?.email, at: j.createdAt, priority: "HIGH", label: "Deployment", link: link(j.repoId), title: "A deployment in Inaya Code waits for a decision", summary: `It starts only after a yes in Inaya Code. ${PRIVATE}`, facts: [["Asked for", onAt(j.createdAt, x)], ["By", asked || "somebody who can't open the project any more"], ["Ends without a decision", onAt(j.until, x)]], task: { title: "Say yes or no to the deployment in Inaya Code", due: 0 }, material: { until: j.until } }; },
  resolution: async (x) => { if (await gone(x)) return OFF; const j = await (await meta()).findOne({ _id: `codeJob:${x.caseKey}`, kind: "codeJob" }); return j?.state === "expired" || (j?.state === "approval" && j.until <= x.now.toISOString()) ? { state: "RAN_OUT", label: "It ran out", detail: "Nobody decided in time, so it wasn't deployed.", achieved: false } : null; },
});

/** Dates a manager planned and signed. A row whose signature doesn't fit isn't used. */
const goals = async (x, q) => { const c = await code(x); if (!c) return null; const l = await (await meta()).find({ kind: "codeGoal", orgId: String(x.orgId), ...q }).limit(500).toArray(); const rows = []; for (const g of l) if (c.repos.has(g.repoId)) { const said = await provenGoal(g, c.vault); if (said) rows.push({ _id: g.id, g, said }); } return { rows }; };
const goalOver = async (x) => { if (await gone(x)) return OFF; const g = await (await meta()).findOne({ _id: `codeGoal:${x.caseKey}` }); return !g ? { state: "GONE", label: "Date removed", detail: "The date was removed from the project.", achieved: null } : null; };
const planner = async (x, r) => (await code(x)).emailOf(r.said.by, r.g.repoId);

const milestoneOverdue = watch({
  ...CODE, key: "code.milestone_overdue", label: "A project milestone is late", owner: "Owner or admin", recordType: "CODE_MILESTONE", about: "Points out milestones of code projects whose date has passed.", trigger: "Date passed, not marked as reached", config: [num("graceDays", "Days after the date", 0, 0, 60)], done: "The milestone is marked as reached, or has a new date", nothing: "The date isn't moved.",
  from: (x) => goals(x, { type: "milestone", state: "open", due: { $lt: addDays(x.today, -x.get("graceDays")) } }),
  each: async (r, x) => ({ who: await planner(x, r), at: r.g.at, label: "Milestone", link: link(r.g.repoId), title: `A code project milestone was due on ${on(r.g.due, x)}`, summary: `It isn't marked as reached. ${PRIVATE}`, facts: [["Due", on(r.g.due, x)], ["Planned by", (await planner(x, r)) || "somebody who can't open the project any more"]], task: { title: "Finish the late code milestone, or give it a new date", due: 2 }, material: { due: r.g.due } }),
  resolution: goalOver,
});

const securityReview = watch({
  ...CODE, key: "code.security_review", label: "A security review isn't finished", owner: "Owner or admin", recordType: "CODE_SECURITY_REVIEW", about: "Reminds the person who planned a security review of a code project before its date, and after it.", trigger: "Date close or passed, not marked as done", config: [num("daysAhead", "Days before the date", 3, 0, 60)], done: "The review is marked as done, or has a new date", nothing: "Nothing is reviewed for you.",
  from: (x) => goals(x, { type: "security", state: "open", due: { $lte: addDays(x.today, x.get("daysAhead")) } }),
  each: async (r, x) => { const late = r.g.due < x.today; return { who: await planner(x, r), at: r.g.at, priority: late ? "HIGH" : "MEDIUM", label: "Security review", link: link(r.g.repoId), title: late ? `A security review was due on ${on(r.g.due, x)}` : `A security review is due on ${on(r.g.due, x)}`, summary: `It isn't marked as done. ${PRIVATE}`, facts: [["Due", on(r.g.due, x)], ["Planned by", (await planner(x, r)) || "somebody who can't open the project any more"]], task: { title: "Finish the security review of the code project", due: late ? 1 : r.g.due }, material: { due: r.g.due, late } }; },
  resolution: goalOver,
});

const milestoneInvoice = watch({
  ...CODE, key: "code.milestone_invoice", label: "A reached milestone can be invoiced", owner: "Owner or admin", recordType: "CODE_MILESTONE", action: "invoice.draft", audience: (m) => canManageOrg(m) && canPrepareFinance(m), about: "Prepares an invoice draft when a milestone with a customer and an amount is reached.", trigger: "Milestone marked as reached, no invoice for it yet", done: "The draft is in Finance", nothing: "", leave: "No invoice is made",
  from: (x) => goals(x, { type: "milestone", state: "done", map: { $ne: null } }),
  each: async (r, x) => {
    const c = await code(x); if (!r.g.map || !(await provenGoal(r.g, c.vault, { strict: true }))) return null; const made = await (await records("invoices")).findOne({ orgId: x.o, codeMilestoneId: r.g.id, deletedAt: null }, { projection: { _id: 1 } }); if (made) return null; const m = r.g.map; const by = c.people.get(String(r.said.by)); const ok = by && (await mayInvoice({ orgId: x.orgId, member: by, map: m })); if (!ok) return null;
    const sum = money(m.amount, m.currency); const to = ok.contact.name; return { who: by.email, at: r.g.at, dept: m.departmentId, label: to, link: link(r.g.repoId), title: `A milestone for ${to} is reached: ${sum} can be invoiced`, summary: `${by.email} marked it as reached. The draft goes to Finance; nothing is sent to the customer.`, facts: [["Customer", to], ["Amount before tax", sum], ["Text on the invoice", m.text], ["Marked as reached by", by.email], ["Reached", on(r.said.at, x)]],
      command: { type: "invoice.draft", args: { goalId: r.g.id, contactId: m.contactId, departmentId: m.departmentId, currency: m.currency, amount: m.amount, text: m.text, days: m.days } }, preview: { before: ["Milestone reached", "No invoice for it yet"], after: [`An invoice draft for ${to}: ${sum}`, "Not sent. Finance checks it first"] }, expected: "One invoice draft is made. Sending it stays a separate step in Finance.", alternatives: [{ key: "draft", chosen: true, label: "Make the draft", detail: `${sum}, to be paid within ${plural(m.days, "day")}` }, { key: "leave", label: "Leave it", detail: "No invoice is made" }], material: { amount: m.amount, currency: m.currency, contactId: m.contactId } };
  },
  resolution: async (x) => { const o = await goalOver(x); if (o) return o; const i = await (await records("invoices")).findOne({ orgId: x.o, codeMilestoneId: x.caseKey, deletedAt: null }); return i ? { state: "ACHIEVED", label: "Draft made", detail: `Invoice ${i.invoiceNumber} is in Finance.`, achieved: true } : null; },
});

export const CODE_RULES = [buildFailed, releaseWaiting, milestoneOverdue, securityReview, milestoneInvoice];
