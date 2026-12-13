// Customization Studio: the company's own words and Home cards on real screens (pure helpers).
import { termsFor, widgetOn, moduleHidden } from "../src/lib/customization/client";

test("no kit: every screen keeps its own wording and every Home card", () => {
  const t = termsFor(null);
  expect(t("customer", "Customers", { plural: true })).toBe("Customers");
  expect(t("invoice", "invoice", { lower: true })).toBe("invoice");
  expect(widgetOn(null, "kpis")).toBe(true);
  expect(moduleHidden(null, "crm")).toBe(false);
});

test("company words: singular, plural and lower case", () => {
  const t = termsFor({ terminology: { customer: "Patient", invoice: "Bill", product: "Remedy", branch: "Clinic", order: "Booking" } });
  expect(t("customer", "Customer")).toBe("Patient");
  expect(t("customer", "Customers", { plural: true })).toBe("Patients");
  expect(t("invoice", "invoices", { plural: true, lower: true })).toBe("bills");
  expect(t("product", "products", { plural: true })).toBe("Remedies");
  expect(t("branch", "branches", { plural: true })).toBe("Clinics");
  expect(t("supplier", "Supplier")).toBe("Supplier");
});

test("Home cards and hidden modules follow the kit", () => {
  const eff = { workspace: { dashboardWidgets: ["tasks"], hiddenModules: ["procurement"] } };
  expect(widgetOn(eff, "kpis")).toBe(false);
  expect(widgetOn(eff, "tasks")).toBe(true);
  expect(moduleHidden(eff, "procurement")).toBe(true);
});
