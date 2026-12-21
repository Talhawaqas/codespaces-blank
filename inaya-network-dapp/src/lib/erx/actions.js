// src/lib/erx/actions.js -- the typed list of things an approved action may do (ERX SOW 4.2, 4.5, 4.6).
//
// Each entry calls the service the screens already use, with the approver's own permissions and a stable operation id, and
// can find its own result again by that id. Nothing outside this list can ever be executed, whoever or whatever asks.
//   validate(args)  strict shape: unknown keys, wrong types and out-of-range numbers are refused
//   execute(...)    -> { receipt } | { error }           find(...) -> receipt | null            read(...) -> outcome
import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { getOrgCollections } from "../orgs.js";
import { canAccessDepartment, canManageOrg } from "../orgGates.js";
import { createTransfer, findTransferByOperation } from "../stock-control/transfers.js";
import { requestFromRecommendation } from "../stock-control/replenish.js";
import { createTaskFromProposal } from "../ai-record-creation.js";
import { ccol, oid, sid, fail, nowIso, memberByEmail } from "./store.js";

const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ""));
const str = (v, max = 200) => typeof v === "string" && v.length > 0 && v.length <= max;
const optional = (f) => (v) => v === undefined || v === null || f(v);
const qty = (v) => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 1e9;
function shape(spec) {
  return (args) => {
    if (!args || typeof args !== "object" || Array.isArray(args)) return "The action has no details.";
    for (const k of Object.keys(args)) if (!spec[k]) return `"${k}" isn't part of this action.`;
    for (const [k, ok] of Object.entries(spec)) if (!ok(args[k])) return `"${k}" is missing or not valid.`;
    return null;
  };
}
const receipt = (type, id, number, link, extra = {}) => ({ type, id: sid(id), number, link, createdAt: nowIso(), ...extra });

const TRANSFER_WORDS = { REQUESTED: ["Requested", "Waiting for someone else to approve it and hold the stock. Nothing has moved."], APPROVED: ["Stock held", "The sending branch has set the stock aside. It hasn't left yet."], DISPATCHED: ["On its way", "The stock left the sending branch. It isn't on the shelf yet."], PARTIALLY_RECEIVED: ["Partly received", "Some of it arrived."],
  RECEIVED: ["Received", "The stock arrived and is counted at the branch."], RECEIVED_WITH_DISCREPANCY: ["Received, with a difference", "It arrived, but some units were short or damaged."], CANCELLED: ["Cancelled", "The transfer was cancelled. Nothing moved."], REVERSED: ["Reversed", "The stock went back to the sending branch."] };

/** Where follow-up tasks live: one "Action follow-ups" project per department. The id is derived, so two workers make one. */
export async function followUpProject({ orgId, departmentId, actorEmail }) {
  const { projects, departments } = await getOrgCollections(); const o = oid(orgId); const now = nowIso();
  let dept = departmentId ? await departments.findOne({ _id: oid(departmentId), orgId: o }) : null;
  if (!dept) dept = await departments.findOne({ orgId: o }, { sort: { createdAt: 1, _id: 1 } });
  if (!dept) { const _id = derived(`${sid(orgId)}:actions-department`); await departments.insertOne({ _id, orgId: o, name: "General", createdAt: now, createdByEmail: actorEmail }).catch(dup); dept = await departments.findOne({ _id, orgId: o }); }
  const _id = derived(`${sid(orgId)}:${sid(dept._id)}:action-follow-ups`); let project = await projects.findOne({ _id, orgId: o });
  if (!project) { await projects.insertOne({ _id, orgId: o, departmentId: dept._id, name: "Action follow-ups", createdAt: now, createdByEmail: actorEmail }).catch(dup); project = await projects.findOne({ _id, orgId: o }); }
  return project;
}
const derived = (s) => new ObjectId(createHash("sha256").update(s).digest("hex").slice(0, 24));
const dup = (e) => { if (e?.code !== 11000) throw e; };

/** Who gets a follow-up: the person named on the record, else the first member with the right role, else the owner. */
export async function responsible({ orgId, email = null, can = null, departmentId = null }) {
  const { orgMembers } = await getOrgCollections(); const fits = (m) => m && (!can || can(m)) && (!departmentId || canAccessDepartment(m, departmentId));
  const named = await memberByEmail(orgId, email); if (fits(named)) return named.email;
  const all = await orgMembers.find({ orgId: oid(orgId), status: "active" }).sort({ joinedAt: 1, _id: 1 }).limit(500).toArray();
  // a person with the role itself comes before owners and admins, who can do everything
  return (all.find((m) => !canManageOrg(m) && can && fits(m)) || all.find((m) => m.role === "owner") || all.find(canManageOrg) || null)?.email || null;
}

