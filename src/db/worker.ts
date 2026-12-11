import sqlite3InitModule, { type Database, type Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import { encodeBase64 } from "../domain/bytes.js";
import { parseWorkerRequest } from "../domain/parse.js";
import type { DbCommand } from "../domain/types.js";
import { applySchema, commitRoomBatch, listFilters, loadContext, loadCursors, replaceRooms, searchMessages } from "./ops.js";
import type { SqlDb } from "./sql.js";

const DB_FILE = "/chatwork.sqlite3";

type SqliteInit = (options?: { locateFile?: (file: string) => string }) => Promise<Sqlite3Static>;

const initSqlite: SqliteInit = sqlite3InitModule;

let failure: string | null = null;
let database: SqlDb | null = null;
let dump: (() => Uint8Array) | null = null;

const ready = init().catch((error: unknown) => {
  failure = error instanceof Error ? error.message : "データベースを開けませんでした。";
});

async function init(): Promise<void> {
  const sqlite3 = await initSqlite({
    locateFile: (file) => chrome.runtime.getURL(file),
  });
  const pool = await sqlite3.installOpfsSAHPoolVfs({ preserveOnInitFailure: true });
  await pool.reserveMinimumCapacity(6);
  const opened = new pool.OpfsSAHPoolDb(DB_FILE);
  const wrapped = wrap(opened);
  applySchema(wrapped);
  database = wrapped;
  dump = () => pool.exportFile(DB_FILE);
}

function wrap(opened: Database): SqlDb {
  return {
    exec(sql) {
      opened.exec(sql);
    },
    run(sql, params) {
      if (params.length === 0) opened.exec(sql);
      else opened.exec({ sql, bind: params });
      return Number(opened.changes());
    },
    all(sql, params) {
      const rows = params.length === 0 ? opened.selectObjects(sql) : opened.selectObjects(sql, params);
      const out: unknown[] = [];
      for (const row of rows) out.push(row);
      return out;
    },
  };
}

globalThis.onmessage = (event: MessageEvent<unknown>) => {
  void handle(event.data);
};

async function handle(data: unknown): Promise<void> {
  let request: ReturnType<typeof parseWorkerRequest>;
  try {
    request = parseWorkerRequest(data);
  } catch {
    return;
  }
  await ready;
  if (failure !== null || database === null || dump === null) {
    post(request.id, { ok: false, message: failure ?? "データベースを開けませんでした。" });
    return;
  }
  try {
    post(request.id, { ok: true, payload: runCommand(database, dump, request.command) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "データベースの処理に失敗しました。";
    post(request.id, { ok: false, message });
  }
}

function runCommand(db: SqlDb, exportFile: () => Uint8Array, command: DbCommand): unknown {
  switch (command.kind) {
    case "rooms:replace":
      replaceRooms(db, command.rooms);
      return null;
    case "cursors":
      return loadCursors(db);
    case "batch:commit":
      return commitRoomBatch(db, command.batch);
    case "search":
      return searchMessages(db, command.request);
    case "context":
      return loadContext(db, command.roomId, command.messageId);
    case "filters":
      return listFilters(db);
    case "export":
      return { base64: encodeBase64(exportFile()) };
    default: {
      const unreachable: never = command;
      return unreachable;
    }
  }
}

function post(id: number, body: { ok: true; payload: unknown } | { ok: false; message: string }): void {
  globalThis.postMessage({ id, ...body });
}
