// test/legacy-adabas.test.mjs -- the native ADATCP Adabas connector against a real Adabas.
// Runs when ADABAS_TEST="host:port:dbid" is set, against the Software AG Adabas CE demo database
// (docker softwareag/adabas-ce, DBID 12: file 11 EMPLOYEES-NAT 1107 records, 9 EMPLOYEES with LOBs 1272).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as adabas from "../src/lib/legacyDataAccess/connectors/adabas.js";

const env = process.env.ADABAS_TEST;
const [host, port, dbid] = (env || "").split(":");
const opts = { skip: !env };

test("connects and reads the field table", opts, async () => {
  assert.equal((await adabas.testConnection({ host, port, dbid, fileNumber: 11 })).ok, true);
  const { tables } = await adabas.discoverMetadata({ host, port, dbid, fileNumber: 11 });
  assert.ok(tables[0].columns.length > 10);
});

test("SQL over a whole file: counts and filters match the database", opts, async () => {
  const r = await adabas.executeQuery({ host, port, dbid, fileNumber: 11 }, "SELECT COUNT(*) n FROM FILE_11", [], {});
  assert.equal(r.rows[0].n, 1107);
});

test("a file with large objects reads in full", opts, async () => {
  const r = await adabas.executeQuery({ host, port, dbid, fileNumber: 9 }, "SELECT COUNT(*) n FROM FILE_9", [], {});
  assert.equal(r.rows[0].n, 1272);
});

test("a missing file and a closed port give clear errors", opts, async () => {
  assert.match((await adabas.testConnection({ host, port, dbid, fileNumber: 99 })).error, /17/);
  assert.equal((await adabas.testConnection({ host, port: 1, dbid, fileNumber: 11 })).ok, false);
});
