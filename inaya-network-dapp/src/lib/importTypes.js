// src/lib/importTypes.js -- the import record types and their columns (browser-safe; used by businessImport.js and switchoverFormats.js).
// field: [label, required, header synonyms]
export const IMPORT_TYPES = {
  product: { label: "Products", needsDepartment: true, fields: {
    sku: ["SKU", true, ["sku", "item code", "code", "product code"]], name: ["Name", true, ["name", "product", "product name", "item", "item name"]],
    description: ["Description", false, ["description", "details"]], unitPrice: ["Sale price", false, ["unit price", "price", "sale price", "selling price"]],
    reorderThreshold: ["Reorder level", false, ["reorder", "reorder level", "reorder threshold", "min stock"]], barcode: ["Barcode", false, ["barcode", "ean", "upc"]],
  } },
  customer: { label: "Customers", needsDepartment: true, fields: {
    name: ["Name", true, ["name", "customer", "customer name"]], email: ["Email", false, ["email", "e-mail"]], phone: ["Phone", false, ["phone", "mobile", "telephone"]],
    company: ["Company", false, ["company", "business"]], taxId: ["Tax ID", false, ["tax id", "ntn", "vat", "tax number"]], paymentTerms: ["Payment terms", false, ["payment terms", "terms"]], notes: ["Notes", false, ["notes"]],
  } },
  supplier: { label: "Suppliers", needsDepartment: true, fields: {
    name: ["Name", true, ["name", "supplier", "supplier name", "vendor"]], contactEmail: ["Email", false, ["email", "contact email"]], phone: ["Phone", false, ["phone", "mobile"]], notes: ["Notes", false, ["notes"]],
  } },
  stock: { label: "Opening stock", needsDepartment: false, fields: {
    sku: ["SKU", true, ["sku", "item code", "code", "product code"]], quantity: ["Quantity", true, ["quantity", "qty", "on hand", "stock"]],
    warehouse: ["Warehouse", false, ["warehouse", "location", "store", "branch"]], lotNumber: ["Batch / lot", false, ["lot", "batch", "lot number"]], expiryDate: ["Expiry date", false, ["expiry", "expiry date", "best before"]],
  } },
  employee: { label: "Employees", needsDepartment: true, fields: {
    fullName: ["Full name", true, ["name", "full name", "employee", "employee name"]], jobTitle: ["Job title", false, ["job title", "title", "position", "role"]],
    contactEmail: ["Email", false, ["email", "contact email"]], contactPhone: ["Phone", false, ["phone", "mobile"]], joiningDate: ["Joining date", false, ["joining date", "start date", "date joined"]],
  } },
  opening_balance: { label: "Opening balances", needsDepartment: false, fields: {
    accountCode: ["Account code", true, ["account code", "code", "account"]], debit: ["Debit", false, ["debit", "dr"]], credit: ["Credit", false, ["credit", "cr"]], memo: ["Note", false, ["memo", "note", "description"]],
    accountName: ["Account name", false, ["account name", "name"]], accountType: ["Account type", false, ["account type", "type", "class"]],
  } },
  // Phase 2 (17 Dec): money still owed when the business moves, and its past sales. These never post to the books:
  // the totals are already in the opening balances (lib/ledger.js skips opening/historical records).
  open_invoice: { label: "Open customer invoices", needsDepartment: true, fields: {
    customer: ["Customer", true, ["customer", "customer name", "client", "bill to", "contact", "name"]], invoiceNumber: ["Invoice number", false, ["invoice number", "invoice no", "invoice", "number", "invoice #"]],
    issueDate: ["Invoice date", false, ["invoice date", "date", "issue date"]], dueDate: ["Due date", false, ["due date", "due"]],
    amount: ["Amount due", true, ["amount due", "balance due", "balance", "open balance", "outstanding", "amount"]], currency: ["Currency", false, ["currency"]], note: ["Note", false, ["note", "memo", "description"]],
  } },
  open_bill: { label: "Open supplier bills", needsDepartment: true, fields: {
    supplier: ["Supplier", true, ["supplier", "vendor", "supplier name", "vendor name", "payee", "name"]], billNumber: ["Bill number", false, ["bill number", "bill no", "bill", "reference", "number"]],
    billDate: ["Bill date", false, ["bill date", "date"]], dueDate: ["Due date", false, ["due date", "due"]],
    amount: ["Amount due", true, ["amount due", "balance due", "balance", "open balance", "outstanding", "amount"]], currency: ["Currency", false, ["currency"]], category: ["Category", false, ["category", "account"]],
  } },
  sales_history: { label: "Sales history", needsDepartment: true, fields: {
    date: ["Date", true, ["date", "sale date", "invoice date", "order date", "created at"]], amount: ["Total", true, ["total", "amount", "net sales", "gross sales", "sales", "order total"]],
    reference: ["Reference", false, ["reference", "receipt", "order", "order number", "invoice number", "number", "name"]], customer: ["Customer", false, ["customer", "customer name", "client", "email"]],
    currency: ["Currency", false, ["currency"]], note: ["Note", false, ["note", "memo", "description", "item", "items"]],
  } },
};
