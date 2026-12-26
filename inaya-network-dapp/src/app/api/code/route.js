// app/api/code/route.js -- POST { action, spaceId, ... }: Inaya Code on the dApp (single people and small teams).
// Signing in: a wallet signature, or a single-use email link. The session cookie works on /api/code only, so it opens
// Inaya Code and nothing else. The private service itself is the one Business OS uses (lib/code/private/server.js).
// The app and the command line keep using /api/orgs/code/private with an access code; that route knows both versions.
import { NextResponse } from "next/server";
import { handlePrivate, Refused } from "../../../lib/code/private/server.js";
import { makeTicket, WEB_COOKIE, webSession } from "../../../lib/code/private/enter.js";
import { codeSite, isCodeHost } from "../../../lib/code/private/host.js";
import { addPerson, createSpace, enter, forTeam, labelOf, LINK_COOKIE, listSpaces, newLink, removePerson, SESSION_COOKIE, SESSION_DAYS, sessionOf, sessionRow, signOut, spaceDeps, spacesOn, useLink, walletLogin } from "../../../lib/code/private/spaces.js";
import { getClientIp, slidingWindowCheck } from "../../../lib/rateLimit.js";
import { counted } from "../../../lib/code/private/health.js";
import { badInput } from "../../../lib/badInput.js";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const json = (b, status = 200) => NextResponse.json(b, { status, headers: { "Cache-Control": "no-store" } });
const cookie = (res, name, value, maxAge) => { res.cookies.set(name, value, { httpOnly: true, secure: process.env.NODE_ENV !== "development" && !process.env.INAYA_USE_TEST_DB, sameSite: "lax", path: "/api/code", maxAge }); return res; };
async function limit(action, key, max, windowMs = 3600_000) { if (!(await slidingWindowCheck({ action: `code-dapp-${action}`, key, max, windowMs })).allowed) throw new Refused(429, "Too many attempts. Wait a while and try again."); }

export async function POST(req) {
  if (!spacesOn()) return json({ error: "Not found." }, 404);
  let action = "";
  try {
    // A plain form on another website can't send this content type, so it can't act for someone who is signed in here.
    if (!/^application\/json/i.test(req.headers.get("content-type") || "")) return json({ error: "Invalid request." }, 415);
    let body; try { body = ((await req.json()) ?? {}); } catch { return json({ error: "Invalid request." }, 400); } if (!body || typeof body !== "object") return json({ error: "Invalid request." }, 400);
    action = String(body.action || "").slice(0, 30); const ip = getClientIp(req); const origin = new URL(req.url).origin; const token = req.cookies.get(SESSION_COOKIE)?.value;

    if (action === "login.email") {
      await limit("email-ip", ip, 20); const email = String(body.email || "").trim().toLowerCase(); await limit("email", email.slice(0, 200), 5);
      const link = `${origin}/api/code/open?t=${await newLink(email)}`; const { sendMagicLinkEmail } = await import("../../../lib/email.js"); const r = await sendMagicLinkEmail({ to: email, url: link, purpose: "inaya_code" });
      if (!r?.sent && process.env.VERCEL !== "1") return json({ sent: true, link }); // no mail service on a test machine
      if (!r?.sent) return json({ error: "The email couldn't be sent. Try again in a few minutes." }, 502); return json({ sent: true });
    }
    if (action === "login.wallet" || action === "login.finish") {
      await limit("login", ip, 60); const s = action === "login.wallet" ? await walletLogin(body, origin) : await useLink(req.cookies.get(LINK_COOKIE)?.value);
      return cookie(cookie(json({ signedIn: true, who: labelOf(s.who) }), SESSION_COOKIE, s.token, SESSION_DAYS * 86400), LINK_COOKIE, "", 0);
    }
    // At its own address people arrive with a session made from this one (lib/code/private/enter.js); signing in happens on the main site.
    const there = isCodeHost(req); if (there && action.startsWith("login.")) return json({ error: "Sign in on the main site first." }, 404);
    const who = there ? (await webSession(req.cookies.get(WEB_COOKIE)?.value, "space"))?.who : await sessionOf(token);
    if (action === "session") return json(who ? { signedIn: true, who: labelOf(who), wallet: who.startsWith("wallet:"), spaces: await listSpaces(who) } : { signedIn: false, linkWaiting: !!req.cookies.get(LINK_COOKIE)?.value });
    if (!who) return json({ error: "Sign in first.", code: "SIGN_IN" }, 401);
    if (action === "logout") { await signOut(token); return cookie(json({ signedIn: false }), SESSION_COOKIE, "", 0); }
    if (action === "space.create") { await limit("space", ip, 5, 86400_000); return json(await createSpace(who, body.name)); }

    const auth = await enter(who, body.spaceId);
    if (action === "enter") { if (there || !codeSite()) return json({ error: "Not found." }, 404); return json({ url: `${codeSite()}/#space.${await makeTicket({ kind: "space", session: await sessionRow(token), place: body.spaceId })}` }); }
    if (action === "person.add") { await limit("people", who, 60); return json(await addPerson(auth, body.who)); }
    if (action === "person.remove") return json(await removePerson(auth, body.memberId));
    if (["token.create", "setup", "rejoin", "invite", "rotate", "repo.delete", "plan.order", "pack.order", "ai.order", "ai.set", "big.remove", "branch.protect", "branch.policy", "repo.people", "rules.set", "runner.create", "runner.off", "runner.grant", "secret.set", "job.approve"].includes(action)) await limit("sensitive", who, 60);
    if (action === "ai.ask") return json({ error: "Use the Inaya Code app for this." }, 400);
    const deps = await spaceDeps(); return json(await counted(action, () => handlePrivate(auth, body, deps), async () => (await import("../../../lib/orgs.js")).getOrgCollections().then((c) => c.db.collection("_meta")), Refused));
  } catch (e) {
    const bad = badInput(e); if (bad) return bad;
    if (e instanceof Refused) return json({ error: forTeam(e.message), ...(e.code ? { code: e.code } : {}) }, e.status);
    console.error(`code ${action.replace(/[^a-z.]/g, "")} failed:`, e?.name || "Error", String(e?.message || "").slice(0, 200)); return json({ error: "Something went wrong. Try again." }, 500);
  }
}
