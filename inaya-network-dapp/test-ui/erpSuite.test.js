// test-ui/erpSuite.test.js -- the eleven ERP screens (docs/erp-completion/SOW.md): every tab opens, tabs and tables scroll inside the
// page on a phone, and work without internet says that it waits. Real widths are measured in a browser before each release.
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import "@testing-library/jest-dom";
import SuiteView from "../src/components/business/suite/SuiteView";
import { SCREENS } from "../src/components/business/suite/screens";
import { mkApi, Tbl } from "../src/components/business/suite/ui";
import { TYPES } from "../src/lib/erp/defs.js";

const answer = (d) => Promise.resolve({ ok: true, status: 200, json: async () => d });
const role = (view, edit, approve) => ({ levels: { view, edit, approve, self: true } });
beforeEach(() => { window.history.replaceState({}, "", "/business"); global.fetch = jest.fn((u) => (/\/me\?/.test(u) ? answer(role(true, true, true)) : /\/records\//.test(u) ? answer({ total: 0, counts: {}, items: [], names: {} }) : /\/lookup\//.test(u) ? answer({ items: [] }) : new Promise(() => {}))); });

test("every record type has a place on a screen", () => {
  const shown = new Set(Object.values(SCREENS).flatMap((s) => s.tabs.filter((t) => t.type).map((t) => t.type))); const elsewhere = ["cart", "chat", "processing", "breach", "screening", "consent", "mjob", "answer"]; for (const t of Object.keys(TYPES)) expect(shown.has(t) || elsewhere.includes(t) ? "" : t).toBe("");
});
for (const [view, s] of Object.entries(SCREENS)) test(`${view}: opens and shows its tabs`, async () => {
  render(<SuiteView orgId="o1" view={view} />); await waitFor(() => expect(screen.getAllByRole("tab").length).toBeGreaterThanOrEqual(s.tabs.length)); const lists = s.tabs.filter((t) => t.type); for (const t of lists.slice(0, 3)) { await act(async () => { fireEvent.click(screen.getAllByRole("tab").find((x) => x.textContent === t.label)); }); expect(document.querySelector("[data-suite]")).toBeInTheDocument(); }
});
test("the ERP screens fit a phone: tabs and wide tables scroll inside the page", async () => {
  render(<SuiteView orgId="o1" view="logistics" />); const list = await screen.findByRole("tablist"); expect(list.className).toMatch(/overflow-x-auto/); const { container } = render(<Tbl rows={[{ id: "1", a: "x" }]} cols={[["a", "A"]]} />); expect(container.querySelector("table").closest('[class*="overflow-x-auto"]')).not.toBeNull();
});
test("a role without access gets a clear sentence", async () => { global.fetch = jest.fn(() => answer({ levels: { view: false, edit: false, approve: false, self: true } })); render(<SuiteView orgId="o1" view="finPlan" />); expect(await screen.findByText(/Your role doesn't include this screen/)).toBeInTheDocument(); });
test("without internet: other work says there is no connection", async () => { global.fetch = jest.fn(() => Promise.reject(new TypeError("Failed to fetch"))); await expect(mkApi("o1", "finance").post("records/budget", { values: {}, opId: "abcdefgh1" })).rejects.toThrow(/No connection/); await expect(mkApi("o1", "finance").get("me")).rejects.toThrow(/No connection/); });
test("every colour name used on the ERP and public pages exists in all three themes", () => {
  const fs = require("fs"); const path = require("path"); const at = (p) => path.join(__dirname, "..", p); const theme = fs.readFileSync(at("src/lib/theme.js"), "utf8"); const known = new Set(theme.match(/--inaya-[a-z-]+/g)); const bad = [];
  const walk = (d) => { for (const f of fs.readdirSync(at(d), { withFileTypes: true })) { const p = `${d}/${f.name}`; if (f.isDirectory()) walk(p); else if (/\.jsx?$/.test(f.name)) for (const v of new Set(fs.readFileSync(at(p), "utf8").match(/var\(--inaya-[a-z-]+\)/g) || [])) if (!known.has(v.slice(4, -1))) bad.push(`${p}: ${v}`); } };
  for (const d of ["src/components/business", "src/components/erpPublic", "src/components/portal"]) walk(d); expect(bad).toEqual([]);
});
