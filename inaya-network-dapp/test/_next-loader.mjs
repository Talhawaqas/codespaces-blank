// Lets plain Node import the API route files, which import "next/server"
// (Next's bundler resolves that; Node needs the file extension).
import { register } from "node:module";
register("./_next-hooks.mjs", import.meta.url);

// Free access to Business OS ended on 28 Dec 2026 (src/lib/licensing/gate.js). Test companies have no paid plan, so
// from that date every route test would see them as locked. Tests keep the restriction off unless a test turns it on
// (test/free-access-end.test.mjs does).
process.env.FREE_ACCESS_RESTRICTION ??= "off";
