// src/lib/demoPractice.js -- the practice records of a demo company: everything needed to try the whole ERP without typing
// anything first (45 days of till sales, invoices, bills, a delivery on its way, a recipe with its machine, a project, a van,
// pay, a budget...). Fictional only, and only ever inside a demo copy (demoCompany.js seed). Amounts are fixed, so a written
// guide can say what a person should see. Every group stands alone: one that fails is reported in `missing`, never fatal.
import { ObjectId } from "mongodb";
import { getOrgCollections, toObjectId } from "./orgs.js";
import { ccol, KINDS } from "./commerce/store.js";
import { zonedDateKey, zonedToUtc } from "./engagement/time.js";

const DAY = 86400000; const sid = String; const cents = (n) => Math.round(n * 100);
export const COSTS = { "MLK-1L": 1.6, "YGT-500": 2.4, "BRD-SD": 2.1, "EGG-12": 3.3, "APL-1K": 1.9, "BAN-1K": 1.1, "RIC-5K": 7.6, "OIL-1L": 5.4, "COF-250": 3.8, "TEA-100": 2.2, "WTR-6P": 2, "JCE-1L": 1.9, "DET-2L": 6.1, "DSH-750": 1.5, "TOW-6R": 4.3, "TIS-8R": 4.1 };
export const SALES_DAYS = 45;
// what offices, cafes and families buy together; one basket after the other, so every reset gives the same history
const BASKETS = [[["MLK-1L", 8], ["BRD-SD", 5], ["EGG-12", 4]], [["COF-250", 6], ["TEA-100", 5]], [["APL-1K", 8], ["BAN-1K", 6], ["YGT-500", 7]], [["RIC-5K", 4], ["OIL-1L", 4]], [["DET-2L", 3], ["TOW-6R", 4], ["TIS-8R", 4]], [["JCE-1L", 9], ["WTR-6P", 8]], [["EGG-12", 5], ["BRD-SD", 7], ["MLK-1L", 6], ["JCE-1L", 5]], [["DSH-750", 8], ["BAN-1K", 9]]];
export const PRACTICE = {
  till: "Front till", box: { sku: "BOX-BRK", name: "Breakfast box", price: 24, parts: [["EGG-12", 1], ["BRD-SD", 1], ["JCE-1L", 1], ["COF-250", 1]] }, table: "Packing table",
  invoices: { paid: "INV-2001", part: "INV-2002", draft: "INV-2003" }, project: "Riverside shop refit", van: "Delivery van", fridge: "Walk-in fridge", budget: "Shop budget",
  pay: { "Leila Farouk": 1400, "Tom Becker": 850, "Nadia Rahman": 850, "Carlos Diaz": 900 }, job: "Shop assistant", candidates: ["Ana Costa", "Ben Yusuf"], service: "Coffee machine care",
};

