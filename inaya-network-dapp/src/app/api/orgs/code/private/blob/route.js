// app/api/orgs/code/private/blob/route.js -- serves the signed links of the folder store (tests and local trials only).
// On the live site objects are in the bucket and this answers 404.
import { openStore } from "../../../../../../lib/code/private/store.js";
export const dynamic = "force-dynamic";
async function run(req) {
  const store = await openStore(); if (!store?.serve) return new Response(null, { status: 404 });
  const r = await store.serve(req.method, new URL(req.url).searchParams, req.method === "PUT" ? Buffer.from(await req.arrayBuffer()) : null);
  return new Response(r.body || null, { status: r.status, headers: { "Cache-Control": "no-store", "Content-Type": "application/octet-stream" } });
}
export const GET = run; export const PUT = run;
