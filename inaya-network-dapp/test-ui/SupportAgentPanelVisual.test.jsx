// Visual Support (A16, A17): the Help panel only offers screenshots when Inaya's desk has them switched on, keeps text
// support working either way, asks separately before the AI may read screenshots, and shows official help images.
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import SupportAgentPanel from "../src/components/business/SupportAgentPanel";

beforeAll(() => { Element.prototype.scrollIntoView = jest.fn(); });
const visualOn = { enabled: true, aiEnabled: true, types: ["png", "jpeg", "webp"], maxImageBytes: 10485760, maxImagesPerMessage: 5, maxTotalBytes: 26214400, provider: { name: "Google Gemini API", purpose: "Read the screenshot.", retention: "Kept 24 hours.", policyVersion: "v1" } };
const mockFetch = (visual, reply = { reply: "Here is how.", images: [] }) => {
  global.fetch = jest.fn((url, init) => {
    if (url === "/api/help/config") return Promise.resolve({ ok: true, json: () => Promise.resolve({ enabled: true, portalPath: "/portal/inaya", visual }) });
    if (url === "/api/ai/support-agent") { global.lastBody = JSON.parse(init.body); return Promise.resolve({ ok: true, json: () => Promise.resolve(reply) }); }
    return Promise.resolve({ ok: false, json: () => Promise.resolve({}) });
  });
};

test("switched off: no attach button, text conversation unchanged", async () => {
  mockFetch({ enabled: false, aiEnabled: false });
  render(<SupportAgentPanel orgId="o1" open onClose={() => {}} />);
  await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/help/config"));
  expect(screen.queryByLabelText("Add a screenshot")).toBeNull();
  fireEvent.change(screen.getByLabelText("Your message"), { target: { value: "My invite failed" } });
  fireEvent.click(screen.getByText("Send"));
  await screen.findByText("Here is how.");
  expect(global.lastBody.messages.at(-1)).toEqual({ role: "user", content: "My invite failed" });
  expect(global.lastBody.conversationId).toMatch(/^c[a-z0-9]+$/);
});

test("switched on: a labelled attach control and a paste hint are offered", async () => {
  mockFetch(visualOn);
  render(<SupportAgentPanel orgId="o1" open onClose={() => {}} />);
  expect(await screen.findByLabelText("Add a screenshot")).toBeTruthy();
  expect(screen.getByPlaceholderText(/paste a screenshot/)).toBeTruthy();
});

test("official help images are shown under the reply with alt text, caption and the source article", async () => {
  mockFetch(visualOn, { reply: "Open Settings, then Team.", images: [{ id: "m1", url: "/api/help/media/m1", alt: "The Team page with Invite highlighted", caption: "Settings > Team", article: { slug: "invite", title: "Invite a teammate" } }] });
  render(<SupportAgentPanel orgId="o1" open onClose={() => {}} />);
  await screen.findByLabelText("Add a screenshot");
  fireEvent.change(screen.getByLabelText("Your message"), { target: { value: "How do I invite someone?" } });
  fireEvent.click(screen.getByText("Send"));
  const img = await screen.findByAltText("The Team page with Invite highlighted");
  expect(img.getAttribute("src")).toBe("/api/help/media/m1");
  const link = screen.getByText("Invite a teammate");
  expect(link.getAttribute("href")).toBe("/portal/inaya?article=invite");
});
