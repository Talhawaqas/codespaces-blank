// src/lib/legacyDataAccess/connectors/sqlOverRows.js
//
// Runs the gateway's already-validated SELECT over rows a non-SQL connector
// fetched (Adabas, mainframe record files), using an in-memory node:sqlite
// table. Real WHERE / ORDER BY / GROUP BY / aggregates without each connector
// writing its own query engine. Values that are arrays or objects (Adabas
// multi-value fields and periodic groups, COBOL OCCURS) are stored as JSON
// text, so json_extract() / json_each() work on them.

import { DatabaseSync } from "node:sqlite";

export const HARD_ROW_CAP = 10000;

const quote = (name) => `"${String(name).replace(/"/g, '""')}"`;

function sqlValue(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === "bigint") return v <= BigInt(Number.MAX_SAFE_INTEGER) && v >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(v) : v.toString();
  if (typeof v === "object") return JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x));
  if (typeof v === "boolean") return v ? 1 : 0;
  return v;
}

/** One table ({ tableName, columns, rows }) or several ({ tables: [...] }).
 *  columns: [{ name, sqlType }] (sqlType INTEGER | REAL | TEXT | DECIMAL). */
export function runSqlOverRows({ tableName, columns, rows, tables, sql, limits = {} }) {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("BEGIN");
    for (const t of tables || [{ tableName, columns, rows }]) {
      const decl = t.columns.map((c) => `${quote(c.name)} ${c.sqlType === "INTEGER" ? "INTEGER" : c.sqlType === "REAL" ? "REAL" : c.sqlType === "DECIMAL" ? "NUMERIC" : "TEXT"}`).join(", ");
      db.exec(`CREATE TABLE ${quote(t.tableName)} (${decl})`);
      const insert = db.prepare(`INSERT INTO ${quote(t.tableName)} (${t.columns.map((c) => quote(c.name)).join(", ")}) VALUES (${t.columns.map(() => "?").join(", ")})`);
      for (const r of t.rows) insert.run(...t.columns.map((c) => sqlValue(r[c.name])));
    }
    db.exec("COMMIT");
    const maxRows = Math.min(limits.maxRows || HARD_ROW_CAP, HARD_ROW_CAP);
    const out = [];
    let truncated = false;
    for (const row of db.prepare(sql).iterate()) {
      if (out.length >= maxRows) { truncated = true; break; }
      out.push({ ...row });
    }
    return { rows: out, rowCount: out.length, truncated };
  } finally {
    db.close();
  }
}
