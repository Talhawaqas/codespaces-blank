// src/lib/mcp/changes.js -- AI Gateway "change" tier (owner decisions 28 Nov 2026). An assistant may change records DIRECTLY,
// but only when ALL of these hold:
//   - the company is Enterprise and its admin switched on "Assistants may make changes" (policy.changeTools);
//   - the connection was granted the inaya.change scope;
//   - the person is owner/admin, the area's manager (Finance Controller or manager for finance and procurement, HR manager for
//     leave, Shop manager for stock, Manage Orders manager for work orders; any of those for tasks, CRM and documents);
//   - the person confirms: the first call returns a preview and a confirmation code; only a second call with that code (bound to
//     the same person, connection, tool and arguments, valid 10 minutes) makes the change;
//   - the person is under the cap of 100 AI changes per day.
// Each change runs through Inaya's own workflow function WITH THE PERSON'S OWN MEMBERSHIP (so every existing rule and
// permission check applies), is recorded with its before/after state (calendar_records kind "aig_change") and in the audit
// chain, and can be UNDONE in Inaya by an owner/admin or the area's manager (never by the assistant).
// Excluded by design: payments, refunds, payroll, employee status, permissions, settings and anything not listed here.
import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { getOrgCollections, canManageOrg, toObjectId } from "../orgs.js";
import { ccol, oid, sid, nowIso } from "../commerce/store.js";
import { logOrgActivity } from "../org-activity-log.js";
import { slidingWindowCheck } from "../rateLimit.js";

export const DAILY_CHANGE_CAP = 100;
const CONFIRM_TTL_MS = 10 * 60 * 1000;
const isFinMgr = (m) => ["manager", "controller"].includes(m?.financeRole);
const isAnyMgr = (m) => isFinMgr(m) || m?.hrRole === "manager" || m?.commerceRole === "manager" || m?.opsRole === "manager";
export const AREA_GATE = {
  work: (m) => canManageOrg(m) || isAnyMgr(m), // tasks, CRM, documents
  finance: (m) => canManageOrg(m) || isFinMgr(m),
  hr: (m) => canManageOrg(m) || m?.hrRole === "manager",
  stock: (m) => canManageOrg(m) || m?.commerceRole === "manager",
  ops: (m) => canManageOrg(m) || m?.opsRole === "manager",
};
const AREA_NAME = { work: "an owner, admin or a manager", finance: "an owner, admin, Finance Controller or Finance manager", hr: "an owner, admin or HR manager", stock: "an owner, admin or Shop manager", ops: "an owner, admin or Manage Orders manager" };

