// A link from the Action Inbox points out the record's line, by its mark or by the number or name the list shows.
import { render, act } from "@testing-library/react";
import { ErpNavContext, RecordSpotlight, lineWith } from "../src/components/business/erp/ErpNavContext";

const Screen = ({ nav, children }) => <ErpNavContext.Provider value={{ erp: false, section: null, record: null, find: null, request: null, consumeRequest() {}, reportSection() {}, registerSections() {}, ...nav }}><RecordSpotlight /><main>{children}</main></ErpNavContext.Provider>;
const list = <><section aria-label="Actions for this module"><ul><li>Order WEB-1042 is paid and waiting</li></ul></section><table><tbody><tr data-testid="other"><td>WEB-1041</td></tr><tr data-testid="row"><td>WEB-1042</td></tr></tbody></table><div data-record="abc123def456" data-testid="marked">Marked</div></>;
beforeEach(() => { jest.useFakeTimers(); Element.prototype.scrollIntoView = jest.fn(); });
afterEach(() => jest.useRealTimers());
const lit = (el) => el.getAttribute("aria-current") === "true";

test("a marked line wins; it is outlined for a while and then left alone", () => {
  const { getByTestId } = render(<Screen nav={{ record: "abc123def456", find: "WEB-1042" }}>{list}</Screen>); act(() => jest.advanceTimersByTime(400)); expect(lit(getByTestId("marked"))).toBe(true); act(() => jest.advanceTimersByTime(9000)); expect(lit(getByTestId("marked"))).toBe(false);
});
test("without a mark the line with the number is found, never the Action Inbox strip itself", () => {
  const { getByTestId } = render(<Screen nav={{ record: "ffffffffffff", find: "WEB-1042" }}>{list}</Screen>); act(() => jest.advanceTimersByTime(3000)); expect(lit(getByTestId("row"))).toBe(true); expect(lit(getByTestId("other"))).toBe(false);
});
test("a record that isn't on the screen highlights nothing", () => {
  const { container } = render(<Screen nav={{ record: "ffffffffffff", find: "WEB-9999" }}>{list}</Screen>); act(() => jest.advanceTimersByTime(12000)); expect(container.querySelector("[aria-current]")).toBeNull(); expect(lineWith("WEB-9999")).toBeNull();
});
