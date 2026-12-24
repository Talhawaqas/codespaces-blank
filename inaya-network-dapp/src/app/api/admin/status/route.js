// app/api/admin/status/route.js -- founder controls for the public /status page (admin session only).
//   GET                                                   -> current public view + stored settings + all notes
//   POST { action: "set_area", area, state }              -> operational | degraded | outage
//   POST { action: "add_note", kind, title, body, areas } -> kind incident | maintenance
//   POST { action: "update_note", id, body?, resolve? }   -> edit text, mark resolved (true) or reopen (false)
//   POST { action: "delete_note", id }
import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "../../../../lib/admin-auth";
import { getAdminStatus, setAreaState, addNote, updateNote, deleteNote } from "../../../../lib/publicStatus.js";
import { adminActorName } from "../../../../lib/licensing/config.js";

export const dynamic = "force-dynamic";
const H = { "Cache-Control": "no-store" };
const fail = (err) => NextResponse.json({ error: err?.status ? err.message : "Could not save this." }, { status: err?.status || 500, headers: H });

export async function GET(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try { return NextResponse.json(await getAdminStatus(), { headers: H }); } catch (err) { return fail(err); }
}

export async function POST(req) {
  if (!isAdminAuthenticated(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  let b; try { b = ((await req.json()) ?? {}); } catch { return NextResponse.json({ error: "Body must be JSON." }, { status: 400 }); }
  const actor = adminActorName();
  try {
    if (b?.action === "set_area") return NextResponse.json(await setAreaState({ area: b.area, state: b.state, actor }), { headers: H });
    if (b?.action === "add_note") return NextResponse.json(await addNote({ kind: b.kind, title: b.title, body: b.body, areas: b.areas, actor }), { headers: H });
    if (b?.action === "update_note") return NextResponse.json(await updateNote({ id: b.id, body: b.body, resolve: b.resolve, actor }), { headers: H });
    if (b?.action === "delete_note") return NextResponse.json(await deleteNote({ id: b.id }), { headers: H });
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) { return fail(err); }
}
