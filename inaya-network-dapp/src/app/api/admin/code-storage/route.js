// app/api/admin/code-storage/route.js -- founder only. GET = the last saved test. POST sets up and tests both Inaya Code storage spaces.
import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "../../../../lib/admin-auth";
import { checkStorage, savedChecks } from "../../../../lib/code/private/storageCheck.js";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { getOrgCollections } = await import("../../../../lib/orgs"); return NextResponse.json({ results: await savedChecks((await getOrgCollections()).db.collection("_meta")) });
}
export async function POST(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try { return NextResponse.json({ results: await Promise.all(["business", "dapp"].map((k) => checkStorage(k))) }); } catch (e) { console.error("admin/code-storage failed:", e); return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 }); }
}