// type -> { area, collection (status records), load id arg, run(ctx,args) }
const statusType = (area, col, idArg, fn, actions) => ({ area, col, idArg, actions, run: async (ctx, a) => { const mod = await fn(); return mod.fn({ orgId: ctx.orgId, [mod.key]: a[idArg], action: a.action, membership: ctx.membership, actorEmail: ctx.email, note: `Changed by ${ctx.clientName} for ${ctx.email} (AI Gateway)` }); } });
export const TYPES = {
  task_status: statusType("work", "tasks", "taskId", async () => ({ fn: (await import("../task-workflow.js")).transitionTask, key: "taskId" }), ["start", "block", "resume", "complete", "reopen", "cancel"]),
  deal_stage: statusType("work", "crmDeals", "dealId", async () => ({ fn: (await import("../deal-workflow.js")).transitionDeal, key: "dealId" }), ["advance", "regress", "win", "lose", "reopen"]),
  document_workflow: statusType("work", "orgDocuments", "documentId", async () => ({ fn: (await import("../document-workflow.js")).transitionDocument, key: "documentId" }), ["submit", "revise", "startReview", "approve", "reject", "archive", "restore"]),
  expense_decision: statusType("finance", "expenses", "expenseId", async () => ({ fn: (await import("../expense-workflow.js")).transitionExpense, key: "expenseId" }), ["approve", "reject"]),
  invoice_decision: statusType("finance", "invoices", "invoiceId", async () => ({ fn: (await import("../invoice-workflow.js")).transitionInvoice, key: "invoiceId" }), ["send", "cancel"]), // markPaid records a payment: excluded
  purchase_request_decision: statusType("finance", "purchaseRequests", "requestId", async () => ({ fn: (await import("../purchase-request-workflow.js")).transitionPurchaseRequest, key: "requestId" }), ["approve", "reject"]),
  purchase_order_decision: statusType("finance", "purchaseOrders", "poId", async () => ({ fn: (await import("../purchase-order-workflow.js")).transitionPurchaseOrder, key: "poId" }), ["approve", "reject"]),
  leave_decision: statusType("hr", "leaveRequests", "leaveRequestId", async () => ({ fn: (await import("../leave-workflow.js")).transitionLeaveRequest, key: "leaveRequestId" }), ["approve", "reject"]),
  task_create: { area: "work", run: async (ctx, a) => (await import("../ai-record-creation.js")).createTaskFromProposal({ orgId: ctx.orgId, projectId: a.projectId, title: a.title, description: a.description, priority: a.priority, assigneeEmail: a.assigneeEmail, dueDate: a.dueDate, actorEmail: ctx.email }) },
  task_assign: { area: "work", run: async (ctx, a) => (await import("../ai-record-creation.js")).reassignTaskFromProposal({ orgId: ctx.orgId, taskId: a.taskId, assigneeEmail: a.assigneeEmail, actorEmail: ctx.email }) },
  contact_create: { area: "work", run: async (ctx, a) => (await import("../ai-record-creation.js")).createContactFromProposal({ orgId: ctx.orgId, departmentId: a.departmentId, type: a.type, name: a.name, email: a.email, phone: a.phone, company: a.company, actorEmail: ctx.email }) },
  stock_transfer_request: { area: "stock", run: async (ctx, a) => (await import("../stock-control/transfers.js")).createTransfer({ orgId: ctx.orgId, membership: ctx.membership, actorEmail: ctx.email, input: { fromWarehouseId: a.fromBranchId, toWarehouseId: a.toBranchId, lines: [{ productId: a.productId, quantity: a.quantity }], note: a.note } }) },
  stock_count_start: { area: "stock", run: async (ctx, a) => (await import("../stock-control/counts.js")).createCount({ orgId: ctx.orgId, membership: ctx.membership, actorEmail: ctx.email, input: { warehouseId: a.branchId, scope: a.scope || "FULL", note: a.note } }) },
  work_order_update: { area: "ops", run: async (ctx, a) => (await import("../ops/jobs.js")).updateJob({ orgId: ctx.orgId, membership: ctx.membership, actorEmail: ctx.email, jobId: a.jobId, input: Object.fromEntries(Object.entries({ assigneeEmails: a.assigneeEmails, priority: a.priority, dueAt: a.dueAt }).filter(([, v]) => v !== undefined)) }) },
  work_order_status: { area: "ops", run: async (ctx, a) => (await import("../ops/jobs.js")).transitionJob({ orgId: ctx.orgId, membership: ctx.membership, actorEmail: ctx.email, jobId: a.jobId, action: a.action, reason: a.reason }) },
};

