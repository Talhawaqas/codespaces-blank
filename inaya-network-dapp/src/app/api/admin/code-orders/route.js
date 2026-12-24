// app/api/admin/code-orders/route.js -- founder only. GET lists Inaya Code storage orders (Business OS and dApp).
// POST { number, paid: true, reference? } = "Payment received", which opens the storage. { number, paid: false } cancels.
import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "../../../../lib/admin-auth";
import { adminClose, adminOrders } from "../../../../lib/code/private/sales.js";
export const dynamic = "force-dynamic";
async function run(req, fn) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try { const r = await fn(); return NextResponse.json(r, { status: r.error ? r.status : 200 }); } catch (e) { console.error("admin/code-orders failed:", e); return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 }); }
}
export const GET = (req) => run(req, async () => ({ orders: await adminOrders() }));
export const POST = (req) => run(req, async () => { const b = ((await req.json().catch(() => ({}))) ?? {}); return typeof b.paid === "boolean" && b.number ? adminClose({ number: String(b.number), paid: b.paid, reference: b.reference }) : { error: "Choose an order.", status: 400 }; });
