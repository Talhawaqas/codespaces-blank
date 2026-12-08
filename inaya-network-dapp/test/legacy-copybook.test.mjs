// test/legacy-copybook.test.mjs -- COBOL copybook decoding and mainframe record files (VSAM / IMS unloads).
// Fixtures are real data: CUST is written by GnuCOBOL 3.1.2 in IBM mode (ASCII, little-endian COMP-2);
// IMS is an EBCDIC (cp037) variable-blocked unload with two segment types, packed decimal, zoned overpunch,
// big-endian binary, IBM hex floating point and OCCURS DEPENDING ON.
// Optional: MAINFRAME_SFTP="host:port:user" + MAINFRAME_SFTP_PASSWORD with ims_vb.dat in that user's home runs the SFTP path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCopybook, decodeRecord } from "../src/lib/legacyDataAccess/copybook.js";
import { decodeFile, executeQuery } from "../src/lib/legacyDataAccess/connectors/mainframeFile.js";
import { runSqlOverRows } from "../src/lib/legacyDataAccess/connectors/sqlOverRows.js";

const CUST_CPY = `       01  CUST-REC.
           05  CUST-ID            PIC 9(6).
           05  CUST-NAME          PIC X(20).
           05  BALANCE            PIC S9(7)V99 COMP-3.
           05  CREDIT-LIMIT       PIC S9(5) COMP.
           05  VISITS             PIC 9(9) COMP.
           05  BIG-COUNT          PIC S9(15) COMP.
           05  DELTA              PIC S9(3)V9 .
           05  DELTA-SEP          PIC S9(4) SIGN LEADING SEPARATE.
           05  JOINED.
               10  JOIN-YYYY      PIC 9(4).
               10  JOIN-MM        PIC 99.
           05  JOINED-NUM REDEFINES JOINED PIC 9(6).
           05  PHONE-COUNT        PIC 9.
           05  PHONES OCCURS 3 TIMES.
               10  PHONE-TYPE     PIC X.
               10  PHONE-NO       PIC X(10).
           05  FILLER             PIC X(2).
           05  RATE               COMP-2.
`;
const CUST_DAT = Buffer.from("MDAwMDAxQURBTSBTTUlUSCAgICAgICAgICAAEjRWfP//+iQHW80V//x9u88JAYcwMTJ1LTAwNDIyMDI0MDMySDU1NTEyMzQ1NjdNNTU1OTg3NjU0MyAgICAgICAgICAgAAAAAAAAAADAPzAwMDAwMlpPRSBPJ05FSUwgICAgICAgICAgAAAAAF0AAH0AAAAAAAAAAAAAAAABMDk5OSswMDA3MTk5OTEyMCAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAAAAAAAAAAABsA=", "base64");

const IMS_CPY = `      * IMS-style unload: every segment starts with its code
       01  CUSTOMER-SEG.
           05  SEG-CODE           PIC X(4).
           05  CUST-NO            PIC 9(6).
           05  CUST-NAME          PIC X(15).
           05  BALANCE            PIC S9(7)V99 COMP-3.
           05  RATE               COMP-2.
       01  ORDER-SEG.
           05  SEG-CODE           PIC X(4).
           05  ORDER-NO           PIC S9(8) COMP.
           05  AMOUNT             PIC S9(5)V99.
           05  LINE-COUNT         PIC 9(2).
           05  LINES OCCURS 0 TO 5 TIMES DEPENDING ON LINE-COUNT.
               10  SKU            PIC X(5).
               10  QTY            PIC S9(3) COMP-3.
`;
const IMS_VB = Buffer.from("AGYAAAAqAADD5OLj8PDx8PDx1PzT08XZQMfUwshAQEBAEjRWeJxAIAAAAAAAAAAjAADW2cTZ////+fDw8PHy89Tw8sHxQEBAACzC8vJAQAAdABUAANbZxNkFXUqB+fn5+fn5yfDwAFgAAAAqAADD5OLj8PDx8PDywcPUxUC6w9bZ17tAQEBAAAAAAB3BLAAAAAAAAAAqAADW2cTZAAAABfDw8PDx8MDw8+n5QEBAmZzo+EBAQAAc5/dAQECZnQ==", "base64");
const IMS = { copybook: IMS_CPY, recordFormat: "VB", codepage: "cp037", segmentField: "SEG-CODE", segments: '{"CUST":"CUSTOMER-SEG","ORDR":"ORDER-SEG"}', parents: '{"ORDER-SEG":"CUSTOMER-SEG"}' };