const S = (type, props, required = []) => ({ type: "object", properties: { ...props, confirmCode: { type: "string", description: "Leave empty first: you get a preview and a confirmation code. Call again with the same arguments and that code, after the person confirms, to make the change." } }, required, additionalProperties: false });
const id = (d) => ({ type: "string", description: d });
export const CHANGE_TOOLS = [
  ["change_task_status", "task_status", "Change a task's status (start, block, resume, complete, reopen, cancel).", S("t", { taskId: id("Task ID"), action: { type: "string", enum: TYPES.task_status.actions } }, ["taskId", "action"])],
  ["change_task_create", "task_create", "Create a task in a project.", S("t", { projectId: id("Project ID"), title: { type: "string" }, description: { type: "string" }, priority: { type: "string", enum: ["LOW", "MEDIUM", "HIGH", "URGENT"] }, assigneeEmail: { type: "string" }, dueDate: { type: "string", description: "YYYY-MM-DD" } }, ["projectId", "title"])],
  ["change_task_assign", "task_assign", "Reassign a task to another member.", S("t", { taskId: id("Task ID"), assigneeEmail: { type: "string" } }, ["taskId", "assigneeEmail"])],
  ["change_contact_create", "contact_create", "Create a CRM contact (lead or customer).", S("t", { departmentId: id("Department ID"), type: { type: "string", enum: ["LEAD", "CUSTOMER", "PARTNER", "OTHER"] }, name: { type: "string" }, email: { type: "string" }, phone: { type: "string" }, company: { type: "string" } }, ["departmentId", "name"])],
  ["change_deal_stage", "deal_stage", "Move a CRM deal (advance, regress, win, lose, reopen).", S("t", { dealId: id("Deal ID"), action: { type: "string", enum: TYPES.deal_stage.actions } }, ["dealId", "action"])],
  ["change_document_workflow", "document_workflow", "Move a document through its workflow (submit, revise, startReview, approve, reject, archive, restore).", S("t", { documentId: id("Document ID"), action: { type: "string", enum: TYPES.document_workflow.actions } }, ["documentId", "action"])],
  ["decide_expense", "expense_decision", "Approve or reject an expense.", S("t", { expenseId: id("Expense ID"), action: { type: "string", enum: TYPES.expense_decision.actions } }, ["expenseId", "action"])],
  ["decide_invoice", "invoice_decision", "Send or cancel an invoice. Recording payments is never done by an assistant.", S("t", { invoiceId: id("Invoice ID"), action: { type: "string", enum: TYPES.invoice_decision.actions } }, ["invoiceId", "action"])],
  ["decide_purchase_request", "purchase_request_decision", "Approve or reject a purchase request.", S("t", { requestId: id("Purchase request ID"), action: { type: "string", enum: TYPES.purchase_request_decision.actions } }, ["requestId", "action"])],
  ["decide_purchase_order", "purchase_order_decision", "Approve or reject a purchase order.", S("t", { poId: id("Purchase order ID"), action: { type: "string", enum: TYPES.purchase_order_decision.actions } }, ["poId", "action"])],
  ["decide_leave", "leave_decision", "Approve or reject a leave request.", S("t", { leaveRequestId: id("Leave request ID"), action: { type: "string", enum: TYPES.leave_decision.actions } }, ["leaveRequestId", "action"])],
  ["change_stock_transfer_request", "stock_transfer_request", "Request a stock transfer between two branches (it still has to be approved, shipped and received in Inaya).", S("t", { fromBranchId: id("From branch ID"), toBranchId: id("To branch ID"), productId: id("Product ID"), quantity: { type: "number" }, note: { type: "string" } }, ["fromBranchId", "toBranchId", "productId", "quantity"])],
  ["change_stock_count_start", "stock_count_start", "Start a stock count in a branch.", S("t", { branchId: id("Branch ID"), note: { type: "string" } }, ["branchId"])],
  ["change_work_order", "work_order_update", "Assign technicians, or change the priority or due date of a work/repair order.", S("t", { jobId: id("Work order ID"), assigneeEmails: { type: "array", items: { type: "string" } }, priority: { type: "string", enum: ["LOW", "NORMAL", "HIGH", "URGENT"] }, dueAt: { type: "string" } }, ["jobId"])],
  ["change_work_order_status", "work_order_status", "Move a work/repair order to its next status.", S("t", { jobId: id("Work order ID"), action: { type: "string" }, reason: { type: "string" } }, ["jobId", "action"])],
].map(([name, type, description, inputSchema]) => ({ name, type, tier: "change", scope: "inaya.change", module: { work: "tasks", finance: "finance", hr: "hr", stock: "inventory", ops: "manageOrders" }[TYPES[type].area],
  title: description.replace(/\.$/, ""), inputSchema,
  description: `${description} CHANGES INAYA DATA. Allowed only for ${AREA_NAME[TYPES[type].area]}. First call (no confirmCode) returns a preview and a confirmation code: show the preview to the person and get their explicit confirmation before calling again with the code. Every change is audited and can be undone in Inaya by a manager or admin. Max ${DAILY_CHANGE_CAP} changes per person per day.`,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } }));

// ---------------------------------------------------------------- confirmation codes (stateless, bound to everything)
function key() { const k = process.env.INTEGRATION_ENCRYPTION_KEY || (process.env.NODE_ENV !== "production" ? "inaya-dev-mcp-key" : ""); return createHash("sha256").update(`inaya-mcp-change-confirm|${k}`).digest(); }
const argsHash = (args) => { const { confirmCode, ...rest } = args || {}; return createHash("sha256").update(JSON.stringify(Object.keys(rest).sort().map((k) => [k, rest[k]]))).digest("base64url"); };
export function makeConfirmCode(ctx, tool, args, now = Date.now()) {
  const exp = now + CONFIRM_TTL_MS; const body = `${ctx.grantId}|${ctx.email}|${tool}|${argsHash(args)}|${exp}`;
  return `${exp.toString(36)}.${createHmac("sha256", key()).update(body).digest("base64url").slice(0, 32)}`;
}
export function checkConfirmCode(ctx, tool, args, code, now = Date.now()) {
  const [e, sig] = String(code || "").split("."); const exp = parseInt(e, 36); if (!sig || !Number.isFinite(exp) || exp < now) return false;
  const want = createHmac("sha256", key()).update(`${ctx.grantId}|${ctx.email}|${tool}|${argsHash(args)}|${exp}`).digest("base64url").slice(0, 32);
  const a = Buffer.from(sig), b = Buffer.from(want); return a.length === b.length && timingSafeEqual(a, b);
}

