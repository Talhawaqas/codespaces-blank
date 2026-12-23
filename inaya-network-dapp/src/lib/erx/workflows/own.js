// src/lib/erx/workflows/own.js -- one workflow per record type for the rules a company makes itself (own.js, own-sources.js).
// A case is one rule and one record. Nothing here knows a particular module: the source says where the records are and who sees them.
import { SOURCES, collectionOf, fieldsOf, recipient, any } from "../own-sources.js";
import { ownKey, ownRules, loadRule, queryOf, lookups, nameOf, sayCondition, valueText, valuesFor, fill } from "../own.js";
import { writtenBy } from "../mail.js";
import { twinOf, twinCommand } from "../twin.js";
import { watch, mayTell, leads, sid, oid, clean, plural } from "./build.js";

const NEEDS = { crm: { entitlement: "inventory" }, procurement: { entitlement: "inventory" }, inventory: { entitlement: "inventory" }, hr: { entitlement: "hr" }, pos: { feature: "FEATURE_COMMERCE" }, manageOrders: { feature: "FEATURE_MANAGE_ORDERS" }, regulated: { vertical: "regulated" }, health: { vertical: "healthcare" }, legal: { vertical: "legal" }, government: { vertical: "government" }, education: { vertical: "education" }, hospitality: { vertical: "hospitality" }, financial: { vertical: ["financial", "private_capital"] }, apiKeys: { entitlement: "apiAccess" } };
const split = (key) => { const [r, id] = String(key || "").split(":"); return { r, id }; };

/** Up to `limit` matching records, rule after rule, starting where the last pass stopped. */
async function matching(src, x, limit = 200) {
  const fields = await fieldsOf(x.orgId, src); const c = await collectionOf(src); const out = []; const one = x.caseKey ? split(x.caseKey) : null; let next = null;
  const rules = one ? [await loadRule(x.orgId, one.r)].filter((r) => r && r.on && r.source === src.key) : await ownRules(x.orgId, { source: src.key, onlyOn: true }); const from = !one && x.cursor ? split(x.cursor) : null;
  for (const rule of rules) {
    if (from && sid(rule._id) < from.r) continue; const q = queryOf({ orgId: x.orgId, src, rule, fields, today: x.today }); if (!q) continue; const room = limit - out.length; if (room <= 0) { next = `${sid(rule._id)}:`; break; }
    if (one) q.$and.push({ _id: oid(one.id) }); else if (from && sid(rule._id) === from.r && from.id) q.$and.push({ _id: { $gt: oid(from.id) } });
    const rows = await c.find(q).sort({ _id: 1 }).limit(one ? 1 : room).toArray(); for (const row of rows) out.push({ _id: `${sid(rule._id)}:${sid(row._id)}`, rule, row }); if (!one && rows.length === room) { next = `${sid(rule._id)}:${sid(rows.at(-1)._id)}`; break; }
  }
  return { rows: out, next, fields };
}
const stateOf = (src, fields, row, now) => fields.filter((f) => !["createdAt", "updatedAt"].includes(f.key)).slice(0, 6).map((f) => [f.label, valueText(f, row, now)]).filter(([, v]) => v);

