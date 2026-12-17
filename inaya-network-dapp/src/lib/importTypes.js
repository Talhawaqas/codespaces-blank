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
};
