// test-ui/assistantAutoOpen.test.jsx -- the assistant window never opens by itself over a decision, in ERP mode or in a customer demo.
import { act, render, screen } from "@testing-library/react";
import AIWidget from "../src/components/business/AIWidget";
import { assistantMayOpen } from "../src/components/business/ui/assistantAutoOpen";

beforeEach(() => { jest.useFakeTimers(); sessionStorage.clear(); global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) }); window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); });
afterEach(() => jest.useRealTimers());

test("where it may open", () => {
  expect(assistantMayOpen({ view: "home" })).toBe(true); expect(assistantMayOpen({ view: "home", erp: true })).toBe(false);
  expect(assistantMayOpen({ view: "actionInbox" })).toBe(false); expect(assistantMayOpen({ view: "inayaCode" })).toBe(false); expect(assistantMayOpen({ view: "home", demoPresenter: true })).toBe(false);
  expect(assistantMayOpen({ view: "settings" })).toBe(false); window.matchMedia = () => ({ matches: true }); expect(assistantMayOpen({ view: "home" })).toBe(false); // on a phone it would fill the screen
});
test("it opens once on an ordinary screen, and moving to the Action Inbox in time stops it", async () => {
  const { rerender, unmount } = render(<AIWidget orgId="o1" currentView="home" autoOpen={assistantMayOpen({ view: "home" })} />);
  await act(async () => { jest.advanceTimersByTime(2000); }); rerender(<AIWidget orgId="o1" currentView="actionInbox" autoOpen={assistantMayOpen({ view: "actionInbox" })} />);
  await act(async () => { jest.advanceTimersByTime(10000); }); expect(screen.queryByText(/Grounded in your org/)).toBeNull(); unmount();
  render(<AIWidget orgId="o1" currentView="home" autoOpen={assistantMayOpen({ view: "home" })} />); await act(async () => { jest.advanceTimersByTime(4100); }); expect(screen.getByText(/Grounded in your org/)).toBeInTheDocument();
});