const forSource = (src) => {
  const lead = src.audience === any; return watch({
    key: ownKey(src.key), module: src.module, modules: [src.module], own: true, source: src.key, ...(NEEDS[src.module] || {}), scope: src.dept || src.deptVia ? "department" : src.branch ? "branch" : "company", audience: src.audience, approver: src.approver || (lead ? leads : src.audience), doer: src.audience, sensitive: !!src.hush, recordType: src.key.toUpperCase(),
    label: `Your rules: ${src.many.toLowerCase()}`, about: `Rules you made yourself about ${src.many.toLowerCase()}.`, trigger: "A record fits your conditions", owner: "Whoever made the rule", confirmBy: "either", recheckHours: 720, cancelledIsFine: true, done: "The record no longer fits the rule, or the person says it is done", nothing: "The record itself isn't changed.", leave: "Nothing happens for this record",
    from: async (x) => { const m = await matching(src, x); x.fields = m.fields; return m; },
    prepare: async (rows, x) => ({ names: await lookups({ orgId: x.orgId, src, rows: rows.map((r) => r.row) }), me: await writtenBy(x.orgId) }),
    async each({ rule, row }, x, { names, me }) {
      const name = nameOf(src, row, names); const step = rule.step; const words = rule.conditions.map((c) => sayCondition(c, x.fields)).join(" and "); const to = step.type === "email" ? await recipient({ orgId: x.orgId, source: src.key, recordId: sid(row._id), row }) : null; const values = valuesFor({ src, fields: x.fields, row, name, company: me.company, person: to?.name, now: x.now }); const place = { view: src.module, section: src.section, id: sid(row._id) };
      const f = { dept: src.dept ? row[src.dept] : names.get(`dept:${sid(row._id)}`) || null, branch: src.branch ? row[src.branch] : null, who: (step.type === "task" && step.person) || (src.person ? row[src.person] : null) || null, at: row.createdAt || null, priority: step.priority || "MEDIUM", label: name, link: place, title: `${rule.name}: ${name}`, summary: `${words}.`, facts: [["Your rule", rule.name, words], ...stateOf(src, x.fields, row, x.now)], material: { ownRule: sid(rule._id), version: rule.version, alone: !!rule.alone }, inputs: { ownRule: sid(rule._id) } };
      if (step.type === "task") return { ...f, task: { title: fill(step.title, values) || `${rule.name}: ${name}`, description: fill(step.text, values) || `${words}.`, due: step.due, priority: step.priority } };
      if (step.type === "notify") return { ...f, command: async (who) => { const list = await mayTell(x, { audience: src.audience, dept: sid(f.dept) || null }, [...step.to, ...(step.owner && who ? [who] : [])]); return list.length ? { type: "people.notify", args: { to: list, title: clean(`${rule.name}: ${name}`, 200), body: clean(fill(step.text, values) || `${words}.`, 1000), urgent: false, view: place.view, section: place.section, recordId: place.id } } : null; }, ...said("Tell people in Inaya", [step.to.length ? `A message to ${plural(step.to.length, "person", "people")}${step.owner ? " and the person responsible" : ""}` : "A message to the person responsible", "They open the record from the message"], "One message in Inaya. The record itself isn't changed.", f) };
      if (step.type === "whatif") { const q = await twinOf(x.orgId, src.key, sid(row._id)); return q ? { ...f, command: twinCommand(q, { view: place.view, section: place.section, recordId: place.id }), ...said("Run a What-If check", [q.ask, "The answer is saved in What-If Studio"], "Inaya looks at the linked records and tells you what would be hit. Nothing is changed.", f) } : null; }
      if (step.type === "automation") return { ...f, command: { type: "automation.start", args: { workflowId: step.automationId, name: step.automationName, input: { rule: rule.name, module: src.module, record: { type: src.key, id: sid(row._id), name, ...(src.hush ? {} : Object.fromEntries(x.fields.map((k) => [k.key, valueText(k, row, x.now)]).filter(([, v]) => v !== null))) } } } }, ...said(`Start "${step.automationName}"`, [`Your automation "${step.automationName}" runs once`, "It gets the details of this record"], "Your own automation is started once for this record. What it does is set in Automations.", f) };
      if (!to) return null; // no address, or they asked not to be written to
      const message = { to: to.email, subject: clean(fill(step.subject, values), 200), text: fill(step.text, values).slice(0, 5000), replyTo: me.replyTo }; f.message = message;
      return { ...f, message: undefined, command: { type: "message.send", args: { source: src.key, ...message, company: me.company, name, view: place.view, section: place.section, recordId: place.id } }, ...said("Send the email", [`One email to ${to.email}`, "You read the exact words first"], "The email is sent once, exactly as you read it here.", f) };
    },
    async resolution(ctx) {
      const { r, id } = split(ctx.caseKey); const rule = await loadRule(ctx.orgId, r); if (!rule || !rule.on) return { state: "RULE_OFF", label: "Rule switched off", detail: "The rule that asked for this was changed or removed.", achieved: null };
      const row = await (await collectionOf(src)).findOne({ _id: oid(id), orgId: ctx.o }, { projection: { deletedAt: 1 } }); return !row || row.deletedAt ? { state: "GONE", label: "Record removed", detail: "The record this was about was deleted.", achieved: null } : null;
    },
  });
};
const said = (label, after, expected, f) => ({ preview: { before: [f.title, "Nothing has been done yet"], after, ...(f.message ? { message: f.message } : {}) }, expected, alternatives: [{ key: "do", chosen: true, label, detail: after[0] }, { key: "leave", label: "Leave it", detail: "Nothing happens for this record" }] });
export const OWN = SOURCES.map(forSource);