async function current(ctx, type, args) {
  const t = TYPES[type];
  if (type === "work_order_status") { const c = await ccol(); const j = await c.findOne({ _id: oid(args.jobId), orgId: oid(ctx.orgId), kind: "ops_job" }); return j ? { id: sid(j._id), status: j.status, name: j.number || null } : null; }
  if (!t.col) return null;
  const cols = await getOrgCollections(); const doc = await cols[t.col].findOne({ _id: toObjectId(String(args[t.idArg] || "")), orgId: toObjectId(ctx.orgId) }).catch(() => null);
  return doc ? { id: sid(doc._id), status: doc.status, name: doc.title || doc.name || doc.number || doc.invoiceNumber || doc.filename || null } : null;
}

/** Runs a change tool: preview + code first, then (with a valid code) the change itself. */
export async function runChange(ctx, tool, args) {
  const t = TYPES[tool.type];
  if (!t || !ctx.policy?.changeTools || ctx.tier !== "enterprise") return { error: "Your company hasn't allowed AI assistants to make changes.", code: "CHANGES_OFF" };
  if (!AREA_GATE[t.area](ctx.membership)) return { error: `Only ${AREA_NAME[t.area]} can let an assistant make this change.`, code: "NOT_PERMITTED" };
  const before = await current(ctx, tool.type, args);
  if ((t.col || tool.type === "work_order_status") && !before) return { error: "Record not found.", code: "NOT_FOUND" };
  if (!args.confirmCode) return { preview: { change: tool.title, record: before, arguments: Object.fromEntries(Object.entries(args).filter(([k]) => k !== "confirmCode")) }, confirmCode: makeConfirmCode(ctx, tool.name, args), expiresInMinutes: 10, next: "Show this preview to the person. Only if they confirm, call the same tool again with the same arguments plus this confirmCode." };
  if (!checkConfirmCode(ctx, tool.name, args, args.confirmCode)) return { error: "The confirmation code is missing, expired or doesn't match these arguments. Ask for a new preview.", code: "CONFIRMATION_INVALID" };
  const cap = await slidingWindowCheck({ action: "mcp-change", key: `${ctx.orgId}:${ctx.email}`, max: DAILY_CHANGE_CAP, windowMs: 86400000, countRejected: false });
  if (!cap.allowed) return { error: `Daily limit of ${DAILY_CHANGE_CAP} AI changes reached. Use an approval request or make the change in Inaya.`, code: "CHANGE_LIMIT" };
  const { confirmCode, ...clean } = args;
  let res; try { res = await t.run(ctx, clean); } catch (e) { res = { error: "The change couldn't be made.", detail: e?.message }; }
  if (res?.error) return { error: res.error, code: "REFUSED_BY_INAYA" };
  const after = await current(ctx, tool.type, clean);
  const createdId = sid(res?.task?._id || res?.contact?._id || res?.transfer?.id || res?.count?.id || res?.id || null);
  const c = await ccol();
  const rec = { orgId: oid(ctx.orgId), kind: "aig_change", type: tool.type, area: t.area, tool: tool.name, recordId: before?.id || createdId || sid(clean.jobId) || null, args: clean, before: before ? { status: before.status } : (tool.type === "work_order_update" ? await jobSnapshot(ctx, clean.jobId) : null), after: after ? { status: after.status } : null, by: ctx.email, client: ctx.clientName, grantId: ctx.grantId, at: nowIso(), undoneAt: null };
  const ins = await c.insertOne(rec);
  await logOrgActivity({ orgId: toObjectId(ctx.orgId), recordType: "AI_GATEWAY", recordId: ins.insertedId, actorEmail: ctx.email, action: "AI_CHANGE_MADE", previousState: before?.status || null, newState: after?.status || null, metadata: { tool: tool.name, client: ctx.clientName, record: rec.recordId } }).catch(() => {});
  return { done: true, changeId: sid(ins.insertedId), change: tool.title, record: after || { id: rec.recordId }, undo: "A manager or admin can undo this in Inaya: Admin > Integrations > AI Assistants > AI changes." };
}
async function jobSnapshot(ctx, jobId) { const c = await ccol(); const j = await c.findOne({ _id: oid(jobId), orgId: oid(ctx.orgId), kind: "ops_job" }); return j ? { assigneeEmails: j.assigneeEmails || [], priority: j.priority || null, dueAt: j.dueAt || null } : null; }

