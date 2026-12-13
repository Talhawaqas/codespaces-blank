// test-ui/helpPictures.test.js -- pictures on a knowledge-base article (13 Dec 2026): staff upload a draft with alt
// text, send it for review, approve it; buttons match the picture's state.
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import HelpPictures from "../src/components/business/support/HelpPictures";

let media; const calls = [];
beforeEach(() => {
  calls.length = 0;
  media = [
    { id: "d1", state: "DRAFT", version: 1, meta: { alt: "Invoice list with the New button", uiVersion: "" }, author: "a@x.test" },
    { id: "r1", state: "IN_REVIEW", version: 1, meta: { alt: "Settings page", uiVersion: "Dec 2026" }, author: "a@x.test" },
    { id: "p1", state: "PUBLISHED", version: 2, meta: { alt: "Help panel", uiVersion: "Dec 2026" }, author: "a@x.test", reviewer: "b@x.test" },
  ];
  global.fetch = jest.fn(async (url, opts = {}) => {
    calls.push([String(url), opts.method || "GET", opts.body]);
    if ((opts.method || "GET") === "GET") return { ok: true, json: async () => ({ media }) };
    return { ok: true, json: async () => ({ media: {} }) };
  });
});

test("shows each picture with buttons for its state", async () => {
  render(<HelpPictures orgId="o1" articleId="a1" />);
  await screen.findByAltText("Invoice list with the New button");
  expect(screen.getByText("Send for review")).toBeInTheDocument();
  expect(screen.getByText("Approve and publish")).toBeInTheDocument();
  expect(screen.getByText("Replace")).toBeInTheDocument();
  expect(screen.getByText(/app version not set/)).toBeInTheDocument();
  expect(screen.getByAltText("Help panel").getAttribute("src")).toBe("/api/orgs/support/visual/p1?orgId=o1");
});

test("upload needs a file and alt text; sends a draft with the article id", async () => {
  render(<HelpPictures orgId="o1" articleId="a1" />);
  await screen.findByAltText("Settings page");
  const up = screen.getByText("Upload as draft"); expect(up).toBeDisabled();
  fireEvent.change(document.getElementById("hp-file"), { target: { files: [new File([new Uint8Array([1, 2])], "s.png", { type: "image/png" })] } });
  expect(up).toBeDisabled();
  fireEvent.change(document.getElementById("hp-new-alt"), { target: { value: "Where to find Export" } });
  expect(up).not.toBeDisabled();
  fireEvent.click(up);
  await waitFor(() => expect(calls.some((c) => c[1] === "POST")).toBe(true));
  const [url, , body] = calls.find((c) => c[1] === "POST");
  expect(url).toBe("/api/orgs/support/help-media?orgId=o1");
  expect(body.get("articleId")).toBe("a1"); expect(JSON.parse(body.get("meta")).alt).toBe("Where to find Export");
});

test("submit and approve send the right action", async () => {
  render(<HelpPictures orgId="o1" articleId="a1" />);
  await screen.findByAltText("Settings page");
  fireEvent.click(screen.getByText("Send for review"));
  await waitFor(() => expect(calls.some((c) => c[1] === "PUT")).toBe(true));
  expect(JSON.parse(calls.find((c) => c[1] === "PUT")[2])).toMatchObject({ id: "d1", action: "submit" });
  fireEvent.click(await screen.findByText("Approve and publish"));
  await waitFor(() => expect(calls.filter((c) => c[1] === "PUT").length).toBe(2));
  expect(JSON.parse(calls.filter((c) => c[1] === "PUT")[1][2])).toMatchObject({ id: "r1", action: "approve" });
});