export const ACTIONS = {
  "transfer.request": {
    label: "Create a transfer request", record: "transfer request",
    validate: shape({ productId: isId, sku: optional((v) => str(v, 120)), productName: optional((v) => str(v, 300)), unit: (v) => str(v, 40), quantity: qty, fromWarehouseId: isId, fromName: optional((v) => str(v, 200)), toWarehouseId: isId, toName: optional((v) => str(v, 200)), neededBy: optional((v) => /^\d{4}-\d{2}-\d{2}$/.test(v)) }),
    async execute({ orgId, membership, actorEmail, args, operationId, origin }) {
      const r = await createTransfer({ orgId, membership, actorEmail, input: { fromWarehouseId: args.fromWarehouseId, toWarehouseId: args.toWarehouseId, lines: [{ productId: args.productId, quantity: args.quantity }], neededBy: args.neededBy || null, note: `From action ${origin.actionNumber}`, operationId, origin } });
      if (r.error) return r; return { receipt: this.toReceipt(r.transfer), duplicate: !!r.duplicate };
    },
    toReceipt: (t) => ({ ...receipt("STOCK_TRANSFER", t.id, t.number, { view: "inventory", section: "transfers", id: t.id }), createdAt: t.createdAt }),
    async find({ orgId, operationId }) { const t = await findTransferByOperation({ orgId, operationId }); return t ? this.toReceipt(t) : null; },
    async read({ orgId, receipt: rc, args }) {
      const c = await ccol(); const t = await c.findOne({ _id: oid(rc.id), orgId: oid(orgId), kind: "i_transfer" }); if (!t) return { state: "MISSING", label: "Record not found", detail: "The transfer can't be found any more.", closed: true, ok: false };
      const [label, detail] = TRANSFER_WORDS[t.status] || [t.status, ""]; const received = t.lines.reduce((n, l) => n + (l.receivedQty || 0), 0);
      return { state: t.status, label, detail, closed: ["RECEIVED", "RECEIVED_WITH_DISCREPANCY", "CANCELLED", "REVERSED"].includes(t.status), ok: ["RECEIVED", "RECEIVED_WITH_DISCREPANCY"].includes(t.status), predicted: args.quantity, actual: received, by: t.history?.at(-1)?.by || null };
    },
  },

  "purchase.request": {
    label: "Draft a purchase request", record: "purchase request",
    validate: shape({ productId: isId, sku: optional((v) => str(v, 120)), productName: optional((v) => str(v, 300)), unit: (v) => str(v, 40), quantity: qty, warehouseId: isId, warehouseName: optional((v) => str(v, 200)), supplierId: isId, supplierName: optional((v) => str(v, 200)), unitPrice: (v) => typeof v === "number" && v >= 0, currency: optional((v) => /^[A-Z]{3}$/.test(v)) }),
    async execute({ orgId, membership, actorEmail, args, operationId, origin }) {
      const { products } = await getOrgCollections(); const p = await products.findOne({ _id: oid(args.productId), orgId: oid(orgId), deletedAt: null });
      if (!p || !canAccessDepartment(membership, p.departmentId)) return fail("You don't have access to this product's department.", 403);
      const r = await requestFromRecommendation({ orgId, membership, actorEmail, input: { productId: args.productId, quantity: args.quantity, supplierId: args.supplierId, unitPrice: args.unitPrice, warehouseId: args.warehouseId, explanation: `${args.quantity} ${args.unit} for ${args.warehouseName || "the branch"}, from action ${origin.actionNumber}. Check price, currency and supplier before ordering.`, operationId, origin } });
      if (r.error) return r;
      if (!r.created && !r.duplicate) return fail("Someone just opened a purchase request for this product. Nothing was added.", 409, "ALREADY_REQUESTED");
      return { receipt: this.toReceipt(r.request.id), duplicate: !!r.duplicate };
    },
    toReceipt: (id) => receipt("PURCHASE_REQUEST", id, `PR ${sid(id).slice(-6).toUpperCase()}`, { view: "procurement", section: "requests", id: sid(id) }),
    async find({ orgId, operationId }) { const { purchaseRequests } = await getOrgCollections(); const r = await purchaseRequests.findOne({ orgId: oid(orgId), operationId }); return r ? { ...this.toReceipt(r._id), createdAt: r.createdAt } : null; },
    async read({ orgId, receipt: rc, args }) {
      const { purchaseRequests, purchaseOrders } = await getOrgCollections(); const r = await purchaseRequests.findOne({ _id: oid(rc.id), orgId: oid(orgId) });
      if (!r || r.deletedAt) return { state: "MISSING", label: "Deleted", detail: "The purchase request was deleted.", closed: true, ok: false };
      const po = await purchaseOrders.findOne({ orgId: oid(orgId), sourceRequestId: r._id, deletedAt: null });
      if (po?.status === "RECEIVED") return { state: "RECEIVED", label: "Goods received", detail: "The order was delivered and counted.", closed: true, ok: true, predicted: args.quantity };
      if (po) return { state: `ORDER_${po.status}`, label: `Purchase order: ${po.status.toLowerCase().replace(/_/g, " ")}`, detail: "A buyer turned the request into an order.", closed: false };
      const words = { DRAFT: ["Draft", "Waiting for a buyer to check and submit it."], PENDING_APPROVAL: ["Waiting for approval", "Submitted for approval."], APPROVED: ["Approved", "Approved. Not ordered yet."], REJECTED: ["Rejected", "The buyer said no. Nothing was ordered."], CANCELLED: ["Cancelled", "The request was cancelled. Nothing was ordered."] }[r.status] || [r.status, ""];
      return { state: r.status, label: words[0], detail: words[1], closed: ["REJECTED", "CANCELLED"].includes(r.status), ok: false };
    },
  },

  // The hand-over used by most modules: ONE internal task for the responsible person, linked to the record it is about.
  "task.open": {
    label: "Open a task", record: "task", holdsCase: true,
    validate: shape({ title: (v) => str(v, 200), description: optional((v) => str(v, 1500)), assigneeEmail: optional((v) => str(v, 254)), departmentId: optional(isId), dueDate: optional((v) => /^\d{4}-\d{2}-\d{2}$/.test(v)), priority: (v) => ["LOW", "MEDIUM", "HIGH", "URGENT"].includes(v), private: (v) => typeof v === "boolean" }),
    async execute({ orgId, actorEmail, args, operationId, origin }) {
      const project = await followUpProject({ orgId, departmentId: args.departmentId, actorEmail });
      let assignee = args.assigneeEmail || null; const m = await memberByEmail(orgId, assignee);
      if (!m || !canAccessDepartment(m, project.departmentId)) {
        // the responsible person can't open that department's tasks: use a department they are in, so the task reaches them
        const own = m?.departmentIds?.[0]; if (own) { const p2 = await followUpProject({ orgId, departmentId: own, actorEmail }); return this.make({ orgId, project: p2, assignee: m.email, actorEmail, args, operationId, origin }); }
        assignee = await responsible({ orgId });
      }
      return this.make({ orgId, project, assignee, actorEmail, args, operationId, origin });
    },
    async make({ orgId, project, assignee, actorEmail, args, operationId, origin }) {
      const r = await createTaskFromProposal({ orgId, projectId: project._id, title: args.title, description: args.description, priority: args.priority, assigneeEmail: assignee, dueDate: args.dueDate, actorEmail, operationId, origin, visibility: args.private ? "PRIVATE" : null, via: "approved action" });
      if (r.error) return r; return { receipt: this.toReceipt(r.task), duplicate: !!r.duplicate };
    },
    toReceipt: (t) => ({ ...receipt("TASK", t._id, `Task ${sid(t._id).slice(-6).toUpperCase()}`, { view: "tasks", section: null, id: sid(t._id) }), createdAt: t.createdAt, assignee: t.assigneeEmail || null }),
    async find({ orgId, operationId }) { const { tasks } = await getOrgCollections(); const t = await tasks.findOne({ orgId: oid(orgId), operationId }); return t ? this.toReceipt(t) : null; },
    async read({ orgId, receipt: rc }) {
      const { tasks } = await getOrgCollections(); const t = await tasks.findOne({ _id: oid(rc.id), orgId: oid(orgId) }); if (!t || t.deletedAt) return { state: "MISSING", label: "Task deleted", detail: "The task was deleted.", closed: true, ok: false };
      const words = { TODO: ["Task open", "Nobody has started it yet."], IN_PROGRESS: ["In progress", "Someone is working on it."], BLOCKED: ["Blocked", "The person working on it is blocked."], DONE: ["Task done", "Marked done."], CANCELLED: ["Task cancelled", "The task was cancelled."] }[t.status];
      return { state: `TASK_${t.status}`, label: words[0], detail: words[1], closed: ["DONE", "CANCELLED"].includes(t.status), ok: t.status === "DONE", by: t.assigneeEmail || null };
    },
  },
};
export const getAction = (type) => (Object.hasOwn(ACTIONS, type) ? ACTIONS[type] : null);

