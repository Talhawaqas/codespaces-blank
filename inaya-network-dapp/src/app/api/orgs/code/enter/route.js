// app/api/orgs/code/enter/route.js -- opening Inaya Code at its own address (lib/code/private/enter.js).
//   main site:   POST { orgId }              -> { url }, a one-minute, one-use way in
//   own address: POST { ticket, kind }       -> sets that address's cookie;  { leave: true } ends it
import { codeGate, json } from "../_lib.js";
import { Refused } from "../../../../../lib/code/private/server.js";
import { endWebSession, makeTicket, useTicket, WEB_COOKIE, WEB_HOURS, webCookie } from "../../../../../lib/code/private/enter.js";
import { codeSite, isCodeHost } from "../../../../../lib/code/private/host.js";
import { getClientIp, slidingWindowCheck, OFFICE_SIGN_INS } from "../../../../../lib/rateLimit.js";
import { badInput } from "../../../../../lib/badInput.js";
export const dynamic = "force-dynamic";
export async function POST(req) {
  try {
    if (!codeSite()) return json({ error: "Not found." }, 404); if (!/^application\/json/i.test(req.headers.get("content-type") || "")) return json({ error: "Invalid request." }, 415);
    let body; try { body = (await req.json()) ?? {}; } catch { return json({ error: "Invalid request." }, 400); }
    if (isCodeHost(req)) {
      const old = req.cookies.get(WEB_COOKIE)?.value; if (body.leave) { await endWebSession(old); return webCookie(json({ signedIn: false }), "", 0); }
      if (!(await slidingWindowCheck({ action: "code-enter", key: getClientIp(req), max: OFFICE_SIGN_INS, windowMs: 3600_000 })).allowed) return json({ error: "Too many attempts. Try again later." }, 429);
      const s = await useTicket(body.ticket, body.kind === "space" ? "space" : "org"); await endWebSession(old); return webCookie(json({ signedIn: true, who: s.who.replace(/^(email|wallet):/, ""), place: s.place }), s.token, WEB_HOURS * 3600);
    }
    const g = await codeGate(req, body.orgId); if (g.response) return g.response; return json({ url: `${codeSite()}/#org.${await makeTicket({ kind: "org", session: g.auth.session, place: body.orgId })}` });
  } catch (e) { const bad = badInput(e); if (bad) return bad; if (e instanceof Refused) return json({ error: e.message, code: e.code }, e.status); console.error("orgs/code/enter failed:", e?.name); return json({ error: "Something went wrong. Try again." }, 500); }
}
