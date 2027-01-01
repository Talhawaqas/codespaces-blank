// src/lib/expenseCategories.js -- the expense categories offered on the expense form. Each one has its own account, so the profit and
// loss report shows rent, travel and so on separately. The account is found by NAME (ledger.js expenseAccountFor): a company's own
// expense account with the same name wins, and any other text keeps going to Operating Expenses (5000), as before.
// Codes 5100, 5110 (payroll), 5400 (depreciation), 5800 and 5900 belong to other parts of the books. No imports: also used by screens.

export const EXPENSE_CATEGORIES = [
  ["5200", "Rent"], ["5210", "Utilities"], ["5220", "Internet and phone"], ["5230", "Office supplies"], ["5240", "Repairs and maintenance"],
  ["5250", "Cleaning and security"], ["5260", "Equipment"], ["5300", "Marketing"], ["5310", "Travel"], ["5320", "Meals and entertainment"],
  ["5330", "Fuel and vehicles"], ["5340", "Shipping and delivery"], ["5500", "Software and subscriptions"], ["5510", "Professional fees"],
  ["5520", "Bank charges"], ["5530", "Insurance"], ["5540", "Taxes and licences"], ["5550", "Training"],
].map(([code, name]) => ({ code, name }));
export const OTHER_CATEGORY = "Other";
