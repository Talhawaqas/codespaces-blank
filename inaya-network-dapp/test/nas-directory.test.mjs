// test/nas-directory.test.mjs
// NAS directory sign-in (Active Directory / LDAP), control plane: input checks, passwords never stored, directory
// users and groups given share access land in the appliance's real Samba config, and disconnecting is blocked while
// a share still uses them. The join itself is proven against real servers by test/nas/directory_check.py.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import * as fx from "./_nas-fixtures.mjs";
import { createShare } from "../src/lib/nas/shares.js";
import { setShareAccess } from "../src/lib/nas/access.js";
import { joinDirectory, leaveDirectory, getDirectory } from "../src/lib/nas/users.js";

let org, appliance, mgr;
const M = () => ({ orgId: org.orgId, membership: org.manager.membership, actorEmail: org.manager.email });

before(async () => {
  await fx.setup();
  org = await fx.makeOrg("dir");
  appliance = await fx.makeAppliance(org);
  mgr = await fx.provisionUser(org, org.manager, appliance._id);
});
after(async () => { await fx.teardown(); });

test("directory: checks, share access for DOMAIN\\user and @DOMAIN\\group, no stored passwords, guarded disconnect", async () => {
  const applianceId = String(appliance._id);
  assert.equal((await joinDirectory({ ...M(), applianceId, kind: "nis" })).status, 400);
  assert.equal((await joinDirectory({ ...M(), applianceId, kind: "ad", membership: org.staff.membership })).status, 403, "staff cannot join");
  const bad = await joinDirectory({ ...M(), applianceId, kind: "ad", realm: "not a realm", workgroup: "X", adminUser: "a", password: "p" });
  assert.equal(bad.status, 502); assert.match(bad.error, /domain/i);

  const shareName = fx.tag("dir"); fx.created.shares.add(shareName);
  const s = await createShare({ ...M(), applianceId, shareName, ownerUnixUser: mgr.unix });
  const shareId = String(s.share._id);
  const before = await setShareAccess({ ...M(), shareId, entries: [{ principalType: "directory", name: "INAYATEST\\alice", level: "read" }] });
  assert.equal(before.status, 409, "no directory entries before a directory is connected");

  // Stand in for a completed join (the join itself is covered by directory_check.py against a real DC).
  await fx.collections.nasAppliances.updateOne({ _id: appliance._id }, { $set: { directory: { kind: "ad", realm: "INAYATEST.LAN", workgroup: "INAYATEST", dc: "10.0.0.5", joinedAt: new Date().toISOString(), joinedBy: org.manager.email } } });
  const view = await getDirectory({ orgId: org.orgId, applianceId, membership: org.staff.membership });
  assert.equal(view.directory.workgroup, "INAYATEST");
  assert.ok(!JSON.stringify(await fx.collections.nasAppliances.findOne({ _id: appliance._id })).match(/password/i), "no password stored");
  assert.equal((await joinDirectory({ ...M(), applianceId, kind: "ad" })).status, 409, "already connected");

  const other = await setShareAccess({ ...M(), shareId, entries: [{ principalType: "directory", name: "OTHERDOM\\bob", level: "read" }] });
  assert.equal(other.status, 400, "only the joined domain");
  const acc = await setShareAccess({ ...M(), shareId, entries: [
    { principalType: "user", principalId: String(mgr.nasUser._id), level: "write" },
    { principalType: "directory", name: "INAYATEST\\alice", level: "read" },
    { principalType: "directory", name: "@INAYATEST\\finance", level: "write" },
  ] });
  assert.ok(!acc.error, acc.error);
  const conf = await fs.readFile(`/etc/samba/shares.d/${shareName}.conf`, "utf8").catch(() => fs.readFile("/etc/samba/inaya-shares.conf", "utf8"));
  assert.match(conf, /read list = .*INAYATEST\\alice/);
  assert.match(conf, /write list = .*@INAYATEST\\finance/);

  const blocked = await leaveDirectory({ ...M(), applianceId });
  assert.equal(blocked.status, 409, "can't disconnect while a share uses directory names");
  assert.ok(!(await setShareAccess({ ...M(), shareId, entries: [{ principalType: "user", principalId: String(mgr.nasUser._id), level: "write" }] })).error);
  const left = await leaveDirectory({ ...M(), applianceId });
  assert.ok(left.left, JSON.stringify(left));
  assert.equal((await getDirectory({ orgId: org.orgId, applianceId, membership: org.manager.membership })).directory, null);
});
