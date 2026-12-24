// src/lib/bigJson.js -- a JSON answer that may be large (a company with years of records, 25 Dec 2026).
// The host refuses an ordinary answer over 4.5 MB, so a shop with thousands of products would have seen an error instead of
// its stock list. A large list is packed (about a tenth of the size) and sent in pieces, which has no such limit and is also
// quicker on a phone. Small answers go out as before.
import { NextResponse } from "next/server";
import { gzip } from "node:zlib";
import { promisify } from "node:util";
const pack = promisify(gzip); const LARGE = 500_000; const PIECE = 256 * 1024;

export async function bigJson(req, data, { status = 200, headers = {} } = {}) {
  const text = JSON.stringify(data);
  const base = { "Content-Type": "application/json", Vary: "Accept-Encoding", ...headers };
  if (text.length < LARGE) return new NextResponse(text, { status, headers: base });
  const zip = /\bgzip\b/.test(req?.headers?.get?.("accept-encoding") || "");
  const bytes = zip ? await pack(text, { level: 5 }) : Buffer.from(text); let at = 0;
  const body = new ReadableStream({ pull(c) { if (at >= bytes.length) { c.close(); return; } c.enqueue(new Uint8Array(bytes.subarray(at, at + PIECE))); at += PIECE; } });
  return new NextResponse(body, { status, headers: { ...base, ...(zip ? { "Content-Encoding": "gzip" } : {}) } });
}
