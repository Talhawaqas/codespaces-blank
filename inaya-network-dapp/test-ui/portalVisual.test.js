// test-ui/portalVisual.test.js -- the screenshot composer pointed at a company's customer portal (15 Dec 2026):
// consent goes to the portal route with the portal header, Inaya Help keeps its own route, and the wording names the
// company's team instead of Inaya's.
import { render, screen } from "@testing-library/react";
import { grantConsent, AiConsentChoice } from "../src/components/support/ScreenshotComposer";

const limits = { aiEnabled: true, video: null, provider: { name: "Google Gemini", purpose: "Reads what is on screen.", retention: "Not kept for training.", policyVersion: "v1" } };
let calls;
beforeEach(() => { calls = []; global.fetch = jest.fn(async (url, opts = {}) => { calls.push([String(url), opts]); return { ok: true, json: async () => ({}) }; }); });

test("consent for portal files goes to the portal route with the X-Portal-Request header", async () => {
  const r = await grantConsent(["a1", "b2"], "v1", { api: "/api/portal/acme/visual", headers: { "X-Portal-Request": "1" } });
  expect(r).toEqual([true, true]);
  expect(calls.map((c) => c[0])).toEqual(["/api/portal/acme/visual/a1/consent", "/api/portal/acme/visual/b2/consent"]);
  expect(calls[0][1].headers["X-Portal-Request"]).toBe("1");
  expect(JSON.parse(calls[0][1].body)).toEqual({ grant: true, policyVersion: "v1" });
});

test("Inaya Help keeps its own route by default", async () => {
  await grantConsent(["a1"], "v1");
  expect(calls[0][0]).toBe("/api/help/visual/a1/consent");
  expect(calls[0][1].headers["X-Portal-Request"]).toBeUndefined();
});

test("the AI choice names the company's team and is unticked", () => {
  render(<AiConsentChoice limits={limits} value={false} onChange={() => {}} team="the Acme team" />);
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(screen.getByText(/only the Acme team sees what you send/)).toBeInTheDocument();
  render(<AiConsentChoice limits={{ aiEnabled: false }} value={false} onChange={() => {}} team="the Acme team" />);
  expect(screen.getByText(/Screenshots go to the Acme team\. The assistant cannot look at them\./)).toBeInTheDocument();
});

test("the usage card shows files, AI reads, time, estimated cost and the share sent to the team", () => {
  const { VisualStats } = require("../src/components/business/support/panels");
  const v = { uploads: { accepted: 12, refused: 2, successPct: 85.7, videos: 3, bySurface: { portal: 9, help: 3 }, refusedReasons: { TOO_LARGE: 2 } }, ai: { consented: 5, reads: 4, failed: 1, outcomes: { OK: 3, SENSITIVE: 1 }, medianSeconds: 2.4, timedReads: 4, tokensIn: 4000, tokensOut: 800, costUsd: 0.0032, price: { inPerMillion: 0.3, outPerMillion: 2.5 } }, escalation: { files: 12, onTicket: 6, pct: 50 } };
  render(<VisualStats v={v} />);
  expect(screen.getByText("Files received").nextSibling.textContent).toBe("12");
  expect(screen.getByText("$0.0032")).toBeInTheDocument();
  expect(screen.getByText("2.4 s")).toBeInTheDocument();
  expect(screen.getByText("50%")).toBeInTheDocument();
  expect(screen.getByText("Customer portal: 9")).toBeInTheDocument();
  expect(screen.getByText("private details, not read: 1")).toBeInTheDocument();
  expect(screen.getByText("too large: 2")).toBeInTheDocument();
});
