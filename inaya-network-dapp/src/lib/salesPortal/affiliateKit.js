// The seller kit for Pakistan: finished files an affiliate can download from the portal after accepting the current Affiliate Terms.
// Files live in content/affiliate-kit and are listed for the affiliates function in next.config.mjs (outputFileTracingIncludes).
// Only the names below are ever served, so a request can't reach any other file. When prices or the pilot offer change, replace the files.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { SalesError } from "./core.js";
import { AFFILIATE_TERMS_VERSION } from "./affiliateTerms.js";

export const KIT_FILES = [
  { file: "Inaya-Seller-Kit-Pakistan.zip", title: "Everything in one file", type: "application/zip" },
  { file: "Inaya-1-Seller-Guide.pdf", title: "Seller guide", type: "application/pdf" },
  { file: "Inaya-2-Customer-One-Pager.pdf", title: "One page for customers", type: "application/pdf" },
  { file: "Inaya-3-Price-List-Pakistan.pdf", title: "Price list in PKR", type: "application/pdf" },
  { file: "Inaya-4-WhatsApp-Messages.txt", title: "WhatsApp messages", type: "text/plain; charset=utf-8" },
  { file: "Inaya-5-Video-30s.mp4", title: "30-second video", type: "video/mp4" },
];

export const canUseKit = (p) => p?.type === "affiliate" && p.status === "active" && p.agreement?.version === AFFILIATE_TERMS_VERSION;
export const kitList = (p) => (canUseKit(p) ? KIT_FILES.map(({ file, title }) => ({ file, title })) : []);

export async function readKitFile(p, name) {
  if (!canUseKit(p)) throw new SalesError(403, "Accept the Affiliate Terms first.", "TERMS_REQUIRED");
  const f = KIT_FILES.find((x) => x.file === name);
  if (!f) throw new SalesError(404, "Not found.", "NOT_FOUND");
  return { ...f, data: await readFile(path.join(process.cwd(), "content", "affiliate-kit", f.file)) };
}
