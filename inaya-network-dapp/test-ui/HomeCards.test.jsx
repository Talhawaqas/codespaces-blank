// Customization Studio: the Home cards a company picks (src/components/business/HomeCards.js).
import { render, screen, fireEvent } from "@testing-library/react";
import HomeCards from "../src/components/business/HomeCards";
import { termsFor } from "../src/lib/customization/client";

const dashboard = {
  pendingApprovals: [{ id: "d1", filename: "contract.pdf", projectName: "Leases", departmentId: "x", projectId: "y" }],
  procurementSummary: { pendingRequestApprovals: 2, pendingOrderApprovals: 0 }, financeSummary: { pendingExpenseApprovals: 1 }, hrSummary: { pendingLeaveRequests: 0 },
  recentDocuments: [{ id: "d2", filename: "menu.pdf", projectName: "Kitchen", departmentId: "x", projectId: "y" }],
  taskSummary: { totalOpen: 7, overdueCount: 2, dueSoonCount: 1 },
};
const t = termsFor({ terminology: { invoice: "Bill" } });

beforeEach(() => { global.fetch = jest.fn(() => Promise.resolve({ ok: false, json: () => Promise.resolve({}) })); });

test("shows only the chosen cards, in the chosen order", () => {
  render(<HomeCards orgId="o" widgets={["kpis", "tasks", "pendingApprovals"]} dashboard={dashboard} lowStock={[]} invoices={[]} onNavigate={() => {}} t={t} />);
  const titles = screen.getAllByRole("heading").map((h) => h.textContent);
  expect(titles).toEqual(["Tasks", "Waiting for approval"]);
  expect(screen.getByText("contract.pdf")).toBeTruthy();
  expect(screen.getByText("2 purchase requests")).toBeTruthy();
  expect(screen.queryByText(/purchase orders/)).toBeNull();
});

test("money owed is split by currency, never added across currencies, and uses the company's word", () => {
  const invoices = [{ status: "SENT", total: 100, currency: "USD" }, { status: "OVERDUE", total: 50, currency: "EUR" }, { status: "PAID", total: 999, currency: "USD" }];
  render(<HomeCards orgId="o" widgets={["cashPosition"]} dashboard={dashboard} lowStock={[]} invoices={invoices} onNavigate={() => {}} t={t} />);
  expect(screen.getByText(/100\.00/)).toBeTruthy();
  expect(screen.getByText(/50\.00/)).toBeTruthy();
  expect(screen.queryByText(/999/)).toBeNull();
  expect(screen.getByText("1 overdue")).toBeTruthy();
  expect(screen.getByText(/Unpaid bills, by currency/)).toBeTruthy();
});

test("a card whose data the member cannot read is left out, not shown as an error", () => {
  const { container } = render(<HomeCards orgId="o" widgets={["salesToday", "calendar"]} dashboard={dashboard} lowStock={null} invoices={null} onNavigate={() => {}} t={t} />);
  expect(container.textContent).toBe("");
});

test("cards link to their screen", () => {
  const nav = jest.fn();
  render(<HomeCards orgId="o" widgets={["lowStock"]} dashboard={dashboard} lowStock={[{ id: "p", name: "Flour", sku: "FL-1" }]} invoices={[]} onNavigate={nav} t={t} />);
  fireEvent.click(screen.getByRole("button", { name: /Inventory/ }));
  expect(nav).toHaveBeenCalledWith("inventory");
  expect(screen.getByText("Flour")).toBeTruthy();
});