/** The gate every command passes, whether a rule, a person or the assistant produced it. Returns an error text or null. */
export async function validateCommand({ orgId, command }) {
  const a = getAction(command?.type); if (!a) return "That isn't an action Inaya can take.";
  if (Object.keys(command).some((k) => !["type", "args"].includes(k))) return "The action has fields that don't belong there.";
  const bad = a.validate(command.args); if (bad) return bad;
  const { products, warehouses, suppliers } = await getOrgCollections(); const o = oid(orgId); const x = command.args;
  if (x.productId) { const p = await products.findOne({ _id: oid(x.productId), orgId: o, deletedAt: null }, { projection: { unit: 1, sku: 1 } }); if (!p) return "That product doesn't exist in this company."; if (x.sku && x.sku !== p.sku) return "That product code doesn't exist in this company."; if (x.unit !== (p.unit || "each")) return `This product is counted in ${p.unit || "each"}.`; }
  for (const k of ["fromWarehouseId", "toWarehouseId", "warehouseId"]) if (x[k] && !(await warehouses.findOne({ _id: oid(x[k]), orgId: o }, { projection: { _id: 1 } }))) return "That branch doesn't exist in this company.";
  if (x.supplierId && !(await suppliers.findOne({ _id: oid(x.supplierId), orgId: o }, { projection: { _id: 1 } }))) return "That supplier doesn't exist in this company.";
  if (x.assigneeEmail && !(await memberByEmail(orgId, x.assigneeEmail))) return "That person isn't an active member of this company.";
  return null;
}