test("GnuCOBOL file: zoned, packed, binary, sign separate, REDEFINES, OCCURS and COMP-2 decode exactly", () => {
  const { rows, recordCount } = decodeFile(CUST_DAT, { copybook: CUST_CPY, recordFormat: "F", codepage: "ascii", nativeByteOrder: "little" });
  assert.equal(recordCount, 2);
  const [a, z] = rows.CUST_REC;
  assert.deepEqual({ ...a, PHONES: undefined }, { CUST_ID: 1, CUST_NAME: "ADAM SMITH", BALANCE: 12345.67, CREDIT_LIMIT: -1500, VISITS: 123456789, BIG_COUNT: -987654321012345, DELTA: -12.5, DELTA_SEP: -42, JOIN_YYYY: 2024, JOIN_MM: 3, JOINED_NUM: 202403, PHONE_COUNT: 2, PHONES: undefined, RATE: 0.125, _RECORD_NO: 1 });
  assert.deepEqual(a.PHONES[1], { PHONE_TYPE: "M", PHONE_NO: "5559876543" });
  assert.equal(z.CUST_NAME, "ZOE O'NEIL"); assert.equal(z.BALANCE, -0.05); assert.equal(z.CREDIT_LIMIT, 32000); assert.equal(z.DELTA, 99.9); assert.equal(z.RATE, -2.75);
});

test("EBCDIC IMS unload: segments, parent links, OCCURS DEPENDING ON and HFP floats", () => {
  const { rows, recordCount } = decodeFile(IMS_VB, IMS);
  assert.equal(recordCount, 5);
  assert.deepEqual(rows.CUSTOMER_SEG.map((r) => [r.CUST_NO, r.CUST_NAME, r.BALANCE, r.RATE]), [[1001, "MÜLLER GMBH", 1234567.89, 0.125], [1002, "ACME [CORP]", -0.01, -2.75]]);
  assert.deepEqual(rows.ORDER_SEG.map((r) => [r.ORDER_NO, r.AMOUNT, r.LINES.length, r._PARENT_RECORD_NO]), [[-7, -12.34, 2, 1], [90000001, 99999.99, 0, 1], [5, 1, 3, 4]]);
  assert.deepEqual(rows.ORDER_SEG[2].LINES[2], { SKU: "X7", QTY: -999 });
  // The same records as V (no blocks) decode identically.
  const v = Buffer.concat([IMS_VB.subarray(4, 0x66), IMS_VB.subarray(0x6a)]);
  assert.deepEqual(decodeFile(v, { ...IMS, recordFormat: "V" }).rows, rows);
});

test("SQL over the decoded segments joins child to parent and reaches into OCCURS", () => {
  const { tables, rows } = decodeFile(IMS_VB, IMS);
  const cols = (t) => [...t.layout.columns, { name: "_RECORD_NO", sqlType: "INTEGER" }, { name: "_PARENT_RECORD_NO", sqlType: "INTEGER" }].filter((c) => c.name !== "_PARENT_RECORD_NO" || t.name === "ORDER_SEG");
  const r = runSqlOverRows({
    tables: tables.map((t) => ({ tableName: t.name, columns: cols(t), rows: rows[t.name] })),
    sql: "SELECT c.CUST_NO, COUNT(*) n, SUM((SELECT SUM(j.value->>'QTY') FROM json_each(o.LINES) j)) qty FROM ORDER_SEG o JOIN CUSTOMER_SEG c ON c._RECORD_NO = o._PARENT_RECORD_NO GROUP BY 1 ORDER BY 1",
  });
  assert.deepEqual(r.rows, [{ CUST_NO: 1001, n: 2, qty: 1 }, { CUST_NO: 1002, n: 1, qty: 1 }]);
});

test("copybook and framing mistakes give clear errors", () => {
  assert.throws(() => decodeFile(CUST_DAT, { copybook: CUST_CPY, recordFormat: "F", recordLength: 7, codepage: "ascii" }), /not a whole number of 7-byte records/);
  assert.throws(() => decodeFile(IMS_VB, { ...IMS, segments: undefined }), /several 01 records/);
  assert.throws(() => decodeFile(Buffer.from([0, 2, 0, 0, 1, 2]), { ...IMS, recordFormat: "VB" }), /Bad block descriptor/);
  assert.equal(parseCopybook(CUST_CPY)[0].unitSize, 106);
  assert.ok(decodeRecord(parseCopybook(CUST_CPY)[0], CUST_DAT.subarray(0, 106), { codepage: "ascii", nativeByteOrder: "little" }).row);
});

test("SFTP transport (runs when MAINFRAME_SFTP is set)", { skip: !process.env.MAINFRAME_SFTP }, async () => {
  const [host, port, username] = process.env.MAINFRAME_SFTP.split(":");
  const r = await executeQuery({ ...IMS, transport: "sftp", host, port, username, password: process.env.MAINFRAME_SFTP_PASSWORD, path: "ims_vb.dat" }, "SELECT COUNT(*) n FROM ORDER_SEG");
  assert.deepEqual(r.rows, [{ n: 3 }]);
});
