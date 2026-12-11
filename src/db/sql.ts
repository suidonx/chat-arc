export type SqlParam = string | number | null;

export interface SqlDb {
  exec(sql: string): void;
  run(sql: string, params: readonly SqlParam[]): number;
  all(sql: string, params: readonly SqlParam[]): unknown[];
}

export function withTransaction<T>(db: SqlDb, run: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = run();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