// ---------------------------------------------------------------- list + undo (Inaya UI only)
export async function listChanges({ orgId, membership, limit = 50 }) {
  const c = await ccol(); const rows = await c.find({ orgId: oid(orgId), kind: "aig_change" }).sort({ at: -1 }).limit(limit).toArray();
  return rows.filter((r) => canManageOrg(membership) || AREA_GATE[r.area]?.(membership) || r.by === String(membership.email).toLowerCase())
    .map((r) => ({ id: sid(r._id), at: r.at, by: r.by, client: r.client, tool: r.tool, area: r.area, recordId: r.recordId, before: r.before, after: r.after, undoneAt: r.undoneAt, undoneBy: r.undoneBy || null, canUndo: !r.undoneAt && (canManageOrg(membership) || !!AREA_GATE[r.area]?.(membership)) }));
}
/** Undo by an owner/admin or the area's manager. Status changes revert only if nothing changed the record since. */
export async function undoChange({ orgId, membership, actorEmail, changeId }) {
  const c = await ccol(); const r = await c.findOne({ _id: oid(changeId), orgId: oid(orgId), kind: "aig_change" });
  if (!r) return { error: "Change not found.", status: 404 }; if (r.undoneAt) return { error: "Already undone.", status: 409 };
  if (!(canManageOrg(membership) || AREA_GATE[r.area]?.(membership))) return { error: `Only ${AREA_NAME[r.area]} can undo this change.`, status: 403 };
  const t = TYPES[r.type]; const cols = await getOrgCollections(); const o = toObjectId(orgId); const now = nowIso();
  if (t.col) {
    const u = await cols[t.col].updateOne({ _id: toObjectId(r.recordId), orgId: o, status: r.after?.status }, { $set: { status: r.before.status, updatedAt: now } });
    if (!u.modifiedCount) return { error: "This record has changed since the AI changed it, so it can't be undone automatically. Change it in Inaya instead.", status: 409 };
  } else if (r.type === "task_create") { await cols.tasks.updateOne({ _id: toObjectId(r.recordId), orgId: o }, { $set: { deletedAt: now } }); }
  else if (r.type === "contact_create") { await cols.crmContacts.updateOne({ _id: toObjectId(r.recordId), orgId: o }, { $set: { deletedAt: now } }); }
  else if (r.type === "task_assign") { return { error: "Reassign the task in Inaya (the previous assignee is shown in the activity log).", status: 409 }; }
  else if (r.type === "stock_transfer_request") { const x = await (await import("../stock-control/transfers.js")).transitionTransfer({ orgId, membership, actorEmail, transferId: r.recordId, action: "cancel", input: { reason: "AI change undone" } }); if (x?.error) return x; }
  else if (r.type === "stock_count_start") { const x = await (await import("../stock-control/counts.js")).transitionCount({ orgId, membership, actorEmail, countId: r.recordId, action: "cancel" }); if (x?.error) return x; }
  else if (r.type === "work_order_status") { const u = await c.updateOne({ _id: oid(r.recordId), orgId: oid(orgId), kind: "ops_job", status: r.after?.status }, { $set: { status: r.before.status, updatedAt: now } }); if (!u.modifiedCount) return { error: "This work order has changed since the AI changed it, so it can't be undone automatically.", status: 409 }; }
  else if (r.type === "work_order_update" && r.before) { const x = await (await import("../ops/jobs.js")).updateJob({ orgId, membership, actorEmail, jobId: r.recordId, input: r.before }); if (x?.error) return x; }
  else return { error: "This change can't be undone automatically. Change it in Inaya instead.", status: 409 };
  await c.updateOne({ _id: r._id }, { $set: { undoneAt: now, undoneBy: actorEmail } });
  await logOrgActivity({ orgId: o, recordType: "AI_GATEWAY", recordId: r._id, actorEmail, action: "AI_CHANGE_UNDONE", previousState: r.after?.status || null, newState: r.before?.status || null, metadata: { tool: r.tool, record: r.recordId } }).catch(() => {});
  return { ok: true };
}
