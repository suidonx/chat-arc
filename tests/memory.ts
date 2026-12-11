import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { applySchema } from "../src/db/ops.js";
import type { SqlDb, SqlParam } from "../src/db/sql.js";

export function openMemory(): SqlDb {
  const sqlite = new DatabaseSync(":memory:");
  const db: SqlDb = {
    exec(sql) {
      sqlite.exec(sql);
    },
    run(sql, params) {
      return Number(sqlite.prepare(sql).run(...values(params)).changes);
    },
    all(sql, params) {
      const rows: unknown[] = [];
      for (const row of sqlite.prepare(sql).all(...values(params))) rows.push(row);
      return rows;
    },
  };
  applySchema(db);
  return db;
}

function values(params: readonly SqlParam[]): SQLInputValue[] {
  return params.map((param) => param);
}
