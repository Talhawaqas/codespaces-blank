// GET /api/support/phone: public. The Business OS US support phone number and hours from src/lib/supportPhone.js, or
// { enabled: false } when the founder has switched the phone channel off. No private numbers, no ids.
import { NextResponse } from "next/server";
import { phoneConfig } from "../../../../lib/supportPhone.js";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(phoneConfig(), { headers: { "Cache-Control": "public, max-age=60" } });
}
