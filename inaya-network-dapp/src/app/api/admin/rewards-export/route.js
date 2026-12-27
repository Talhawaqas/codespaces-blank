// GET /api/admin/rewards-export: every reward we owe, in one file, for the mainnet allocation. Founder's admin sign-in only.
// One line per reward: source, who (wallet or email), amount in INAYA, and what it is for. Identity check data is never included.
import { NextResponse } from "next/server";
import { connectToDatabase } from "../../../../lib/mongodb";
import { isAdminAuthenticated } from "../../../../lib/admin-auth";
import { rewardRows, toCsv } from "../../../../lib/rewardsExport.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { db } = await connectToDatabase();
  const csv = toCsv(await rewardRows(db));
  return new NextResponse(csv, { headers: {
    "content-type": "text/csv; charset=utf-8", "cache-control": "no-store",
    "content-disposition": `attachment; filename="inaya-rewards-${new Date().toISOString().slice(0, 10)}.csv"`,
  } });
}
