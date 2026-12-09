// The Mac desktop app's loopback return address for Safari passkey sign-in. The same rule lives in src/lib/appHandoff.js
// (server) and src/app/business/app-signin/page.js (page); this reads both from source so they can't drift apart.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const rule = (file) => { const m = fs.readFileSync(new URL(file, import.meta.url), "utf8").match(/DESKTOP_LOOPBACK = (\/.+\/);/); return m && eval(m[1]); };

test("server and page accept only a 127.0.0.1 loopback path", () => {
  const server = rule("../src/lib/appHandoff.js"), page = rule("../src/app/business/app-signin/page.js");
  assert.ok(server && page); assert.equal(server.source, page.source);
  for (const ok of ["http://127.0.0.1:53124/inaya-desktop-auth", "http://127.0.0.1:8080/inaya-desktop-auth"]) assert.equal(server.test(ok), true, ok);
  for (const bad of ["http://localhost:53124/inaya-desktop-auth", "http://127.0.0.1:53124/other", "https://evil.example/inaya-desktop-auth",
    "http://127.0.0.1:53124/inaya-desktop-auth?x=1", "http://127.0.0.1.evil.example:53124/inaya-desktop-auth", "http://127.0.0.1:53124@evil.example/inaya-desktop-auth", "inayamobile://auth", ""])
    assert.equal(server.test(bad), false, bad);
});