/** Loads every group. Returns the names of the groups that could not be loaded. */
export async function seedPractice({ orgId, ownerEmail, presenter = null, timezone = "America/New_York", now = new Date() }) {
  const c = await getOrgCollections(); const cal = await ccol(); const o = toObjectId(sid(orgId)); const org = await c.orgs.findOne({ _id: o, isDemo: true, ownerEmail: { $regex: "@inaya-demo\\.test$" } }); if (!org) return { missing: ["the practice records"] };
  const owner = await c.orgMembers.findOne({ orgId: o, email: ownerEmail }); const main = await c.warehouses.findOne({ orgId: o }, { sort: { createdAt: 1, _id: 1 } });
  const products = new Map((await c.products.find({ orgId: o }).toArray()).map((p) => [p.sku, p])); const contact = (name) => c.crmContacts.findOne({ orgId: o, name }); const supplier = (name) => c.suppliers.findOne({ orgId: o, name });
  const today = zonedDateKey(now, timezone); const day = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10); const at = (n, hhmm = "11:00") => zonedToUtc(day(n), hhmm, timezone).toISOString();
  const base = { orgId: o, departmentId: main.departmentId, createdByEmail: ownerEmail, deletedAt: null }; const me = { orgId: sid(o), membership: owner, actorEmail: ownerEmail };
  const K = await import("./erp/index.js").then((m) => m.KIT); const must = (r, what) => { if (r?.error) throw new Error(`${what}: ${r.error}`); return r; };
  const add = async (type, values) => must(await K.create(me, type, values), type).item; const act = async (type, id, action, values = {}) => must(await K.act(me, type, id, action, values), `${type} ${action}`);
  const boss = presenter || ownerEmail; const year = Number(today.slice(0, 4));

  const groups = {
    async "till sales"() {
      for (const [sku, cost] of Object.entries(COSTS)) if (products.has(sku)) products.get(sku).costPrice = cost;
      await c.products.bulkWrite(Object.entries(COSTS).map(([sku, costPrice]) => ({ updateOne: { filter: { orgId: o, sku }, update: { $set: { costPrice } } } })));
      const { saveRegister } = await import("./commerce/shifts.js"); const till = must(await saveRegister({ ...me, input: { code: "TILL-1", name: PRACTICE.till, warehouseId: sid(main._id) } }), "till");
      const buyers = [null, "Amira Haddad", null, "Daniel Ortiz", "Mei Lin", null, "Olu Bakare"]; const people = new Map((await c.crmContacts.find({ orgId: o, name: { $in: buyers.filter(Boolean) } }).toArray()).map((p) => [p.name, p._id]));
      const sales = []; const moves = []; const sold = new Map(); const spend = new Map(); let n = 0;
      for (let d = SALES_DAYS; d >= 1; d -= 1) for (let k = 0; k < (new Date(`${day(-d)}T12:00:00Z`).getUTCDay() % 6 === 0 ? 3 : 2); k += 1) {
        const when = at(-d, ["10:20", "13:40", "17:15"][k]); const id = new ObjectId(); n += 1; const saleNumber = `S-${String(n).padStart(6, "0")}`; const lines = BASKETS[(n * 3 + k) % BASKETS.length].map(([sku, quantity]) => {
          const p = products.get(sku); const mv = new ObjectId(); const price = cents(Number(p.unitPrice)); const net = price * quantity; sold.set(sku, (sold.get(sku) || 0) + quantity); moves.push({ _id: mv, orgId: o, productId: p._id, warehouseId: main._id, type: "SALE", delta: -quantity, relatedPurchaseOrderId: null, relatedSaleId: id, unitCost: COSTS[sku], note: `POS ${saleNumber}`, lots: null, actorEmail: ownerEmail, createdAt: when, sku });
          return { productId: p._id, sku, name: p.name, productType: "STOCK", category: null, quantity, unitPriceMinor: price, priceSource: "product", lineDiscountMinor: 0, orderShareMinor: 0, promoMinor: 0, memberMinor: 0, loyaltyMinor: 0, netMinor: net, taxMinor: 0, grossMinor: net, taxCategory: null, taxRate: 0, note: null, unitCost: COSTS[sku], movementId: mv, returnedQty: 0 };
        });
        const total = lines.reduce((s, l) => s + l.netMinor, 0); const who = people.get(buyers[n % buyers.length]) || null; if (who) { const s = spend.get(who) || { n: 0, v: 0 }; spend.set(who, { n: s.n + 1, v: s.v + total, at: when, first: s.first || when }); }
        sales.push({ _id: id, orgId: o, channel: "POS", status: "COMPLETED", saleNumber, idempotencyKey: `demo-history-${n}`, correlationId: `demo_${n}`, departmentId: main.departmentId, warehouseId: main._id, registerId: toObjectId(till.id), shiftId: null, contactId: who, cashierEmail: ownerEmail, cashierRole: "manager", currency: "USD", taxMode: "exclusive", lines,
          totals: { subtotalMinor: total, discountMinor: 0, netMinor: total, taxMinor: 0, totalMinor: total, taxBreakdown: [] }, tenders: [{ method: n % 3 ? "CARD" : "CASH", amountMinor: total, reference: null, manual: true, status: "RECORDED" }], changeMinor: 0, cashRoundingMinor: 0, paidMinor: total, approval: null, notes: null, refundedMinor: 0, refunds: [], exchangeOf: null, deletedAt: null, createdAt: when, completedAt: when, updatedAt: when, promotions: [], member: null, loyalty: null });
      }
      // the shelves keep today's quantities: what was sold is added to the opening count, and every balance runs from there
      const levels = new Map((await c.stockLevels.find({ orgId: o, warehouseId: main._id }).toArray()).map((l) => [sid(l.productId), l.quantity])); const left = new Map(); const opening = [];
      for (const [sku, q] of sold) { const p = products.get(sku); const start = (levels.get(sid(p._id)) || 0) + q; left.set(sku, start); opening.push({ updateOne: { filter: { orgId: o, productId: p._id, warehouseId: main._id, delta: { $gt: 0 } }, update: { $set: { delta: start, balanceAfter: start, unitCost: COSTS[sku], createdAt: at(-SALES_DAYS - 1) } } } }); }
      for (const m of moves) { left.set(m.sku, left.get(m.sku) + m.delta); m.balanceAfter = left.get(m.sku); delete m.sku; }
      await c.stockMovements.bulkWrite(opening); await c.stockMovements.insertMany(moves); await c.salesOrders.insertMany(sales);
      if (spend.size) await c.crmContacts.bulkWrite([...spend].map(([_id, s]) => ({ updateOne: { filter: { _id, orgId: o }, update: { $set: { commerce: { purchaseCount: s.n, spendMinor: s.v, lastPurchaseAt: s.at, firstPurchaseAt: s.first, currency: "USD" } } } } })));
      await cal.updateOne({ orgId: o, kind: KINDS.counter, key: "pos_sale" }, { $max: { value: n } }, { upsert: true });
    },
    async "invoices and expenses"() {
      const [cafe, office] = await Promise.all([contact("Bayview Cafe"), contact("Lakeside Office Park")]); const inv = (who, invoiceNumber, status, issued, items) => { const total = items.reduce((s, i) => s + i.quantity * i.unitPrice, 0); return { _id: new ObjectId(), ...base, contactId: who._id, invoiceNumber, issueDate: at(-issued), dueDate: at(30 - issued), lineItems: items, subtotal: total, taxTotal: 0, total, currency: "USD", status, notes: null, createdAt: at(-issued), updatedAt: at(-issued) }; };
      const list = [inv(office, PRACTICE.invoices.paid, "PAID", 26, [{ description: "Coffee and tea for the office, monthly", quantity: 1, unitPrice: 620 }]), inv(cafe, PRACTICE.invoices.part, "SENT", 14, [{ description: "Fruit and dairy, two weeks", quantity: 2, unitPrice: 410 }]), inv(office, PRACTICE.invoices.draft, "DRAFT", 0, [{ description: "Meeting room snacks", quantity: 6, unitPrice: 35 }])];
      await c.invoices.insertMany(list); await c.payments.insertOne({ ...base, direction: "INCOMING", relatedInvoiceId: list[1]._id, relatedExpenseId: null, relatedPurchaseOrderId: null, amount: 300, currency: "USD", method: "Bank transfer", paymentDate: at(-5), status: "APPROVED", createdAt: at(-5) });
      const ex = (vendor, category, amount, d, status = "APPROVED", description = null) => ({ ...base, vendor, category, amount, currency: "USD", expenseDate: day(-d), description, status, createdAt: at(-d), updatedAt: at(-d) });
      await c.expenses.insertMany([ex("Riverside Property Co.", "Rent", 900, 40), ex("Riverside Property Co.", "Rent", 900, 10), ex("City Power", "Utilities", 164.5, 33), ex("City Power", "Utilities", 171.2, 4), ex("Print & Go", "Marketing", 85, 18), ex("Office Corner", "Office supplies", 48.6, 1, "PENDING_APPROVAL", "Paper and labels")]);
    },
    async "purchasing"() {
      const P = await import("./purchase-order-workflow.js"); const [summit, bakery] = await Promise.all([supplier("Summit Beverages"), supplier("Harbor Bakery Supply")]); const line = (sku, quantity) => { const p = products.get(sku); return { description: p.name, sku, productId: sid(p._id), warehouseId: sid(main._id), quantity, unitPrice: COSTS[sku] }; };
      const r = must(await P.createPurchaseOrder({ ...me, input: { departmentId: sid(main.departmentId), supplierId: sid(summit._id), currency: "USD", expectedDeliveryDate: day(1), items: [line("WTR-6P", 30), line("JCE-1L", 24)] } }), "order");
      await c.purchaseOrders.updateOne({ _id: r.po._id }, { $set: { status: "ORDERED", createdAt: at(-3), updatedAt: at(-2), orderedAt: at(-2), approvals: [{ level: 1, role: "manager", by: ownerEmail, at: at(-2) }] } });
      await c.purchaseRequests.insertOne({ ...base, supplierId: bakery._id, title: "More sourdough for the weekend", description: "20 loaves, Friday delivery", estimatedCost: 42, status: "DRAFT", createdAt: at(-1), updatedAt: at(-1) });
    },
    async "customers and deals"() {
      const [cafe, office, mei] = await Promise.all([contact("Bayview Cafe"), contact("Lakeside Office Park"), contact("Mei Lin")]); const deal = (who, title, value, status, d) => ({ ...base, contactId: who._id, projectId: null, title, value, currency: "USD", status, createdAt: at(-d), updatedAt: at(-2), closedAt: status === "WON" ? at(-2) : null });
      await c.crmDeals.insertMany([deal(cafe, "Weekly fruit delivery", 3600, "NEW", 4), deal(office, "Kitchen restock, 12 months", 5400, "QUALIFIED", 9), deal(mei, "Birthday party order", 280, "NEGOTIATION", 6), deal(cafe, "Coffee beans, 6 months", 1900, "WON", 20)]);
    },
    async "manufacturing"() {
      const box = PRACTICE.box; const eggs = products.get("EGG-12"); if (!eggs) throw new Error("no parts"); const kitchen = (await c.warehouses.findOne({ orgId: o, departmentId: eggs.departmentId })) || main; // made where its ingredients are kept
      const pid = (await c.products.insertOne({ ...base, departmentId: kitchen.departmentId, sku: box.sku, name: box.name, description: "Eggs, bread, juice and coffee in one box", unit: "box", unitPrice: box.price, costPrice: null, reorderThreshold: 0, status: "ACTIVE", createdAt: at(-20), updatedAt: at(-20) })).insertedId;
      const M = await import("./production.js"); must(await M.saveBom({ ...me, productId: sid(pid), outputQuantity: 1, components: box.parts.map(([sku, quantity]) => ({ productId: sid(products.get(sku)._id), quantity })) }), "parts list");
      const table = await add("workcentre", { name: PRACTICE.table, warehouseId: sid(kitchen._id), hoursPerDay: 8, costPerHour: 18 }); await add("routing", { productId: sid(pid), ops: [{ name: "Pack the box", workcentreId: table.id, setupMin: 10, runMin: 3 }, { name: "Label and seal", workcentreId: table.id, setupMin: 0, runMin: 1 }] });
    },
    async "project"() {
      const office = await contact("Lakeside Office Park"); const pid = (await c.projects.insertOne({ orgId: o, departmentId: main.departmentId, name: PRACTICE.project, createdAt: at(-20), createdByEmail: ownerEmail })).insertedId;
      const task = (title, status, due, priority = "MEDIUM") => ({ ...base, projectId: pid, title, description: null, status, priority, assigneeEmail: boss, dueDate: day(due), createdAt: at(-18), updatedAt: at(-2), completedAt: status === "DONE" ? at(-2) : null });
      await c.tasks.insertMany([task("Measure the shop floor", "DONE", -9), task("Order the new shelves", "IN_PROGRESS", 3, "HIGH"), task("Paint the walls", "TODO", 9), task("Move the fridges", "TODO", 14)]);
      await add("plan", { projectId: sid(pid), contactId: sid(office._id), managerEmail: boss, startDate: day(-20), endDate: day(40), billing: "TIME", budgetHours: 80, budget: 6000, defaultRate: 60, defaultCost: 25, milestones: [{ name: "Shelves in place", date: day(12), amount: 1500 }] });
    },
    async "fleet and equipment"() {
      const van = await add("vehicle", { name: PRACTICE.van, plate: "CR 100", kind: "VAN", locationId: sid(main._id), fuel: "DIESEL", loadKg: 900, odometer: 42000, serviceEveryKm: 10000, nextServiceKm: 43000, insuranceUntil: day(12), registrationUntil: day(140) }); await act("vehicle", van.id, "fuel", { date: day(-14), odometer: 42350, litres: 38, amount: 61 });
      await add("equipment", { name: PRACTICE.fridge, kind: "Cold room", serial: "WF-2201", locationId: sid(main._id), purchaseCost: 7800, purchased: day(-400), nextService: day(10), limits: [{ name: "Temperature", unit: "°C", low: 0, high: 5 }] }); await add("gauge", { name: "Fridge thermometer", serial: "TH-07", locationId: sid(main._id), everyDays: 365, tolerance: 0.5, unit: "°C", nextDue: day(9) });
      await add("asset", { name: PRACTICE.fridge, category: "MACHINE", serial: "WF-2201", cost: 7800, salvage: 600, purchased: day(-400), inUse: day(-400), method: "SL", lifeMonths: 72, alreadyBooked: false, locationId: sid(main._id) });
    },
    async "people and pay"() {
      const staff = await c.employees.find({ orgId: o }).toArray(); await c.employees.updateMany({ orgId: o, employmentStatus: "ONBOARDING" }, { $set: { employmentStatus: "ACTIVE" } });
      const P = await import("./payroll/store.js"); must(await P.saveSettings({ ...me, input: { country: "US", currency: "USD", requireSecondApprover: false } }), "pay settings"); // one person tries the demo alone; a real company starts with a second approver
      for (const e of staff) if (PRACTICE.pay[e.fullName]) must(await P.saveProfile({ ...me, employeeId: sid(e._id), input: { basic: PRACTICE.pay[e.fullName], w4: { filingStatus: "single" } } }), "pay");
      const job = await add("job", { title: PRACTICE.job, departmentId: sid(main.departmentId), location: "Riverside store", type: "FULL", openings: 1, description: "Help customers, fill the shelves and work at the till.", salaryFrom: 850, salaryTo: 950, hiringEmail: boss }); await act("job", job.id, "publish");
      for (const name of PRACTICE.candidates) await add("candidate", { jobId: job.id, name, email: `${name.toLowerCase().replace(" ", ".")}@candidate.test`, phone: "+1 555 0410", source: "Website" });
    },
    async "contracts"() {
      const [office, clean] = await Promise.all([contact("Lakeside Office Park"), supplier("CleanHome Distributors")]); const s = await add("svc", { title: PRACTICE.service, contactId: sid(office._id), departmentId: sid(main.departmentId), startDate: day(-60), endDate: day(305), visits: 4, respondHours: 24, fixHours: 72, price: 480, every: "YEAR", covers: "Cleaning, small parts and one repair visit each quarter", items: [{ name: "Coffee machine", serial: "CM-118" }] }); await act("svc", s.id, "activate");
      await add("contract", { title: "Cleaning supplies, yearly price", side: "SUPPLIER", supplierId: sid(clean._id), ownerEmail: boss, value: 2400, startDate: day(-330), endDate: day(35), noticeDays: 30, terms: "Fixed prices, delivery within three days", obligations: [{ what: "Ask for new prices", due: day(5) }] });
    },
    async "budget"() {
      const L = await import("./ledger.js"); const r = await L.syncLedger(sid(o)); if (r?.errors?.length) console.error("demo books:", r.errors.length);
      for (const y of [year, year + 1]) { const b = await add("budget", { name: `${PRACTICE.budget} ${y}`, year: y, currency: "USD", lines: [{ accountCode: "4000", annual: 12000 }, { accountCode: "5000", annual: 3000 }] }); await act("budget", b.id, "approve"); }
    },
  };
  const missing = []; const run = async (name) => { try { await groups[name](); } catch (e) { console.error(`demo practice, ${name}:`, e?.message || "error"); missing.push(name); } };
  await run("till sales"); await run("invoices and expenses"); // the books are made from these two
  await Promise.all(Object.keys(groups).filter((g) => !["till sales", "invoices and expenses", "budget"].includes(g)).map(run)); await run("budget");
  return { missing };
}
